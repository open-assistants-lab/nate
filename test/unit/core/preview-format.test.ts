/** Mistakes in a preview are found before anyone is asked to confirm. */
import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { compileAssistant, loadProject } from "../../../src/core/index.ts";
import { harbourProject } from "../../support/project.ts";

let root: string;
before(async () => { root = await harbourProject("http://127.0.0.1:1"); });
after(() => rm(root, { recursive: true, force: true }));

const GOOD = "{ lookup: get_price, with: { siteId: siteId, itemId: itemId }, title: [itemName], changes: { Price: { now: price, after: price } } }";
async function compile(preview: string, read = "preview: null") {
  await writeFile(join(root, "systems/shop.yaml"), `spec: shop.openapi.json
baseUrl: http://127.0.0.1:1
auth: { type: bearer, env: SHOP_TOKEN }
actions:
  list_counts: { operation: listCounts, effect: read, scopeParam: siteId, response: { items: items, scopeField: siteId } }
  get_price: { operation: getPrice, effect: read, scopeParam: siteId, response: { scopeField: siteId, fields: [itemName, price] }${read === "preview: null" ? "" : `, ${read}`} }
  set_price: { operation: setPrice, effect: write, inputs: [siteId, itemId, price], scopeParam: siteId, preview: ${preview} }
`);
  return compileAssistant(await loadProject(root), "stock_checker");
}

test("the lookup comes along without being offered to the model", async () => {
  const { actions } = await compile(GOOD);
  assert.equal(actions.find((a) => a.id === "shop.get_price")?.hidden, true);
  assert.equal(actions.find((a) => a.id === "shop.set_price")?.preview?.lookup, "shop.get_price");
});

for (const [what, preview, message] of [
  ["a lookup that does not exist", GOOD.replace("get_price", "get_prise"), /get_prise, which is not an action/],
  ["a write used to look", GOOD.replace("get_price", "set_price"), /not a read/],
  ["an input the change does not have", GOOD.replace("after: price", "after: cost"), /"cost", which is not one of/],
  ["a missing lookup input", GOOD.replace(", itemId: itemId", ""), /required input "itemId"/],
  ["a field the lookup does not return", GOOD.replace("now: price", "now: cost"), /field "cost"/],
  ["a list without find", GOOD.replace("get_price, with: { siteId: siteId, itemId: itemId }", "list_counts"), /returns a list/],
  ["find on one record", GOOD.replace("title:", "find: { price: price }, title:"), /returns one record/],
  ["both after and becomes", GOOD.replace("after: price", "after: price, becomes: 1"), /not both/],
  ["a label that could mislead", GOOD.replace("Price:", '"Price: 1 → 2":'), /short label/],
] as const) {
  test(`refused: ${what}`, async () => { await assert.rejects(compile(preview), message); });
}

test("refused: a preview on a read", async () => {
  await assert.rejects(compile(GOOD, `preview: ${GOOD}`), /only for a change/);
});
