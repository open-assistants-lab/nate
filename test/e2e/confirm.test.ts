/** The person who asked sees the exact change and clearly agrees to that one. How they say so is up to the channel. */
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

const sent = () => api.requests.filter((r) => r.method !== "GET").length;
const SOURDOUGH = 'call:shop_set_price {"siteId":"north","itemId":"sourdough","price":9}';
const CROISSANT = 'call:shop_set_price {"siteId":"north","itemId":"croissant","price":5}';
const PRESS = { signal: AbortSignal.timeout(60_000) };
async function ask(message = SOURDOUGH, person = "maria") {
  api.requests.length = 0;
  const client = new Client({ baseUrl: app.url, headers: () => ({ authorization: `Bearer ${mintWebToken({ person, assistant: app.assistant, secret: app.secret })}` }) });
  const { session, delivery } = await client.sessions.create({ message });
  const result = await delivery.result();
  assert.equal(result.status, "awaiting-input");
  const ids = (result.interactions as readonly { interactionId: string; request: { prompt: string } }[]);
  const press = async (id: string, optionId = "approve") => (await session.respond([{ interactionId: id, optionId }])).result(PRESS);
  const say = async (words: string) => (await session.send(words)).result(PRESS);
  return { session, ids, press, say };
}

for (const words of ["approve", "Approve", " APPROVE ", "yes", "Yes.", "yes please", "Yes, please!"]) {
  test(`typing ${JSON.stringify(words)} confirms the one change that was shown, once`, async () => {
    const { ids, press, say } = await ask();
    assert.match(ids[0]!.request.prompt, /sourdough[\s\S]*9/);
    await say(words);
    assert.equal(sent(), 1);
    await press(ids[0]!.interactionId).catch(() => undefined);
    assert.equal(sent(), 1);
  });
}

test("pressing the button confirms it too", async () => {
  const { ids, press } = await ask();
  await press(ids[0]!.interactionId);
  assert.equal(sent(), 1);
});

for (const words of ["approve, and what about harbour?", "don't approve", "ok do it", "yes but make it 10", "yes?", "yesterday", "1", "2"]) {
  test(`${JSON.stringify(words)} is not a clear yes to this change, so nothing is sent`, async () => {
    const { say } = await ask();
    await say(words);
    assert.equal(sent(), 0);
  });
}

test("with two changes waiting, a typed approve asks which one, and each button still works", async () => {
  const { ids, press, say } = await ask(`${SOURDOUGH}\n${CROISSANT}`);
  assert.equal(ids.length, 2);
  await assert.rejects(say("approve"), /More than one change is waiting/);
  await assert.rejects(say("yes"), /More than one change is waiting/);
  assert.equal(sent(), 0);
  const croissant = ids.find((i) => /croissant/.test(i.request.prompt))!;
  await press(croissant.interactionId);
  const sourdough = ids.find((i) => i !== croissant)!;
  await press(sourdough.interactionId, "deny");
  assert.deepEqual(api.requests.filter((r) => r.method !== "GET").map((r) => r.path), ["/sites/north/prices/croissant"]);
});

test("once only one of the two is left, typing approve is clear again", async () => {
  const { ids, press, say } = await ask(`${SOURDOUGH}\n${CROISSANT}`);
  await press(ids[0]!.interactionId, "deny");
  await say("approve");
  assert.equal(sent(), 1);
});

test("a change left behind by a new question does not count as waiting", async () => {
  const { say } = await ask(`${SOURDOUGH}\n${CROISSANT}`);
  await say("never mind");
  assert.equal((await say('call:shop_set_price {"siteId":"north","itemId":"rye","price":4}')).status, "awaiting-input");
  await say("approve");
  assert.deepEqual(api.requests.filter((r) => r.method !== "GET").map((r) => r.path), ["/sites/north/prices/rye"]);
});

test("someone else cannot say yes for them, in words or by button", async () => {
  const { session, ids } = await ask();
  const olive = new Client({ baseUrl: app.url, headers: () => ({ authorization: `Bearer ${mintWebToken({ person: "olive", assistant: app.assistant, secret: app.secret })}` }) }).sessions.attach(session.state!.sessionId!);
  await assert.rejects(olive.send("approve"));
  await assert.rejects(olive.respond([{ interactionId: ids[0]!.interactionId, optionId: "approve" }]));
  assert.equal(sent(), 0);
});

test("typing deny, or pressing it, sends nothing", async () => {
  await (await ask()).say("deny");
  assert.equal(sent(), 0);
  const { ids, press } = await ask();
  await press(ids[0]!.interactionId, "deny");
  assert.equal(sent(), 0);
});

test("yes with nothing waiting is an ordinary message", async () => {
  const { ids, press, say } = await ask();
  await press(ids[0]!.interactionId, "deny");
  assert.equal((await say("yes")).status, "completed");
  assert.equal(sent(), 0);
});
