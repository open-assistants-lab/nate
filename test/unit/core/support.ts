import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** A fresh temp directory. The caller removes it with `removeTempDir`. */
export function makeTempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "nate-core-"));
}

export function removeTempDir(dir: string): Promise<void> {
  return rm(dir, { recursive: true, force: true });
}

export function readFixture(name: string): Promise<string> {
  return readFile(new URL(`../../fixtures/${name}`, import.meta.url), "utf8");
}

/** Writes files relative to `root`, creating folders as needed. */
export async function writeFiles(root: string, files: Record<string, string>): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    const file = join(root, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text, "utf8");
  }
}

/** A complete, valid project: one system (stock) and one assistant (stock_checker). */
export function validProjectFiles(specText: string): Record<string, string> {
  return {
    "nate.yaml": [
      "nate: 1",
      "business: Harbour Bakery",
      "timezone: Australia/Sydney",
      "model:",
      "  provider: mock",
      "  name: mock-model",
      ""
    ].join("\n"),
    "people.yaml": "people: {}\n",
    "systems/stock.yaml": [
      "description: Stock counts and prices",
      "spec: stock.openapi.json",
      "baseUrl: https://stock.example.com",
      "auth: { type: bearer, env: STOCK_API_TOKEN }",
      "actions:",
      "  list_counts:",
      "    operation: listCounts",
      "    effect: read",
      "    inputs: [siteId, day]",
      "    scopeParam: siteId",
      "    response: { items: items, scopeField: siteId, fields: [siteId, count, submittedAt] }",
      "  set_price:",
      "    operation: setPrice",
      "    effect: write",
      ""
    ].join("\n"),
    "systems/stock.openapi.json": specText,
    "assistants/stock_checker/assistant.yaml": [
      "name: Stock checker",
      "purpose: Tell shop managers what was counted and what is missing.",
      "actions: [stock.list_counts]",
      "channels:",
      "  web: true",
      ""
    ].join("\n"),
    "assistants/stock_checker/instructions.md": "# Stock checker\n\nAnswer only from tool results.\n",
    "assistants/stock_checker/tests.yaml": "tests: []\n"
  };
}

export const NATE_YAML_TEXT = [
  "nate: 1",
  "business: Harbour Bakery",
  "timezone: Australia/Sydney",
  "model:",
  "  provider: mock",
  "  name: mock-model",
  ""
].join("\n");
