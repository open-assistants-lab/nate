/** In the real app: the person sees the record as it is and as it will be, and a yes covers only that. */
import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { Client } from "eve/client";
import { checkProject, loadProject } from "../../src/core/index.ts";
import { generateEveApp } from "../../src/eve/generate.ts";
import { mintWebToken } from "../../src/runtime/web-token.ts";
import { startApp, type RunningApp } from "../../src/server/local.ts";
import { startHarbourApi, type HarbourApi } from "../support/harbour-api.ts";
import { harbourProject } from "../support/project.ts";

let api: HarbourApi, root: string, app: RunningApp, dir: string;
const edit = async (file: string, from: string, to: string) => {
  const text = await readFile(join(root, file), "utf8");
  assert.ok(text.includes(from), `${file}: ${from}`);
  await writeFile(join(root, file), text.replace(from, to));
};
const start = async () => { app = await startApp({ dir, root, assistant: "stock_checker", dataDir: join(root, ".nate/data/stock_checker") }); };
before(async () => {
  api = await startHarbourApi();
  root = await harbourProject(api.url);
  await edit("systems/shop.yaml", "  set_price:\n", `  get_price:
    operation: getPrice
    effect: read
    scopeParam: siteId
    response: { scopeField: siteId, fields: [siteName, itemName, price] }
  set_price:
    preview:
      lookup: get_price
      with: { siteId: siteId, itemId: itemId }
      title: [itemName, siteName]
      changes: { Price: { now: price, after: price } }
`);
  dir = join(root, ".nate/build/stock_checker");
  await generateEveApp(await loadProject(root), "stock_checker", dir, { linkModules: true });
});
after(async () => { await app?.stop(); await api?.close(); if (root) await rm(root, { recursive: true, force: true }); });
beforeEach(() => { api.requests.length = 0; api.state.prices["north/sourdough"] = 8; });

const sent = () => api.requests.filter((r) => r.method !== "GET").length;
const CHANGE = 'call:shop_set_price {"siteId":"north","itemId":"sourdough","price":9}';
const client = (person = "maria") => new Client({ baseUrl: app.url, headers: () => ({ authorization: `Bearer ${mintWebToken({ person, assistant: app.assistant, secret: app.secret })}` }) });
async function ask(message = CHANGE) {
  const { session, delivery } = await client().sessions.create({ message });
  const result = await delivery.result();
  const asked = result.interactions as readonly { interactionId: string; request: { prompt: string } }[];
  const press = async (id = asked[0]!.interactionId) => (await client().sessions.attach(session.state!.sessionId!, session.state!).respond([{ interactionId: id, optionId: "approve" }])).result({ signal: AbortSignal.timeout(60_000) });
  return { result, asked, press };
}

test("nate check says who could never confirm, and then is satisfied", async () => {
  const before = await checkProject(root, {});
  assert.match(JSON.stringify(before.findings), /maria may change shop\.set_price, but not read shop\.get_price/);
  await edit("people.yaml", "      - { action: shop.set_price, scopes: [north] }\n", "      - { action: shop.set_price, scopes: [north] }\n      - { action: shop.get_price, scopes: [north] }\n");
  assert.equal((await checkProject(root, {})).ok, true);
  await edit("people.yaml", "action: shop.get_price, scopes: [north]", "action: shop.get_price, scopes: [harbour]");
  assert.match(JSON.stringify((await checkProject(root, {})).findings), /maria may change shop\.set_price for north, but not read shop\.get_price there/);
  await edit("people.yaml", "action: shop.get_price, scopes: [harbour]", "action: shop.get_price, scopes: [north]");
  await edit("people.yaml", "action: shop.set_price, scopes: [north]", 'action: shop.set_price, scopes: "*"');
  assert.match(JSON.stringify((await checkProject(root, {})).findings), /maria may change shop\.set_price everywhere, but read shop\.get_price only for north/);
  await edit("people.yaml", 'action: shop.set_price, scopes: "*" ', "action: shop.set_price, scopes: [north] ");
  await start();
});

test("the lookup is not a tool the model can use", async () => {
  await assert.rejects(readFile(join(dir, "agent/tools/shop_get_price.ts")));
});

test("the person sees the record by name, now and after, and the change is made once", async () => {
  const { asked, press } = await ask();
  assert.match(asked[0]!.request.prompt, /\nSourdough, North Street\nPrice: 8 → 9\nsiteId: north\nitemId: sourdough$/);
  assert.equal(sent(), 0);
  const done = await press();
  assert.equal(sent(), 1);
  assert.doesNotMatch(String(done.reply), /North Street/);
});

test("the record changes while they decide: nothing is sent, and the assistant is told why", async () => {
  const { press } = await ask();
  api.state.prices["north/sourdough"] = 12;
  const done = await press();
  assert.equal(sent(), 0);
  assert.match(String(done.reply), /changed after it was shown/);
  assert.match((await ask()).asked[0]!.request.prompt, /Price: 12 → 9/);
});

test("two changes at once each show their own record", async () => {
  const { asked, press } = await ask(`${CHANGE}\n${CHANGE.replace("sourdough", "croissant")}`);
  assert.deepEqual(asked.map((a) => a.request.prompt.split("\n")[1]).sort(), ["Croissant, North Street", "Sourdough, North Street"]);
  await press(asked.find((a) => /Croissant/.test(a.request.prompt))!.interactionId);
});

test("a restart while the question waits keeps what was shown", async () => {
  const first = await ask();
  const second = await ask(CHANGE.replace("9}", "10}"));
  await app.stop();
  await start();
  await first.press();
  assert.equal(sent(), 1);
  await second.press();
  assert.equal(sent(), 1, "the first change made the second out of date");
});

test("someone trusted to change it directly is not asked, and it goes through", async () => {
  const { delivery } = await client("olive").sessions.create({ message: CHANGE });
  assert.equal((await delivery.result()).status, "completed");
  assert.equal(sent(), 1);
});
