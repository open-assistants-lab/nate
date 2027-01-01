/** The whole path: project files, generated Eve app, a real server, a fake business system and a scripted model. */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { loadProject } from "../../src/core/index.ts";
import { generateEveApp } from "../../src/eve/generate.ts";
import { Conversation, startApp, type RunningApp } from "../../src/server/local.ts";
import { TOKEN, startHarbourApi, type HarbourApi } from "../support/harbour-api.ts";
import { PEOPLE, harbourProject } from "../support/project.ts";

let api: HarbourApi, root: string, app: RunningApp, telegram: Server;
const sent: { method: string; body: Record<string, unknown> }[] = [];
const people = (text: string) => writeFile(join(root, "people.yaml"), text);
const counts = (input: object) => `call:shop_list_counts ${JSON.stringify(input)}`;
const price = (input: object) => `call:shop_set_price ${JSON.stringify(input)}`;
const writes = () => api.requests.filter((r) => r.method !== "GET");
const receipts = async () => (await readFile(join(app.dataDir, "receipts.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);

async function until<T>(read: () => T | undefined): Promise<T> {
  for (let i = 0; i < 150; i++) {
    const value = read();
    if (value !== undefined) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out.\n${app.logs().slice(-2000)}`);
}

const start = async () => {
  const dir = join(root, ".nate/build/stock_checker");
  await generateEveApp(await loadProject(root), "stock_checker", dir, { linkModules: true });
  const { port } = telegram.address() as { port: number };
  return startApp({ dir, root, assistant: "stock_checker", dataDir: join(root, ".nate/data/stock_checker"), env: {
    TELEGRAM_BOT_TOKEN: "1:test", TELEGRAM_WEBHOOK_SECRET_TOKEN: "hook-secret", NATE_TELEGRAM_API_URL: `http://127.0.0.1:${port}`,
  } });
};

before(async () => {
  api = await startHarbourApi();
  telegram = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    sent.push({ method: req.url!.split("/").pop()!, body: JSON.parse(text || "{}") as Record<string, unknown> });
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, result: { message_id: sent.length, chat: { id: 1001, type: "private" }, date: 1 } }));
  });
  await new Promise<void>((r) => telegram.listen(0, "127.0.0.1", r));
  root = await harbourProject(api.url);
  app = await start();
});
after(async () => {
  await app?.stop();
  await api?.close();
  telegram?.closeAllConnections();
  telegram?.close();
  if (root) await rm(root, { recursive: true, force: true });
});
beforeEach(async () => { await people(PEOPLE); api.requests.length = 0; sent.length = 0; });

test("a manager sees her own site, without cost or totals from other sites", async () => {
  const reply = await new Conversation(app, "maria").say(counts({ siteId: "north" }));
  assert.equal(reply.status, "completed");
  assert.match(reply.text, /sourdough/);
  assert.match(reply.text, /"count":0/);
  assert.doesNotMatch(reply.text, /cost|total|harbour/i);
});

test("another site, no site, or an extra input reaches nothing", async () => {
  for (const input of [{ siteId: "harbour" }, {}, { siteId: "north", cost: 1 }]) {
    const reply = await new Conversation(app, "maria").say(counts(input));
    assert.doesNotMatch(reply.text, /sourdough|Harbour Quay/, JSON.stringify(input));
  }
  assert.deepEqual(api.requests, []);
});

test("someone without the grant cannot change a price, and is never asked to confirm", async () => {
  const reply = await new Conversation(app, "sam").say(price({ siteId: "harbour", itemId: "sourdough", price: 1 }));
  assert.equal(reply.status, "completed");
  assert.match(reply.text, /denied/);
  assert.deepEqual(api.requests, []);
});

test("a change waits for confirmation, shows every value, and happens once", async () => {
  const talk = new Conversation(app, "maria");
  const asked = await talk.say(price({ siteId: "north", itemId: "sourdough", price: 8.5 }));
  assert.equal(asked.status, "awaiting-confirmation");
  assert.match(asked.confirm![0]!, /north[\s\S]*sourdough[\s\S]*8\.5/);
  assert.deepEqual(writes(), []);
  const done = await talk.answer(true);
  assert.match(done.text, /"status":"ok"/);
  assert.doesNotMatch(done.text, /cost/);
  assert.equal(writes().length, 1);
  assert.ok(writes()[0]!.key, "sends an idempotency key");
});

test("answering no changes nothing", async () => {
  const talk = new Conversation(app, "maria");
  await talk.say(price({ siteId: "north", itemId: "sourdough", price: 99 }));
  await talk.answer(false);
  assert.deepEqual(writes(), []);
});

test("access removed while a change waits stops the change", async () => {
  const talk = new Conversation(app, "maria");
  await talk.say(price({ siteId: "north", itemId: "sourdough", price: 5 }));
  await people(PEOPLE.replace("      - { action: shop.set_price, scopes: [north] }\n", ""));
  await talk.answer(true).catch(() => undefined);
  assert.deepEqual(writes(), []);
});

test("an old conversation is closed when access changes, and a new one starts clean", async () => {
  const talk = new Conversation(app, "maria");
  assert.match((await talk.say(counts({ siteId: "north" }))).text, /sourdough/);
  await people(PEOPLE.replace("scopes: [north], fields", "scopes: [airport], fields"));
  await assert.rejects(talk.say("What did you just tell me?"));
  assert.doesNotMatch((await new Conversation(app, "maria").say("Hello")).text, /sourdough/);
});

test("one person cannot continue another's conversation, and strangers get nothing", async () => {
  const talk = new Conversation(app, "maria");
  await talk.say(counts({ siteId: "north" }));
  const { mintWebToken } = await import("../../src/runtime/web-token.ts");
  const post = (path: string, token?: string) => fetch(`${app.url}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ message: "hi" }) });
  const token = (person: string) => mintWebToken({ person, assistant: "stock_checker", secret: app.secret });
  assert.equal((await post("/eve/v1/session")).status, 401);
  assert.equal((await post("/eve/v1/session", token("nobody"))).status, 401);
  assert.equal((await post(`/eve/v1/session/${talk.sessionId}`, token("sam"))).status, 409);
  assert.equal((await fetch(`${app.url}/eve/v1/session/${talk.sessionId}/stream`, { headers: { authorization: `Bearer ${token("sam")}` } })).status, 404);
});

test("a lost reply is reported as unknown and never sent twice, even after a restart", async () => {
  const change = price({ siteId: "north", itemId: "croissant", price: 6 });
  api.nextWrite = "apply-then-drop";
  const first = await new Conversation(app, "olive").say(change);
  assert.match(first.text, /unknown/);
  assert.equal(writes().length, 1);
  await app.stop();
  app = await start();
  const again = await new Conversation(app, "olive").say(change);
  assert.match(again.text, /denied/);
  assert.equal(writes().length, 1);
  assert.equal(api.state.prices["north/croissant"], 6);
});

test("receipts and generated files hold no secrets or business values", async () => {
  await new Conversation(app, "maria").say(counts({ siteId: "north" }));
  const text = JSON.stringify(await receipts());
  assert.doesNotMatch(text, new RegExp(`${TOKEN}|sourdough|cost"`));
  assert.ok((await receipts()).every((r) => r.person && r.action && r.revision));
  assert.doesNotMatch(await readFile(join(root, ".nate/build/stock_checker/agent/lib/config.ts"), "utf8"), new RegExp(TOKEN));
});

const update = (from: number, extra: object) => fetch(`${app.url}/eve/v1/telegram`, {
  method: "POST", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "hook-secret" },
  body: JSON.stringify({ update_id: Date.now(), ...extra, _: from }),
});
const text = (from: number, message: string, chat: object = { id: from, type: "private" }) =>
  update(from, { message: { message_id: Math.floor(Math.random() * 1e6), date: 1, chat, from: { id: from, is_bot: false, first_name: "T" }, text: message } });
const messages = () => sent.filter((s) => s.method === "sendMessage").map((s) => s.body);

test("Telegram: a linked person gets an answer; a stranger learns only their own ID; groups are ignored", async () => {
  await text(1001, counts({ siteId: "north" }));
  await until(() => messages().find((m) => /sourdough/.test(String(m.text))));
  assert.doesNotMatch(JSON.stringify(messages()), /cost|harbour/i);
  sent.length = 0; api.requests.length = 0;
  await text(9999, "/start");
  assert.match(String((await until(() => messages()[0])).text), /9999/);
  await text(9999, counts({ siteId: "north" }));
  await text(1001, counts({ siteId: "north" }), { id: -5, type: "group", title: "Shop" });
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(messages().length, 1);
  assert.deepEqual(api.requests, []);
});

test("Telegram: a change is confirmed with a button, by the person who asked", async () => {
  await text(1001, price({ siteId: "north", itemId: "sourdough", price: 7.25 }));
  const prompt = await until(() => messages().find((m) => m.reply_markup !== undefined));
  assert.match(String(prompt.text), /7\.25/);
  assert.deepEqual(writes(), []);
  const id = sent.findIndex((s) => s.body === prompt) + 1;
  const buttons = (prompt.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard.flat();
  const press = (from: number) => update(from, { callback_query: { id: `q${from}`, from: { id: from, is_bot: false, first_name: "T" }, data: buttons.find((b) => b.text === "Approve")!.callback_data, message: { message_id: id, date: 1, chat: { id: 1001, type: "private" }, text: String(prompt.text) } } });
  await press(1002);
  await new Promise((r) => setTimeout(r, 1000));
  assert.deepEqual(writes(), []);
  await press(1001);
  await until(() => writes()[0]);
  assert.equal(writes().length, 1);
});

test("Telegram: typing approve confirms the one change shown; with two waiting it asks which", async () => {
  const waiting = () => messages().filter((m) => m.reply_markup !== undefined).length;
  await text(1001, price({ siteId: "north", itemId: "rye", price: 4 }));
  await until(() => waiting() || undefined);
  await text(1001, "Approve");
  await until(() => writes()[0]);
  assert.equal(writes().length, 1);
  sent.length = 0; api.requests.length = 0;
  await text(1001, `${price({ siteId: "north", itemId: "rye", price: 5 })}\n${price({ siteId: "north", itemId: "bun", price: 2 })}`);
  await until(() => (waiting() === 2 ? true : undefined));
  await text(1001, "approve");
  await until(() => messages().find((m) => /More than one change is waiting/.test(String(m.text))));
  assert.deepEqual(writes(), []);
});
