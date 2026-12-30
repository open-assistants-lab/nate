import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { harbourProject } from "../../support/project.ts";

export const RELEASE_PEOPLE = `people:
  maria:
    name: Maria
    telegram: "1001"
    grants:
      - { action: shop.list_counts, scopes: [north], fields: [siteId, item, count] }
  sam:
    name: Sam
    grants:
      - { action: shop.list_counts, scopes: [harbour] }
  alex:
    name: Alex
    grants:
      - { action: shop.set_price, scopes: [north], mode: direct }
`;

/** A synthetic Harbour Bakery project with people maria, sam and alex. Caller removes it. */
export async function releaseProject(): Promise<string> {
  const root = await harbourProject("https://shop.example.test/api");
  await writeFile(join(root, "people.yaml"), RELEASE_PEOPLE);
  return root;
}

/** A second system and a second assistant, both with Telegram, so per-assistant variables are needed. */
export async function addAirportAssistant(root: string): Promise<void> {
  const put = async (path: string, text: string) => {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), text);
  };
  await put("systems/airport.openapi.json", await readFile(new URL("../../../examples/harbour/shop.openapi.json", import.meta.url), "utf8"));
  await put("systems/airport.yaml", `spec: airport.openapi.json
baseUrl: https://airport.example.test/api
auth: { type: bearer, env: AIRPORT_TOKEN }
actions:
  list_counts:
    operation: listCounts
    effect: read
    scopeParam: siteId
    response: { items: items, scopeField: siteId, fields: [siteId, item, count] }
`);
  await put("assistants/airport_checker/assistant.yaml", `name: Airport checker
purpose: Tell airport staff what was counted.
actions: [airport.list_counts]
channels: { web: true, telegram: { botUsername: airport_stock_bot } }
`);
  await put("assistants/airport_checker/instructions.md", "Report counts by item.\n");
  await put("assistants/airport_checker/tests.yaml", "tests: []\n");
  await writeFile(join(root, ".env"), "SHOP_TOKEN=harbour-demo-token\nAIRPORT_TOKEN=airport-secret-7f3a9c\nUNUSED_SECRET=unused-secret-42b8e1\n");
}

/** Every file under `dir` as a sorted, slash-separated path relative to `dir`. Empty when the folder is missing. */
export async function filesUnder(dir: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (current: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else found.push(relative(dir, path).split(sep).join("/"));
    }
  };
  await walk(dir);
  return found.sort();
}

/** The text of every file under `dir`, keyed by relative path. */
export async function textUnder(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const file of await filesUnder(dir)) out[file] = await readFile(join(dir, file), "utf8");
  return out;
}

export async function removeProject(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true });
}
