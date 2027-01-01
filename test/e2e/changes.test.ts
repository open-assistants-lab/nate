/** What the business's own app gets: the question as data, a list of changes, and a way to settle an uncertain one. */
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "eve/client";
import { loadProject } from "../../src/core/index.ts";
import { generateEveApp } from "../../src/eve/generate.ts";
import { mintWebToken } from "../../src/runtime/web-token.ts";
import { startApp, type RunningApp } from "../../src/server/local.ts";
import { startHarbourApi, type HarbourApi } from "../support/harbour-api.ts";
import { harbourProject } from "../support/project.ts";

let api: HarbourApi, root: string, app: RunningApp;
before(async () => {
  api = await startHarbourApi();
  root = await harbourProject(api.url);
  const dir = join(root, ".nate/build/stock_checker");
  await generateEveApp(await loadProject(root), "stock_checker", dir, { linkModules: true });
  app = await startApp({ dir, root, assistant: "stock_checker", dataDir: join(root, ".nate/data/stock_checker") });
});
after(async () => { await app?.stop(); await api?.close(); if (root) await rm(root, { recursive: true, force: true }); });

const token = (person: string, manage = false) => mintWebToken({ person, assistant: app.assistant, secret: app.secret, manage });
const sent = () => api.requests.filter((r) => r.method !== "GET").length;
async function change(price: number, person = "maria") {
  const client = new Client({ baseUrl: app.url, headers: () => ({ authorization: `Bearer ${token(person)}` }) });
  const { session, delivery } = await client.sessions.create({ message: `call:shop_set_price {"siteId":"north","itemId":"sourdough","price":${price}}` });
  const result = await delivery.result();
  const data: { kind: string; id?: string; value: Record<string, unknown> }[] = [];
  for await (const event of session.stream({ startIndex: 0, follow: false })) if (event.type === "data.emitted") data.push(event.data as never);
  const question = result.interactions[0];
  return { data, question, yes: async () => (await session.respond([{ interactionId: question!.interactionId, optionId: "approve" }])).result({ signal: AbortSignal.timeout(60_000) }) };
}
async function http(path: string, auth?: string, body?: unknown) {
  const response = await fetch(`${app.url}/eve/v1/nate/changes${path}`, { method: body === undefined ? "GET" : "POST", headers: { ...(auth === undefined ? {} : { authorization: `Bearer ${auth}` }), "content-type": "application/json" }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() as { changes: Record<string, unknown>[]; total: number; code?: string } };
}

test("the question also arrives as data, tied to the same call, and the model never sees it", async () => {
  const { data, question, yes } = await change(9);
  assert.equal(data.length, 1);
  assert.equal(data[0]!.kind, "nate.confirmation");
  const { callId, ...card } = data[0]!.value;
  assert.equal(callId, question!.call?.callId);
  assert.deepEqual(card, { action: "shop.set_price", title: "Change the selling price of an item at one site", record: null, changedSinceAsked: false, changes: [], sends: [{ name: "siteId", value: "north" }, { name: "itemId", value: "sourdough" }, { name: "price", value: "9" }] });
  const done = await yes();
  assert.doesNotMatch(String(done.reply), /changedSinceAsked/);
  assert.equal(sent(), 1);
});

test("each person lists their own changes, and someone the app lets manage sees them all", async () => {
  await change(7, "olive");
  const mine = await http("", token("maria"));
  assert.deepEqual(mine.body.changes.map((c) => [c.personName, c.title, c.outcome, c.scopes]), [["Maria", "Change the selling price of an item at one site", "done", ["north"]]]);
  assert.doesNotMatch(JSON.stringify(mine.body), /sourdough|inputHash/, "no values");
  assert.deepEqual((await http("", token("sam"))).body.changes, []);
  const all = await http("?limit=1", token("sam", true));
  assert.equal(all.body.total, 2);
  assert.equal(all.body.changes.length, 1);
});

test("nobody gets in without a good token", async () => {
  for (const auth of [undefined, "junk", token("stranger", true), mintWebToken({ person: "maria", assistant: "other", secret: app.secret, manage: true })]) {
    assert.equal((await http("", auth)).status, 401);
    assert.equal((await http("/x", auth, { outcome: "happened" })).status, 401);
  }
});

test("a lost reply is settled from the app, by someone allowed to, and then it can be asked again", async () => {
  api.requests.length = 0;
  api.nextWrite = "apply-then-drop";
  const lost = await change(6);
  await lost.yes();
  const open = await http("?open=1", token("sam", true));
  assert.equal(open.body.total, 1);
  const receipt = String(open.body.changes[0]!.receipt);
  assert.equal((await change(6)).question, undefined, "blocked while nobody knows");

  assert.equal((await http(`/${receipt}`, token("maria"), { outcome: "did_not_happen" })).status, 403, "asking for it does not let her settle it");
  for (const bad of [{}, { outcome: "maybe" }, "not json", null]) assert.equal((await http(`/${receipt}`, token("sam", true), bad)).status, 400);
  assert.equal((await http("/0000000000000000", token("sam", true), { outcome: "happened" })).status, 409);
  const settled = await http(`/${receipt}`, token("sam", true), { outcome: "did_not_happen" });
  assert.deepEqual(settled.body as unknown, { receipt, outcome: "not_done", settledBy: "sam" });
  assert.equal((await http(`/${receipt}`, token("sam", true), { outcome: "happened" })).status, 409, "once");
  assert.equal((await http("?open=1", token("sam", true))).body.total, 0);
  assert.equal(sent(), 1, "settling sends nothing");
  await (await change(6)).yes();
  assert.equal(sent(), 2);
});
