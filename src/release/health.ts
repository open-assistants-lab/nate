import { SIGNED_IN, signedInId, type People } from "../runtime/index.ts";
import { tokenSubject } from "../server/local.ts";
import { mintWebToken } from "../runtime/web-token.ts";

/**
 * `ok`: the port is this assistant. `not ours`: health answers, but the session route refuses this
 * assistant's token, so another program or an old secret holds the port. `unverified`: health answers
 * but nothing can be checked (no secret or no person). Never prints the secret.
 */
export type ServiceHealth = "ok" | "unverified" | "not ours" | "unhealthy" | "unreachable";

const CHECK_TIMEOUT_MS = 2000;
/** Long enough for one request. The token is only ever used for this check. */
const CHECK_TOKEN_LIFETIME_S = 60;

/**
 * Health alone can be answered by another program. So once health is ok, a session route is asked
 * with a token for this assistant and a person. This assistant answers 404 for a session that does not
 * exist, because the token was accepted; a refused token gets 401.
 */
export async function serviceHealth(opts: { port: number; assistant: string; secret: string | undefined; people: People }): Promise<ServiceHealth> {
  const base = `http://127.0.0.1:${opts.port}`;
  const health = await get(`${base}/eve/v1/health`);
  if (health === undefined) return "unreachable";
  await health.body?.cancel();
  if (!health.ok) return "unhealthy";

  // Asked without a token first, so a program that is not ours is never handed one.
  const closed = await get(`${base}/eve/v1/session/none/stream`);
  if (closed === undefined) return "unreachable";
  await closed.body?.cancel();
  if (closed.status !== 401) return "not ours";

  const listed = Object.keys(opts.people).sort()[0];
  const everyone = opts.people[SIGNED_IN];
  // The session asked for does not exist, so this id is never used for anything.
  const person = listed ?? (everyone === undefined ? undefined : signedInId(everyone.from, "nate-status"));
  if (opts.secret === undefined || person === undefined) return "unverified";
  let token: string;
  try {
    token = mintWebToken({ ...tokenSubject(person), assistant: opts.assistant, secret: opts.secret, lifetimeS: CHECK_TOKEN_LIFETIME_S });
  } catch {
    return "unverified";
  }

  const session = await get(`${base}/eve/v1/session/none/stream`, { authorization: `Bearer ${token}` });
  if (session === undefined) return "unreachable";
  await session.body?.cancel();
  if (session.status === 404) return "ok";
  if (session.status === 401) return "not ours";
  return "unverified";
}

async function get(url: string, headers: Record<string, string> = {}): Promise<Response | undefined> {
  try {
    return await fetch(url, { headers, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
  } catch {
    return undefined;
  }
}
