import { stat } from "node:fs/promises";
import { join } from "node:path";
import YAML from "yaml";
import type { JsonSchema, SystemAuth } from "../runtime/types.ts";
import { writeFileAtomic } from "./files.ts";
import { ProjectError } from "./errors.ts";
import { ID_PATTERN, parseYamlText, type SystemAction, SystemFileSchema, type SystemFile } from "./formats.ts";
import { listOperations, type Operation, type OpenApiDoc, parseOpenApi } from "./openapi.ts";

export interface ConnectOptions {
  id: string;
  /** The API description exactly as the owner supplied it. It is saved unchanged. */
  specText: string;
  /** Defaults to the first absolute server in the description. */
  baseUrl?: string;
  auth: SystemAuth;
  description?: string;
  /** The input that carries the scope, for example `siteId`. */
  scopeParam?: string;
  /** Write operations to include, by operationId or `METHOD /path`. */
  writes?: string[];
  /** POST searches that change nothing, connected as reads. Everything else that is not a GET stays a change. */
  reads?: string[];
  /** How the system learns who is asking, when it keeps its own access rules. */
  person?: SystemFile["person"];
  /** When given, only these GET operations are connected. */
  operations?: string[];
}

export interface ConnectResult {
  /** The system file, relative to the project root. */
  file: string;
  added: { action: string; effect: "read" | "write" }[];
  skipped: { operation: string; reason: string }[];
  warnings: string[];
  /** Previews the API could support. Never written for the engineer: they decide what staff should see. */
  suggestions: PreviewSuggestion[];
  /** Reads those previews need and the system file does not have, to add once under `actions`. */
  lookups: string | undefined;
}

export interface PreviewSuggestion {
  action: string;
  /** The `preview` setting to add to that action. */
  yaml: string;
  note: string;
}

/** Imports an API description as a system. Reads are added by default; writes only when named. Never overwrites. */
export async function connectSystem(root: string, opts: ConnectOptions): Promise<ConnectResult> {
  if (!ID_PATTERN.test(opts.id)) {
    throw new ProjectError(`"${opts.id}" is not a valid system name.`, {
      hint: "Use lowercase letters, digits and underscores, starting with a letter, for example stock."
    });
  }
  if (!(await exists(join(root, "nate.yaml")))) {
    throw new ProjectError(`${root} is not a business project: there is no nate.yaml.`, {
      hint: "Create the project first, or run this from inside its folder."
    });
  }

  const systemsDir = join(root, "systems");
  const systemFile = join(systemsDir, `${opts.id}.yaml`);
  const specFile = join(systemsDir, specFileName(opts.id, opts.specText));
  for (const existing of [systemFile, join(systemsDir, `${opts.id}.openapi.json`), join(systemsDir, `${opts.id}.openapi.yaml`)]) {
    if (await exists(existing)) {
      throw new ProjectError(`${existing} already exists. connect does not overwrite a system.`, {
        file: existing,
        hint: `Choose another id, or remove systems/${opts.id}.yaml and its spec file first.`
      });
    }
  }

  const doc = parseOpenApi(opts.specText);
  const operations = listOperations(doc);
  const writes = opts.writes ?? [];
  const reads = opts.reads ?? [];
  const selected = opts.operations;
  for (const named of [...writes, ...reads, ...(selected ?? [])]) {
    const operation = findNamed(operations, named);
    if (operation === undefined) {
      throw new ProjectError(`"${named}" is not an operation in the API description.`, {
        hint: `Operations in it: ${operations.map((candidate) => candidate.key).join(", ") || "none"}.`
      });
    }
    if (operation.unsupported !== undefined) {
      throw new ProjectError(`${operation.key} cannot be connected: ${operation.unsupported}.`, {
        hint: "Leave it out of writes and operations, or change the API description."
      });
    }
  }
  for (const named of writes) {
    const operation = findNamed(operations, named);
    if (operation?.method === "GET") {
      throw new ProjectError(`${operation.key} is a GET, so it is a read and is connected without writes.`, {
        hint: `Remove "${named}" from writes.`
      });
    }
  }

  for (const named of reads) {
    const operation = findNamed(operations, named)!;
    if (operation.method !== "GET" && operation.method !== "POST") {
      throw new ProjectError(`${operation.key} is a ${operation.method}, so it cannot be connected as a read.`, { hint: `Name it as a write instead, if it is needed.` });
    }
    if (writes.some((other) => matches(operation, other))) throw new ProjectError(`${operation.key} is named as both a read and a write.`, { hint: "Name it once." });
  }

  const baseUrl = opts.baseUrl ?? firstAbsoluteServer(doc);
  const actions: Record<string, SystemAction> = {};
  const added: ConnectResult["added"] = [];
  const skipped: ConnectResult["skipped"] = [];
  const warnings: string[] = [];
  let scopedActions = 0;

  for (const operation of operations) {
    if (operation.unsupported !== undefined) {
      skipped.push({ operation: operation.key, reason: `unsupported: ${operation.unsupported}` });
      continue;
    }
    const searches = operation.method === "POST" && reads.some((named) => matches(operation, named));
    const isWrite = operation.method !== "GET" && !searches;
    if (isWrite && !writes.some((named) => matches(operation, named))) {
      skipped.push({ operation: operation.key, reason: "write: name it explicitly to include it, or as a read if it only searches" });
      continue;
    }
    if (!isWrite && !searches && selected !== undefined && !selected.some((named) => matches(operation, named))) {
      skipped.push({ operation: operation.key, reason: "not in operations" });
      continue;
    }

    const id = uniqueId(snakeCase(operation.key), Object.keys(actions));
    const effect = isWrite ? "write" : "read";
    const built = buildAction(operation, effect, opts.scopeParam);
    actions[id] = searches ? { ...built.action, allowReadViaPost: true } : built.action;
    added.push({ action: id, effect });
    if (searches) {
      const flags = operation.params.filter((param) => param.schema.type === "boolean").map((param) => param.name);
      warnings.push(`${id} is a POST connected as a read, so it runs without confirmation. Check that it changes nothing${flags.length === 0 ? "." : `, and look at these inputs: ${flags.join(", ")}.`}`);
    }
    warnings.push(...operation.warnings.map((warning) => `${id}: ${warning}`));
    warnings.push(...replySettingWarnings(id, operation.responseSchema, effect, built.action.response?.items !== undefined));
    if (built.action.scopeParam !== undefined) scopedActions += 1;
    if (!isWrite && built.action.scopeParam !== undefined && built.action.response?.scopeField === undefined) {
      warnings.push(`${id}: the reply has no ${built.action.scopeParam} to check, so people limited to a scope get nothing. Set response.scopeField, or response.systemChecksScope: true if the business system limits the reply itself.`);
    }
    if (built.action.scopeParam === undefined && built.action.response?.scopeField === undefined) {
      warnings.push(`${id} has no scope input or scope field, so only people with scopes: "*" can use it.`);
    }
  }
  if (opts.scopeParam !== undefined && scopedActions === 0) {
    warnings.push(`scopeParam "${opts.scopeParam}" is not an input of any connected action, so no action is scoped by it.`);
  }

  const missing: Record<string, SystemAction> = {};
  const suggestions = operations.flatMap((operation) => {
    const id = Object.keys(actions).find((name) => actions[name]!.operation === operation.key && actions[name]!.effect === "write");
    return id === undefined ? [] : suggestPreview(id, operation, operations, actions, missing, opts.scopeParam) ?? [];
  });

  const system: SystemFile = {
    ...(opts.description === undefined ? {} : { description: opts.description }),
    spec: specFileName(opts.id, opts.specText),
    baseUrl,
    auth: opts.auth,
    ...(opts.person === undefined ? {} : { person: opts.person }),
    actions
  };
  const text = YAML.stringify(system);
  parseYamlText(text, systemFile, SystemFileSchema);

  await writeFileAtomic(specFile, opts.specText);
  await writeFileAtomic(systemFile, text);
  return { file: `systems/${opts.id}.yaml`, added, skipped, warnings, suggestions, lookups: Object.keys(missing).length === 0 ? undefined : YAML.stringify(missing).trimEnd() };
}

function specFileName(id: string, specText: string): string {
  return isJson(specText) ? `${id}.openapi.json` : `${id}.openapi.yaml`;
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function firstAbsoluteServer(doc: OpenApiDoc): string {
  const server = doc.servers.find((url) => URL.canParse(url) && /^https?:$/.test(new URL(url).protocol));
  if (server === undefined) {
    throw new ProjectError("No baseUrl: the API description lists no absolute server address to call.", {
      hint: "Pass the API's address as baseUrl, for example https://stock.example.com."
    });
  }
  return server;
}

function findNamed(operations: Operation[], named: string): Operation | undefined {
  return operations.find((operation) => matches(operation, named));
}

function matches(operation: Operation, named: string): boolean {
  return operation.key === named || `${operation.method} ${operation.path}` === named;
}

function buildAction(
  operation: Operation,
  effect: "read" | "write",
  scopeParam: string | undefined
): { action: SystemAction } {
  const scoped = scopeParam !== undefined && operation.params.some((param) => param.name === scopeParam);
  const response = suggestResponse(operation.responseSchema, scoped ? scopeParam : undefined);
  return {
    action: {
      operation: operation.key,
      effect,
      ...(operation.summary === "" ? {} : { description: operation.summary }),
      // Written out so an engineer can see what may be sent, and delete what must not be.
      ...(operation.params.length === 0 ? {} : { inputs: operation.params.map((param) => param.name) }),
      ...(scoped ? { scopeParam } : {}),
      ...(response === undefined ? {} : { response })
    }
  };
}

/** Finds the read that returns the record a change is about: the same address, the one above it, or its list. */
function suggestPreview(id: string, write: Operation, operations: Operation[], actions: Record<string, SystemAction>, missing: Record<string, SystemAction>, scopeParam: string | undefined): PreviewSuggestion | undefined {
  const inputs = write.params.map((param) => param.name);
  const reads = operations.filter((read) => read.method === "GET" && read.unsupported === undefined && read.params.every((param) => !param.required || inputs.includes(param.name)));
  const closest = (candidates: Operation[]) => candidates.sort((a, b) => b.path.length - a.path.length)[0];
  const above = (read: Operation) => write.path === read.path || write.path.startsWith(`${read.path}/`);
  const shape = (read: Operation) => buildAction(read, "read", scopeParam).action.response ?? {};

  const single = closest(reads.filter((read) => above(read) && read.path.endsWith("}") && shape(read).items === undefined));
  const last = /\{([^}]+)\}[^{]*$/.exec(write.path)?.[1];
  const rows = single !== undefined || last === undefined ? undefined
    : closest(reads.filter((read) => write.path.startsWith(`${read.path}/{${last}}`) && shape(read).items !== undefined && (shape(read).fields ?? []).some((field) => field === last || field === "id")));
  const read = single ?? rows;
  const fields = read === undefined ? [] : shape(read).fields ?? [];
  if (read === undefined || fields.length === 0) return undefined;

  const find = rows === undefined ? undefined : { [fields.includes(last!) ? last! : "id"]: last! };
  const values = write.params.filter((param) => param.in === "body" && fields.includes(param.name) && !isSecret(param.name)).map((param) => param.name);
  const state = fields.find((field) => /^(status|state)$/i.test(field));
  const fixed = values.length === 0 && !write.params.some((param) => param.in === "body") ? state : undefined;
  if (values.length === 0 && fixed === undefined) return undefined;

  const taken = [actions, missing].flatMap((known) => Object.keys(known).filter((name) => known[name]!.operation === read.key && known[name]!.effect === "read"))[0];
  const lookup = taken ?? uniqueId(snakeCase(read.key), [...Object.keys(actions), ...Object.keys(missing)]);
  const given = read.params.map((param) => param.name).filter((name) => inputs.includes(name));
  const title = fields.filter((field) => /(name|title|email)$/i.test(field)).slice(0, 2);
  const shown = fixed === undefined ? values : [fixed];
  const label = (name: string) => (shown.filter((other) => inWords(other) === inWords(name)).length > 1 ? name : inWords(name));
  const changes = Object.fromEntries(shown.map((name) => [label(name), fixed === undefined ? { now: name, after: name } : { now: name }]));
  const preview = { lookup, ...(given.length === 0 ? {} : { with: Object.fromEntries(given.map((name) => [name, name])) }), ...(find === undefined ? {} : { find }), ...(title.length === 0 ? {} : { title }), changes };
  if (!Object.hasOwn(actions, lookup)) {
    // Two changes to one record share a lookup, so it needs the fields of both.
    const { action } = buildAction(read, "read", scopeParam);
    const needed = [...title, ...shown, ...Object.keys(find ?? {}), ...(missing[lookup]?.response?.fields ?? [])];
    missing[lookup] = { ...action, response: { ...action.response, fields: fields.filter((field) => needed.includes(field)) } };
  }
  return {
    action: id,
    yaml: YAML.stringify({ preview }).trimEnd(),
    note: fixed === undefined ? "Keep only what staff should see." : `Add becomes: <what ${fixed} will be> if this change always gives the same result.`,
  };
}

/** A value nobody should see on a screen. Goes by the words in its name, so `shipping` is not a `pin`. */
const isSecret = (name: string): boolean => /\b(pass|password|passcode|passphrase|secret|token|pin|key|cvv|cvc|ssn)\b/i.test(inWords(name));

/** `startsAt` or `starts_at` as `Starts at`. */
function inWords(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[^A-Za-z0-9]+/g, " ").trim().toLowerCase();
  return words === "" ? "Value" : words[0]!.toUpperCase() + words.slice(1);
}

/**
 * Suggests the reply settings that the reply schema shows: a boolean `success` or `ok` for a change, and a flag
 * that says a list is whole for a list. Only top-level fields are looked at.
 */
function replySettingWarnings(id: string, schema: JsonSchema | undefined, effect: "read" | "write", isList: boolean): string[] {
  if (schema === undefined || !isObject(schema.properties)) return [];
  const properties = schema.properties;
  const warnings: string[] = [];
  if (effect === "write") {
    const name = ["success", "ok"].find((key) => typeOf(properties[key]).includes("boolean"));
    if (name !== undefined) {
      warnings.push(`${id}: the reply has a boolean ${name}. Set response.success: { field: "${name}", equals: true }, so the change is reported as done only when the business system confirms it.`);
    }
  }
  if (effect === "read" && isList) {
    const more = ["hasMore", "has_more"].find((key) => typeOf(properties[key]).includes("boolean"));
    const cursor = ["nextCursor", "next_cursor", "nextPage"].find((key) => typeOf(properties[key]).includes("null"));
    if (more !== undefined) {
      warnings.push(`${id}: the reply has ${more}. Set response.complete: { field: "${more}", equals: false }, so the list is shown as whole only when the business system says nothing more follows.`);
    } else if (cursor !== undefined) {
      warnings.push(`${id}: the reply has a nullable ${cursor}. Set response.complete: { field: "${cursor}", equals: null }, so the list is shown as whole only when there is no next page.`);
    }
  }
  return warnings;
}

function typeOf(schema: unknown): string[] {
  if (!isObject(schema)) return [];
  if (typeof schema.type === "string") return [schema.type];
  return Array.isArray(schema.type) ? schema.type.filter((item): item is string => typeof item === "string") : [];
}

/** Suggests where the rows are, which fields they have, and which field holds the scope. */
function suggestResponse(schema: JsonSchema | undefined, scopeParam: string | undefined): SystemAction["response"] | undefined {
  if (schema === undefined) return undefined;
  let items: string | undefined;
  let row: JsonSchema | undefined;
  if (isArraySchema(schema)) {
    items = "";
    row = isObject(schema.items) ? schema.items : undefined;
  } else if (isObject(schema.properties)) {
    const arrays = Object.entries(schema.properties).filter(
      (entry): entry is [string, JsonSchema] => isObject(entry[1]) && isArraySchema(entry[1]) && isRowSchema(entry[1].items)
    );
    const onlyArray = arrays.length === 1 ? arrays[0] : undefined;
    if (onlyArray !== undefined) {
      items = onlyArray[0];
      row = onlyArray[1].items as JsonSchema;
    } else {
      row = schema;
    }
  } else {
    row = schema;
  }

  const response: NonNullable<SystemAction["response"]> = {};
  if (items !== undefined) response.items = items;
  const properties = row !== undefined && isObject(row.properties) ? row.properties : undefined;
  if (properties !== undefined) {
    response.fields = Object.keys(properties);
    if (scopeParam !== undefined && Object.hasOwn(properties, scopeParam)) response.scopeField = scopeParam;
  }
  return Object.keys(response).length === 0 ? undefined : response;
}

function isArraySchema(schema: JsonSchema): boolean {
  return schema.type === "array" || (Array.isArray(schema.type) && schema.type.includes("array"));
}

function isRowSchema(schema: unknown): boolean {
  return isObject(schema) && (schema.type === "object" || isObject(schema.properties));
}

/** A snake_case action id from an operationId or `METHOD /path`. */
function snakeCase(key: string): string {
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2");
  const id = spaced.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (id === "") return "operation";
  return /^[a-z]/.test(id) ? id : `op_${id}`;
}

function uniqueId(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}_${n}`;
    if (!taken.includes(candidate)) return candidate;
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
