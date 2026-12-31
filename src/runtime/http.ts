import type { CompiledAction } from "./types.ts";

export type CallOutcome =
  | { kind: "response"; status: number; body: unknown; invalidJson?: true }
  /** Never reached the business system. Safe to report as failed. */
  | { kind: "not_sent"; reason: string }
  /** Sent, or may have been. The caller must not assume either. */
  | { kind: "uncertain"; reason: string };

export interface CallOptions {
  timeoutMs?: number;
  idempotencyKey?: string;
  /** The person's id in the business system. Required when the action names who is asking. */
  actAs?: string;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "host.docker.internal"]);
const NOT_REACHED_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);

/**
 * The input as the business system would receive it: declared inputs only, in the form they are sent.
 * Two spellings of one request must look the same, or an uncertain change could be sent twice.
 */
export function wireInput(action: CompiledAction, input: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  if (typeof input !== "object" || input === null) return out;
  const values = input as Record<string, unknown>;
  for (const { name, in: where } of action.params) {
    const value = Object.hasOwn(values, name) ? values[name] : undefined;
    if (value === undefined) continue;
    if (where === "body") out[name] = value;
    else if (value === null) continue;
    else if (Array.isArray(value)) { if (value.length > 0) out[name] = value.map(String); }
    else out[name] = String(value);
  }
  return out;
}

/**
 * What the business system would act on, whatever the action or its inputs are called.
 * The address comes from the definition, so an environment override does not change it.
 */
export function requestIdentity(action: CompiledAction, input: unknown): { target: string; sent: Record<string, unknown> } {
  const sent = wireInput(action, input);
  const path = action.path.replace(/\{([^}]+)\}/g, (whole, name: string) => {
    const value = sent[name];
    delete sent[name];
    return value === undefined ? whole : JSON.stringify(String(value));
  });
  return { target: `${action.method} ${action.baseUrl.replace(/\/+$/, "")}${path}`, sent };
}

/** Why this request could never be sent, or undefined. Checked before an attempt is recorded. */
export function requestProblem(action: CompiledAction, input: unknown, env: Record<string, string | undefined>, actAs?: string): string | undefined {
  const prepared = prepareRequest(action, input, env, { actAs });
  return "reason" in prepared ? prepared.reason : undefined;
}

/** Large replies are held whole in memory, so only a few are read at once. */
const MAX_LARGE_READS = 2;
let largeReads = 0;
const waiting: (() => void)[] = [];

async function largeReadSlot(): Promise<() => void> {
  if (largeReads >= MAX_LARGE_READS) await new Promise<void>((go) => waiting.push(go));
  else largeReads++;
  // The slot passes straight to the next in line, so the count never dips below what is running.
  return () => { const next = waiting.shift(); if (next === undefined) largeReads--; else next(); };
}

/** Makes one HTTP call for an action. Never follows redirects; never includes a secret in any result. */
export async function callAction(...args: Parameters<typeof send>): Promise<CallOutcome> {
  if ((args[0].response.maxBytes ?? 0) <= MAX_RESPONSE_BYTES) return send(...args);
  const release = await largeReadSlot();
  try {
    return await send(...args);
  } finally {
    release();
  }
}

async function send(
  action: CompiledAction,
  input: unknown,
  env: Record<string, string | undefined>,
  opts: CallOptions = {},
): Promise<CallOutcome> {
  const prepared = prepareRequest(action, input, env, opts);
  if ("reason" in prepared) return { kind: "not_sent", reason: prepared.reason };
  const { url, method, headers, body } = prepared;

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch (error) {
    if (isNotReached(error)) {
      return { kind: "not_sent", reason: `${action.id} could not reach ${action.system}: the host refused the connection or was not found.` };
    }
    return { kind: "uncertain", reason: `${action.id} was sent, or may have been, but no reply arrived (timeout or dropped connection). The change may or may not have happened.` };
  }

  const status = response.status;
  if (status >= 300 && status < 400) {
    await response.body?.cancel().catch(() => undefined);
    return { kind: "response", status, body: null };
  }

  let text: string;
  try {
    text = await readBounded(response, action.response.maxBytes ?? MAX_RESPONSE_BYTES);
  } catch (error) {
    const reason = error instanceof ResponseTooLarge
      ? `The reply to ${action.id} was larger than allowed (see response.maxBytes). The change may or may not have happened.`
      : `The reply to ${action.id} did not finish. The change may or may not have happened.`;
    return { kind: "uncertain", reason };
  }
  if (text.trim() === "") return { kind: "response", status, body: null };
  try {
    return { kind: "response", status, body: JSON.parse(text) as unknown };
  } catch {
    return { kind: "response", status, body: null, invalidJson: true };
  }
}

type Prepared =
  | { url: URL; method: string; headers: Headers; body: string | undefined }
  | { reason: string };

function prepareRequest(
  action: CompiledAction,
  input: unknown,
  env: Record<string, string | undefined>,
  opts: CallOptions,
): Prepared {
  try {
    return buildRequest(action, input, env, opts);
  } catch {
    // Text that cannot be encoded in an address or a header. The value itself is not repeated.
    return { reason: `${action.id} has an input that cannot be sent. Nothing was sent.` };
  }
}

function buildRequest(
  action: CompiledAction,
  input: unknown,
  env: Record<string, string | undefined>,
  opts: CallOptions,
): Prepared {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { reason: `Input for ${action.id} must be an object. Nothing was sent.` };
  }
  const values = wireInput(action, input);
  const base = baseUrlFor(action, env);
  if ("reason" in base) return base;
  const url = base.url;

  let missing: string | undefined;
  const expandedPath = action.path.replace(/\{([^}]+)\}/g, (_match, name: string) => {
    const value = values[name];
    if (value === undefined || value === null) {
      missing ??= name;
      return "";
    }
    return encodeURIComponent(String(value));
  });
  if (missing !== undefined) return { reason: `${action.id} needs a value for ${missing}. Nothing was sent.` };
  url.pathname = url.pathname.replace(/\/$/, "") + expandedPath;

  const query = queryPairs(action, values);
  if (query.length > 0) {
    const existing = url.search.replace(/^\?/, "");
    url.search = [existing, ...query].filter((part) => part !== "").join("&");
  }

  const headers = new Headers();
  for (const param of action.params) {
    if (param.in !== "header" || values[param.name] === undefined) continue;
    const value = String(values[param.name]);
    if (/[\r\n]/.test(value)) return { reason: `${param.name} for ${action.id} contains a line break. Nothing was sent.` };
    headers.set(param.name, value);
  }
  // Set after the inputs, so no input can replace them.
  headers.set("accept", "application/json");
  if (action.person !== undefined) {
    if (opts.actAs === undefined) return { reason: `${action.id} needs to say who is asking. Nothing was sent.` };
    headers.set(action.person.header, opts.actAs);
  }

  const auth = action.auth;
  if (auth.type !== "none") {
    const secret = env[auth.env];
    if (secret === undefined || secret === "") {
      return { reason: `${auth.env} is not set, so ${action.id} was not sent. Add it to .env, then try again.` };
    }
    if (auth.type === "bearer") headers.set("authorization", `Bearer ${secret}`);
    else headers.set(auth.header, secret);
  }

  const bodyParams = action.params.filter((param) => param.in === "body");
  let body: string | undefined;
  if (bodyParams.length > 0) {
    if (action.method === "GET") {
      return { reason: `${action.id} is a GET action with body inputs, which is a definition error. Nothing was sent.` };
    }
    const payload: Record<string, unknown> = {};
    for (const param of bodyParams) {
      if (values[param.name] !== undefined) payload[param.name] = values[param.name];
    }
    body = JSON.stringify(payload);
    headers.set("content-type", "application/json");
  }
  headers.delete("idempotency-key");
  if (opts.idempotencyKey !== undefined) headers.set("idempotency-key", opts.idempotencyKey);

  return { url, method: action.method, headers, body };
}

function baseUrlFor(
  action: CompiledAction,
  env: Record<string, string | undefined>,
): { url: URL } | { reason: string } {
  const override = env[`NATE_${action.system.toUpperCase()}_BASE_URL`];
  const raw = override !== undefined && override !== "" ? override : action.baseUrl;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { reason: `The base URL for ${action.system} is not a valid URL. Check its system definition or NATE_${action.system.toUpperCase()}_BASE_URL. Nothing was sent.` };
  }
  const local = url.protocol === "http:" && (LOCAL_HOSTS.has(url.hostname) || action.privateNetwork === true);
  if (url.protocol !== "https:" && !local) {
    return { reason: `The base URL for ${action.system} must use https. Plain http is allowed only for localhost, 127.0.0.1, [::1] and host.docker.internal, or for a system marked privateNetwork: true. Nothing was sent.` };
  }
  return { url };
}

function queryPairs(action: CompiledAction, values: Record<string, unknown>): string[] {
  const pairs: string[] = [];
  for (const param of action.params) {
    const value = values[param.name];
    if (param.in !== "query" || value === undefined || value === null) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      pairs.push(`${encodeURIComponent(param.name)}=${encodeURIComponent(String(item))}`);
    }
  }
  return pairs;
}

class ResponseTooLarge extends Error {}

async function readBounded(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader();
  if (reader === undefined) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new ResponseTooLarge();
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** Connection refused and DNS failure happen before any bytes leave, so the change cannot have been made. */
function isNotReached(error: unknown): boolean {
  const cause = (error as { cause?: unknown } | null)?.cause;
  const causes = cause instanceof AggregateError ? cause.errors : [cause];
  return causes.some((item) => {
    const code = (item as { code?: unknown } | null)?.code;
    return typeof code === "string" && NOT_REACHED_CODES.has(code);
  });
}
