import { createHmac, timingSafeEqual } from "node:crypto";
import { signedInId } from "./people.ts";

/** Longest life a token may ask for. A host mints one per request or page, not per login. */
const MAX_LIFETIME_S = 60 * 60;
const CLOCK_SKEW_S = 30;

const b64 = (value: string) => Buffer.from(value).toString("base64url");
const sign = (text: string, secret: string) => createHmac("sha256", secret).update(text).digest();

function requireSecret(secret: string | undefined): string {
  if (secret === undefined || secret.length < 32) throw new Error("NATE_WEB_SECRET must be set to at least 32 characters.");
  return secret;
}

/** Called by the host application, on its server, after it has signed the person in. */
export function mintWebToken(opts: { person: string; from?: string; assistant: string; secret: string; manage?: boolean; lifetimeS?: number; now?: Date }): string {
  const secret = requireSecret(opts.secret);
  const iat = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  const exp = iat + Math.min(opts.lifetimeS ?? 600, MAX_LIFETIME_S);
  const text = `${b64(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64(JSON.stringify({ sub: opts.person, aud: opts.assistant, ...(opts.from === undefined ? {} : { from: opts.from }), ...(opts.manage === true ? { manage: true } : {}), iat, exp }))}`;
  return `${text}.${sign(text, secret).toString("base64url")}`;
}

/**
 * Returns the person id, or undefined for any token that is not exactly right. A token with `from` names someone by
 * the host application's own id, and is returned as `hub:123` so it can never be mistaken for a listed person.
 */
export function verifyWebToken(token: string | undefined, opts: { assistant: string; secret: string | undefined; now?: Date }): string | undefined {
  return verifyWebClaims(token, opts)?.person;
}

/** `manage`: the host application says this person may see everyone's changes and settle an uncertain one. */
export function verifyWebClaims(token: string | undefined, opts: { assistant: string; secret: string | undefined; now?: Date }): { person: string; manage: boolean } | undefined {
  const secret = requireSecret(opts.secret);
  const parts = token?.split(".") ?? [];
  if (parts.length !== 3) return undefined;
  const [head, body, mac] = parts as [string, string, string];
  const expected = sign(`${head}.${body}`, secret);
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
  try {
    const header = JSON.parse(Buffer.from(head, "base64url").toString()) as Record<string, unknown>;
    const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as Record<string, unknown>;
    const now = Math.floor((opts.now ?? new Date()).getTime() / 1000);
    const { sub, aud, from, iat, exp } = claims;
    if (header.alg !== "HS256" || aud !== opts.assistant || typeof sub !== "string" || sub === "") return undefined;
    if (typeof iat !== "number" || typeof exp !== "number") return undefined;
    if (iat > now + CLOCK_SKEW_S || exp <= now || exp - iat > MAX_LIFETIME_S) return undefined;
    const manage = claims.manage === true;
    if (from === undefined) return sub.includes(":") ? undefined : { person: sub, manage };
    return typeof from === "string" && /^[a-z][a-z0-9_]*$/.test(from) ? { person: signedInId(from, sub), manage } : undefined;
  } catch {
    return undefined;
  }
}
