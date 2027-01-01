/**
 * An example of a customer's website server, in one file with no framework. It signs a person in,
 * keeps the token on the server, and talks to a Nate assistant over its HTTP API. Synthetic data only.
 *
 *   ASSISTANT_URL=http://127.0.0.1:4100 ASSISTANT=stock_checker NATE_WEB_SECRET=... PEOPLE_FILE=../../people.yaml node server.ts
 *
 * The person picker is a stand-in for a real login. A real website signs people in with its own login.
 * See docs/guides/website.md.
 */
import { createHmac, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { parse } from "yaml";
import { Client, ClientError, SessionNotActiveError, type ClientSession, type ClientSessionState } from "eve/client";

/** How long a token from this server may live. The assistant accepts at most an hour. */
const TOKEN_LIFETIME_S = 10 * 60;
const COOKIE = "site_session";
/** Statuses that mean the access changed or the conversation is over: the browser must start again. */
const ENDED_STATUSES = [401, 403, 404, 409];

export interface WebsiteOptions {
  assistantUrl: string;
  /** The assistant's folder name, which is also the token's audience. */
  assistant: string;
  secret: string;
  /** The assistant's people.yaml. The picker lists its people, and a person removed from it is refused. */
  peopleFile: string;
  port?: number;
  /** Who may see everyone's changes and settle an uncertain one. Your own login decides this; here it is a list. */
  managers?: string[];
}

/** The assistant's question, as it sends it with each confirmation. See docs/guides/website.md. */
interface Card {
  title: string;
  record: string | null;
  changedSinceAsked: boolean;
  changes: { label: string; now: string | null; after?: string | null }[];
  sends: { name: string; value: string | null }[];
}

interface Conversation {
  person: string;
  state?: ClientSessionState;
  /** Confirmations the person has not answered yet. */
  waiting: { interactionId: string; prompt: string; card?: Card }[];
}

type Turn =
  | { status: "completed" | "failed"; reply: string; error?: string }
  | { status: "awaiting-confirmation"; reply: string; confirm: string[]; cards: (Card | null)[] }
  | { status: "access-changed"; message: string };

const ACCESS_CHANGED = "Your access changed, or you signed out. Start a new conversation.";

/** A token for one person, as the website's server mints it. HS256, a short life, and the claims the assistant checks. */
function mintToken(secret: string, assistant: string, person: string, manage = false): string {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const head = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: person, aud: assistant, ...(manage ? { manage: true } : {}), iat: now, exp: now + TOKEN_LIFETIME_S })}`;
  return `${head}.${createHmac("sha256", secret).update(head).digest("base64url")}`;
}

async function people(file: string): Promise<Record<string, { name: string }>> {
  const parsed = parse(await readFile(file, "utf8")) as { people?: Record<string, { name: string }> } | null;
  return parsed?.people ?? {};
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers }).end(JSON.stringify(body));
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = "";
  for await (const chunk of req) text += chunk;
  try {
    const parsed = JSON.parse(text || "{}") as unknown;
    return parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function sessionCookie(req: IncomingMessage): string | undefined {
  return req.headers.cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
}

/** Starts the website on 127.0.0.1. Returns its address and a way to stop it. */
export function startWebsite(opts: WebsiteOptions): Promise<{ url: string; close(): Promise<void> }> {
  const conversations = new Map<string, Conversation>();

  const client = (person: string) => new Client({
    baseUrl: opts.assistantUrl,
    headers: () => ({ authorization: `Bearer ${mintToken(opts.secret, opts.assistant, person)}` }),
  });

  /** Keeps the conversation's cursor, and reads what the assistant said or is waiting for. */
  async function read(conv: Conversation, session: ClientSession, result: { status: string; reply?: string; error?: { message?: string }; interactions: readonly { interactionId: string; request: { prompt?: string }; call?: { callId: string } }[] }): Promise<Turn> {
    if (result.status === "awaiting-input") {
      const cards = new Map<string, Card>();
      for await (const event of session.stream({ startIndex: 0, follow: false })) {
        if (event.type === "data.emitted" && event.data.kind === "nate.confirmation" && event.data.id !== undefined) cards.set(event.data.id, event.data.value as unknown as Card);
      }
      conv.waiting = result.interactions.map((i) => ({ interactionId: i.interactionId, prompt: i.request.prompt ?? "", card: cards.get(i.call?.callId ?? "") }));
      return { status: "awaiting-confirmation", reply: result.reply ?? "", confirm: conv.waiting.map((w) => w.prompt), cards: conv.waiting.map((w) => w.card ?? null) };
    }
    conv.waiting = [];
    if (result.status === "completed") return { status: "completed", reply: result.reply ?? "" };
    return { status: "failed", reply: result.reply ?? "", error: result.error?.message ?? result.status };
  }

  /** A status that means the conversation cannot go on. The browser is told to start again. */
  function ended(conv: Conversation, error: unknown): Turn | undefined {
    const gone = SessionNotActiveError.is(error) || (ClientError.is(error) && ENDED_STATUSES.includes(error.status));
    if (!gone) return undefined;
    conv.state = undefined;
    conv.waiting = [];
    return { status: "access-changed", message: ACCESS_CHANGED };
  }

  async function ask(conv: Conversation, text: string): Promise<Turn> {
    const eve = client(conv.person);
    try {
      if (conv.state === undefined) {
        const created = await eve.sessions.create({ message: text });
        const result = await created.delivery.result();
        conv.state = created.session.state;
        return await read(conv, created.session, result);
      }
      const session = eve.sessions.attach(conv.state.sessionId, conv.state);
      const result = await (await session.send(text)).result();
      conv.state = session.state;
      return await read(conv, session, result);
    } catch (error) {
      const turn = ended(conv, error);
      if (turn !== undefined) return turn;
      throw error;
    }
  }

  async function answer(conv: Conversation, approve: boolean): Promise<Turn> {
    const eve = client(conv.person);
    if (conv.state === undefined) return { status: "access-changed", message: ACCESS_CHANGED };
    const session = eve.sessions.attach(conv.state.sessionId, conv.state);
    try {
      const result = await (await session.respond(conv.waiting.map((w) => ({ interactionId: w.interactionId, optionId: approve ? "approve" : "deny" })))).result();
      conv.state = session.state;
      return await read(conv, session, result);
    } catch (error) {
      const turn = ended(conv, error);
      if (turn !== undefined) return turn;
      throw error;
    }
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = new URL(req.url ?? "/", "http://site").pathname;
    const sid = sessionCookie(req);
    const conv = sid === undefined ? undefined : conversations.get(sid);
    // Another website can make a visitor's browser post here, but not as JSON and not under this address.
    if (req.method === "POST") {
      const origin = req.headers.origin;
      if (!/^application\/json\b/.test(req.headers["content-type"] ?? "") || (origin !== undefined && new URL(origin, "http://none").host !== req.headers.host)) {
        return send(res, 403, { error: "Requests must come from this website." });
      }
    }

    if (req.method === "GET" && path === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'" }).end(PAGE);
      return;
    }
    if (req.method === "GET" && path === "/people") {
      const listed = Object.entries(await people(opts.peopleFile)).map(([id, p]) => ({ id, name: p.name }));
      return send(res, 200, { people: listed });
    }
    if (req.method === "POST" && path === "/session") {
      const { person } = await body(req);
      if (typeof person !== "string" || !Object.hasOwn(await people(opts.peopleFile), person)) {
        return send(res, 403, { error: "That person is not in the assistant's people file." });
      }
      const id = randomBytes(32).toString("hex");
      conversations.set(id, { person, waiting: [] });
      return send(res, 200, { person }, { "set-cookie": `${COOKIE}=${id}; HttpOnly; SameSite=Strict; Path=/` });
    }
    if (req.method === "POST" && path === "/sign-out") {
      if (sid !== undefined) conversations.delete(sid);
      return send(res, 200, { ok: true }, { "set-cookie": `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
    }
    if (conv === undefined) return send(res, 401, { error: "Sign in first." });

    // The assistant's own list of changes. This server adds who may manage them; the browser cannot ask for it.
    if (path === "/changes") {
      const manage = opts.managers?.includes(conv.person) === true;
      const { receipt, outcome } = req.method === "POST" ? await body(req) : {};
      // What the browser sent goes into an address, so only a receipt is let through.
      if (req.method === "POST" && (typeof receipt !== "string" || !/^[0-9a-f]{16}$/.test(receipt))) return send(res, 400, { error: "That is not a change." });
      const answered = await fetch(`${opts.assistantUrl}/eve/v1/nate/changes${req.method === "POST" ? `/${receipt}` : ""}`, {
        method: req.method,
        headers: { authorization: `Bearer ${mintToken(opts.secret, opts.assistant, conv.person, manage)}`, "content-type": "application/json" },
        ...(req.method === "POST" ? { body: JSON.stringify({ outcome }) } : {}),
      });
      const said = await answered.json().catch(() => ({})) as { message?: string };
      // Only the assistant's own sentence goes on, so an error cannot show the browser an internal address.
      if (!answered.ok) return send(res, answered.status, { error: "code" in said && said.message ? said.message : "The list of changes is not available." });
      return send(res, 200, { ...said, manage });
    }

    if (req.method === "POST" && path === "/message") {
      const { text } = await body(req);
      if (typeof text !== "string" || text.trim() === "") return send(res, 400, { error: "Type a message first." });
      if (conv.waiting.length > 0) return send(res, 409, { error: "Answer the pending confirmation first." });
      const turn = await ask(conv, text);
      return send(res, 200, turn);
    }
    if (req.method === "POST" && path === "/answer") {
      if (conv.waiting.length === 0) return send(res, 409, { error: "Nothing is waiting for a confirmation." });
      const { approve } = await body(req);
      return send(res, 200, await answer(conv, approve === true));
    }
    send(res, 404, { error: "Not found." });
  }

  const server = createServer((req, res) => {
    route(req, res).catch(() => send(res, 502, { error: "The assistant could not be reached. Try again." }));
  });
  return new Promise((resolve) => {
    server.listen(opts.port ?? 0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); }),
      });
    });
  });
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Stock checker (example website)</title>
<style>
  body { font: 16px/1.4 system-ui, sans-serif; max-width: 42rem; margin: 2rem auto; padding: 0 1rem; }
  #log p { margin: .4rem 0; white-space: pre-wrap; }
  #confirm { border: 2px solid #b45309; padding: .75rem; margin: 1rem 0; }
  pre { white-space: pre-wrap; background: #f5f5f4; padding: .5rem; }
  .note { color: #57534e; font-size: .9rem; }
  [hidden] { display: none; }
</style>
</head>
<body>
<h1>Stock checker</h1>
<p class="note">The person picker below is a stand-in for a real login. A real website signs people in with its own login and mints the token on its server, never in the browser.</p>

<section id="signin">
  <label>Sign in as <select id="person"></select></label>
  <button id="signin-button" type="button">Sign in</button>
</section>

<section id="chat" hidden>
  <div id="log" aria-live="polite"></div>
  <div id="confirm" hidden>
    <p>The assistant asks you to confirm this change. Nothing has been changed yet:</p>
    <div id="change"></div>
    <button id="yes" type="button">Confirm</button>
    <button id="no" type="button">Cancel</button>
  </div>
  <form id="form">
    <input id="text" autocomplete="off" placeholder="Ask about counts, or about a price" size="50">
    <button type="submit">Send</button>
  </form>
  <p><button id="changes-button" type="button">Changes made here</button></p>
  <ul id="changes"></ul>
  <p><button id="new" type="button">Start a new conversation</button> <button id="out" type="button">Sign out</button></p>
</section>

<p id="status" role="status"></p>

<script>
const $ = (id) => document.getElementById(id);
const setStatus = (text) => { $("status").textContent = text; };
const say = (who, text) => {
  const p = document.createElement("p");
  const label = document.createElement("strong");
  label.textContent = who + ": ";
  p.append(label, document.createTextNode(text));
  $("log").append(p);
};
async function call(path, body) {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
  return { status: response.status, data: await response.json() };
}
function showSignedIn(on) {
  $("signin").hidden = on;
  $("chat").hidden = !on;
  if (!on) { $("log").replaceChildren(); $("changes").replaceChildren(); $("confirm").hidden = true; }
}
const line = (tag, text) => { const el = document.createElement(tag); el.textContent = text; return el; };
/** Your own layout. Show every change and every value sent, always as text. */
function drawCard(card) {
  const box = document.createElement("div");
  box.append(line("p", card.title));
  if (card.changedSinceAsked) box.append(line("strong", "This changed after you were last asked. Please read it again."));
  if (card.record) box.append(line("h3", card.record));
  const shown = (value) => value === null ? "nothing" : value;
  for (const c of card.changes) box.append(line("p", c.label + ": " + shown(c.now) + (c.after === undefined ? "" : " → " + shown(c.after))));
  for (const s of card.sends) box.append(line("p", s.name + ": " + shown(s.value)));
  return box;
}
const ENDED = { done: "Done", not_done: "Not done", unknown: "Not sure. Check the shop system" };
function drawChanges(data) {
  $("changes").replaceChildren(...data.changes.map((c) => {
    const item = line("li", new Date(c.at).toLocaleString() + " · " + (c.personName || c.person) + " · " + (c.title || c.action) + " · " + ENDED[c.outcome]);
    if (c.outcome === "unknown" && data.manage) for (const [outcome, label] of [["happened", "It happened"], ["did_not_happen", "It did not"]]) {
      const button = line("button", label);
      button.type = "button";
      button.addEventListener("click", async () => { const r = await call("/changes", { receipt: c.receipt, outcome }); if (!showProblem(r)) loadChanges(); });
      item.append(" ", button);
    }
    return item;
  }));
  if (data.changes.length === 0) $("changes").replaceChildren(line("li", "None yet."));
}
async function loadChanges() {
  const response = await fetch("/changes");
  const data = await response.json();
  if (!showProblem({ status: response.status, data })) drawChanges(data);
}
function showTurn(turn) {
  if (turn.status === "access-changed") {
    showSignedIn(false);
    setStatus(turn.message);
    return;
  }
  if (turn.reply) say("Assistant", turn.reply);
  if (turn.error) setStatus(turn.error);
  const waiting = turn.status === "awaiting-confirmation";
  $("confirm").hidden = !waiting;
  $("change").replaceChildren(...(waiting ? turn.confirm.map((text, i) => turn.cards[i] ? drawCard(turn.cards[i]) : line("pre", text)) : []));
}
function showProblem(result) {
  if (result.status === 401 || result.status === 403) { showSignedIn(false); setStatus(result.data.error || "Sign in first."); return true; }
  if (result.status === 409) { setStatus(result.data.error); return true; }
  if (result.status >= 400) { setStatus(result.data.error || "Something went wrong."); return true; }
  return false;
}

async function loadPeople() {
  const response = await fetch("/people");
  const { people } = await response.json();
  for (const person of people) {
    const option = document.createElement("option");
    option.value = person.id;
    option.textContent = person.name;
    $("person").append(option);
  }
}

$("signin-button").onclick = async () => {
  const result = await call("/session", { person: $("person").value });
  if (showProblem(result)) return;
  showSignedIn(true);
  setStatus("Signed in as " + $("person").selectedOptions[0].textContent + ".");
};
$("form").onsubmit = async (event) => {
  event.preventDefault();
  const text = $("text").value;
  if (text.trim() === "") return;
  say("You", text);
  $("text").value = "";
  setStatus("Waiting for the assistant...");
  const result = await call("/message", { text });
  if (showProblem(result)) return;
  setStatus("");
  showTurn(result.data);
};
$("yes").onclick = () => answer(true);
$("no").onclick = () => answer(false);
async function answer(approve) {
  setStatus("Sending your answer...");
  const result = await call("/answer", { approve });
  if (showProblem(result)) return;
  setStatus(approve ? "Answer sent." : "Cancelled. Nothing was changed.");
  showTurn(result.data);
}
$("changes-button").onclick = loadChanges;
$("new").onclick = async () => {
  await call("/sign-out");
  showSignedIn(false);
  setStatus("Choose who to sign in as.");
};
$("out").onclick = async () => {
  await call("/sign-out");
  showSignedIn(false);
  setStatus("Signed out.");
};
loadPeople();
</script>
</body>
</html>
`;

if (import.meta.main) {
  const env = process.env;
  const missing = ["ASSISTANT_URL", "ASSISTANT", "NATE_WEB_SECRET", "PEOPLE_FILE"].filter((name) => !env[name]);
  if (missing.length > 0) {
    console.error(`Set ${missing.join(", ")} first. See docs/guides/website.md.`);
    process.exit(2);
  }
  const site = await startWebsite({
    assistantUrl: env.ASSISTANT_URL!, assistant: env.ASSISTANT!, secret: env.NATE_WEB_SECRET!, peopleFile: env.PEOPLE_FILE!,
    port: Number(env.PORT ?? 8080),
    managers: (env.MANAGERS ?? "").split(",").filter((id) => id !== ""),
  });
  console.log(`Website example on ${site.url}`);
}
