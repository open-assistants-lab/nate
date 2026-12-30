import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TOKEN } from "./harbour-api.ts";

export const PEOPLE = `people:
  maria:
    name: Maria
    telegram: "1001"
    grants:
      - { action: shop.list_counts, scopes: [north], fields: [siteId, item, count, submittedAt] }
      - { action: shop.set_price, scopes: [north] }
  sam:
    name: Sam
    telegram: "1002"
    grants:
      - { action: shop.list_counts, scopes: [harbour], fields: [siteId, item, count] }
  olive:
    name: Olive
    telegram: "1003"
    grants:
      - { action: shop.list_counts, scopes: "*" }
      - { action: shop.set_price, scopes: "*", mode: direct }
`;

/** A complete project for the fake shop, using the mock model. */
export async function harbourProject(baseUrl: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "nate-harbour-"));
  const put = async (path: string, text: string) => { await mkdir(join(root, path, ".."), { recursive: true }); await writeFile(join(root, path), text); };
  await put("nate.yaml", "nate: 1\nid: harbour-bakery-a1b2c3\nbusiness: Harbour Bakery\ntimezone: Australia/Sydney\nmodel: { provider: mock, name: mock }\n");
  await put(".env", `SHOP_TOKEN=${TOKEN}\n`);
  await put("people.yaml", PEOPLE);
  await put("systems/shop.openapi.json", await readFile(new URL("../../examples/harbour/shop.openapi.json", import.meta.url), "utf8"));
  await put("systems/shop.yaml", `description: Shop system
spec: shop.openapi.json
baseUrl: ${baseUrl}
auth: { type: bearer, env: SHOP_TOKEN }
actions:
  list_counts:
    operation: listCounts
    effect: read
    scopeParam: siteId
    response: { items: items, scopeField: siteId, fields: [siteId, siteName, item, count, submittedAt] }
  set_price:
    operation: setPrice
    effect: write
    inputs: [siteId, itemId, price]
    scopeParam: siteId
    response: { scopeField: siteId, fields: [siteId, itemId, price] }
`);
  await put("assistants/stock_checker/assistant.yaml", `name: Stock checker
purpose: Tell shop managers what was counted.
actions: [shop.list_counts, shop.set_price]
channels: { web: true, telegram: { botUsername: harbour_stock_bot } }
`);
  await put("assistants/stock_checker/instructions.md", "Report counts by item.\n");
  await put("assistants/stock_checker/tests.yaml", "tests: []\n");
  return root;
}
