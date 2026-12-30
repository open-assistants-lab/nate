import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { verifyWebToken } from "../../../src/runtime/web-token.ts";
import { cli, newProject, scratch, tempProject, writeText } from "./support.ts";

const SPEC = new URL("../../../examples/harbour/shop.openapi.json", import.meta.url).pathname;
const SECRET = "unit-test-secret-of-at-least-32-characters";

/** A project with the shop system connected (reads and the price change), and the stock checker assistant. */
async function shopProject(t: { after(fn: () => unknown): void }): Promise<string> {
  const root = await newProject(t);
  await connectShop(root);
  const added = await cli(["add", "stock_checker", "--name", "Stock checker", "--purpose", "Tell shop managers what was counted.", "--action", "shop.list_counts", "--action", "shop.set_price", "--project", root, "--json"]);
  assert.equal(added.code, 0, added.stdout + added.stderr);
  return root;
}

async function connectShop(root: string): Promise<void> {
  const connected = await cli(["connect", "shop", "--spec", SPEC, "--auth", "bearer:SHOP_TOKEN", "--scope", "siteId", "--write", "setPrice", "--only", "listCounts", "--project", root, "--json"]);
  assert.equal(connected.code, 0, connected.stdout + connected.stderr);
}

describe("new", () => {
  it("creates the project and prints one JSON object with the files and a next command", async (t) => {
    const dir = join(await scratch(t), "fresh");
    const result = await cli(["new", dir, "--business", "Harbour Bakery", "--timezone", "Australia/Sydney", "--json"]);
    assert.equal(result.code, 0, result.stderr);
    const json = result.json();
    assert.equal(json.ok, true);
    assert.deepEqual(json.files, ["nate.yaml", "people.yaml", ".gitignore", ".env.example", "README.md"]);
    assert.match(String(json.next), /^cd .* && nate connect/);
  });

  it("uses the model given by --model, and needs --model-url for openai-compatible", async (t) => {
    const dir = join(await scratch(t), "mocked");
    assert.equal((await cli(["new", dir, "--business", "Harbour Bakery", "--timezone", "Australia/Sydney", "--model", "mock:mock", "--json"])).code, 0);
    assert.match(await readFile(join(dir, "nate.yaml"), "utf8"), /provider: mock/);

    const missingUrl = await cli(["new", join(await scratch(t), "compat"), "--business", "H", "--timezone", "Australia/Sydney", "--model", "openai-compatible:qwen", "--json"]);
    assert.equal(missingUrl.code, 2);
    assert.match(String((missingUrl.json().error as { hint: string }).hint), /baseUrl/);
  });

  it("refuses an unknown model provider with a usage error", async (t) => {
    const dir = join(await scratch(t), "bad");
    const result = await cli(["new", dir, "--business", "H", "--timezone", "Australia/Sydney", "--model", "gpt:4", "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /unknown provider "gpt"/);
  });

  it("refuses a folder that is not empty, and says what to do", async (t) => {
    const root = await newProject(t);
    const result = await cli(["new", root, "--business", "Harbour Bakery", "--timezone", "Australia/Sydney", "--json"]);
    assert.equal(result.code, 2);
    const error = result.json().error as { message: string; hint: string };
    assert.match(error.message, /is not empty/);
    assert.ok(error.hint);
  });

  it("needs a business and a time zone", async (t) => {
    const dir = join(await scratch(t), "nothing");
    const result = await cli(["new", dir, "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /--business is required/);
  });
});

describe("connect", () => {
  it("connects reads by default, writes only when named, and prints the added actions", async (t) => {
    const root = await newProject(t);
    const result = await cli(["connect", "shop", "--spec", SPEC, "--base-url", "https://shop.example.com", "--auth", "bearer:SHOP_TOKEN", "--scope", "siteId", "--write", "setPrice", "--only", "listCounts", "--project", root, "--json"]);
    assert.equal(result.code, 0, result.stderr);
    const json = result.json();
    assert.equal(json.file, "systems/shop.yaml");
    assert.deepEqual(json.added, [{ action: "list_counts", effect: "read" }, { action: "set_price", effect: "write" }]);
    assert.match(String(json.next), /nate add <assistant> .* --action shop\.list_counts/);
    assert.match(await readFile(join(root, "systems", "shop.yaml"), "utf8"), /env: SHOP_TOKEN/);
  });

  it("rejects an --auth that is not none, bearer:ENV or header:Name:ENV", async (t) => {
    const root = await newProject(t);
    const result = await cli(["connect", "shop", "--spec", SPEC, "--auth", "basic:me", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /--auth must be none, bearer:ENV or header:Name:ENV/);
  });

  it("says which spec file is missing", async (t) => {
    const root = await newProject(t);
    const result = await cli(["connect", "shop", "--spec", join(root, "missing.json"), "--auth", "none", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /missing\.json does not exist/);
  });
});

describe("add", () => {
  it("writes the assistant's files and names the next step", async (t) => {
    const root = await newProject(t);
    await connectShop(root);
    const result = await cli(["add", "stock_checker", "--name", "Stock checker", "--purpose", "Tell shop managers what was counted.", "--action", "shop.list_counts", "--project", root, "--json"]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.json().files, [
      "assistants/stock_checker/assistant.yaml",
      "assistants/stock_checker/instructions.md",
      "assistants/stock_checker/tests.yaml",
    ]);
    assert.match(String(result.json().next), /^nate person /);
  });

  it("refuses an action the connected systems do not define", async (t) => {
    const root = await newProject(t);
    await connectShop(root);
    const result = await cli(["add", "stock_checker", "--name", "S", "--purpose", "P", "--action", "shop.nothing", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /shop\.nothing/);
  });

  it("needs at least one --action", async (t) => {
    const root = await newProject(t);
    const result = await cli(["add", "stock_checker", "--name", "S", "--purpose", "P", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /--action is required/);
  });
});

describe("person", () => {
  it("adds a person and prints the person as JSON", async (t) => {
    const root = await newProject(t);
    const result = await cli(["person", "maria", "--name", "Maria", "--telegram", "1001", "--project", root, "--json"]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.json().person, { id: "maria", name: "Maria", telegram: "1001", grants: [] });
    assert.match(String(result.json().next), /^nate allow maria /);
  });

  it("refuses an id already in people.yaml", async (t) => {
    const root = await newProject(t);
    assert.equal((await cli(["person", "maria", "--name", "Maria", "--project", root, "--json"])).code, 0);
    const again = await cli(["person", "maria", "--name", "Maria", "--project", root, "--json"]);
    assert.equal(again.code, 2);
    assert.match(String((again.json().error as { message: string }).message), /already in people\.yaml/);
  });
});

describe("allow", () => {
  it("grants scopes and fields, and returns the grants before and after", async (t) => {
    const root = await shopProject(t);
    await cli(["person", "maria", "--name", "Maria", "--project", root, "--json"]);
    const result = await cli(["allow", "maria", "shop.list_counts", "--scope", "north", "--field", "siteId", "--field", "count", "--project", root, "--json"]);
    assert.equal(result.code, 0, result.stderr);
    const json = result.json();
    assert.equal(json.changed, true);
    assert.deepEqual(json.before, []);
    assert.deepEqual(json.after, [{ action: "shop.list_counts", scopes: ["north"], fields: ["siteId", "count"] }]);
    assert.equal(json.next, "nate check");
  });

  it("says nothing changed when the same grant is given again", async (t) => {
    const root = await shopProject(t);
    await cli(["person", "maria", "--name", "Maria", "--project", root, "--json"]);
    await cli(["allow", "maria", "shop.list_counts", "--scope", "north", "--project", root, "--json"]);
    const again = await cli(["allow", "maria", "shop.list_counts", "--scope", "north", "--project", root, "--json"]);
    assert.equal(again.json().changed, false);
  });

  it("takes --scope '*' on its own, and refuses it mixed with other scopes", async (t) => {
    const root = await shopProject(t);
    await cli(["person", "maria", "--name", "Maria", "--project", root, "--json"]);
    const all = await cli(["allow", "maria", "shop.set_price", "--scope", "*", "--direct", "--project", root, "--json"]);
    assert.equal(all.code, 0, all.stderr);
    assert.deepEqual(all.json().after, [{ action: "shop.set_price", scopes: "*", mode: "direct" }]);
    const mixed = await cli(["allow", "maria", "shop.set_price", "--scope", "*", "--scope", "north", "--project", root, "--json"]);
    assert.equal(mixed.code, 2);
  });

  it("needs at least one --scope", async (t) => {
    const root = await shopProject(t);
    const result = await cli(["allow", "maria", "shop.list_counts", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /--scope/);
  });

  it("refuses --direct on a read, with the reason", async (t) => {
    const root = await shopProject(t);
    await cli(["person", "maria", "--name", "Maria", "--project", root, "--json"]);
    const result = await cli(["allow", "maria", "shop.list_counts", "--scope", "north", "--direct", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /mode applies only to writes/);
  });
});

describe("revoke", () => {
  it("removes one action's grant and prints what remains", async (t) => {
    const root = await shopProject(t);
    await cli(["person", "maria", "--name", "Maria", "--project", root, "--json"]);
    await cli(["allow", "maria", "shop.list_counts", "--scope", "north", "--project", root, "--json"]);
    await cli(["allow", "maria", "shop.set_price", "--scope", "north", "--project", root, "--json"]);
    const result = await cli(["revoke", "maria", "shop.set_price", "--project", root, "--json"]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.json().changed, true);
    assert.deepEqual(result.json().after, [{ action: "shop.list_counts", scopes: ["north"] }]);
  });

  it("works when the connected system is broken, so access can always be taken away", async (t) => {
    const root = await shopProject(t);
    await cli(["person", "maria", "--name", "Maria", "--project", root, "--json"]);
    await cli(["allow", "maria", "shop.list_counts", "--scope", "north", "--project", root, "--json"]);
    await writeText(join(root, "systems", "shop.yaml"), "actions: [broken\n");
    const result = await cli(["revoke", "maria", "--project", root, "--json"]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.json().after, []);
  });
});

describe("access", () => {
  it("prints one row per grant as JSON", async (t) => {
    const root = await shopProject(t);
    await cli(["person", "maria", "--name", "Maria", "--project", root, "--json"]);
    await cli(["allow", "maria", "shop.set_price", "--scope", "north", "--project", root, "--json"]);
    const result = await cli(["access", "--project", root, "--json"]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.json().rows, [
      { person: "maria", action: "shop.set_price", effect: "write", scopes: ["north"], fields: null, mode: "confirm", assistants: ["stock_checker"] },
    ]);
  });
});

describe("check", () => {
  it("exits 0 and prints ok when there are no errors, with warnings shown", async (t) => {
    const root = await shopProject(t);
    const result = await cli(["check", "--project", root, "--json"]);
    assert.equal(result.code, 0, result.stdout);
    const json = result.json();
    assert.equal(json.ok, true);
    assert.equal(json.errors, 0);
    assert.ok(Number(json.warnings) > 0);
  });

  it("exits 1 with one error object when the project has errors, and lists every finding", async (t) => {
    const root = await shopProject(t);
    await cli(["person", "maria", "--name", "Maria", "--project", root, "--json"]);
    await writeText(join(root, "people.yaml"), "people:\n  maria:\n    name: Maria\n    grants:\n      - { action: shop.nothing, scopes: [north] }\n");
    const result = await cli(["check", "--project", root, "--json"]);
    assert.equal(result.code, 1);
    const json = result.json();
    assert.equal(json.ok, false);
    assert.match(String((json.error as { message: string }).message), /1 error/);
    assert.ok((json.findings as { level: string }[]).some((finding) => finding.level === "error"));
  });

  it("prints the findings as text, each with its location and hint", async (t) => {
    const root = await shopProject(t);
    await cli(["person", "maria", "--name", "Maria", "--project", root, "--json"]);
    const result = await cli(["check", "--project", root]);
    assert.match(result.stdout, /WARNING .*maria has no grants/);
    assert.match(result.stdout, /Hint: /);
  });
});

describe("receipts and resolve", () => {
  it("prints an empty list when nothing has been recorded", async (t) => {
    const root = await shopProject(t);
    const result = await cli(["receipts", "--project", root, "--json"]);
    assert.equal(result.code, 0);
    assert.deepEqual(result.json().receipts, []);
  });

  it("refuses to resolve a receipt that is not an open unknown change", async (t) => {
    const root = await shopProject(t);
    await cli(["person", "maria", "--name", "Maria", "--project", root, "--json"]);
    const result = await cli(["resolve", "abc123", "happened", "--by", "maria", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /abc123/);
  });

  it("only accepts happened or did-not-happen as the outcome", async (t) => {
    const root = await shopProject(t);
    const result = await cli(["resolve", "abc123", "maybe", "--by", "maria", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /happened or did-not-happen/);
  });
});

describe("token", () => {
  it("prints a token that verifies for the person, using NATE_WEB_SECRET from .env", async (t) => {
    const root = await shopProject(t);
    await cli(["person", "maria", "--name", "Maria", "--project", root, "--json"]);
    await writeFile(join(root, ".env"), `NATE_WEB_SECRET=${SECRET}\n`);
    const result = await cli(["token", "stock_checker", "--as", "maria", "--project", root, "--json"]);
    assert.equal(result.code, 0, result.stderr);
    const json = result.json();
    assert.equal(verifyWebToken(String(json.token), { assistant: "stock_checker", secret: SECRET }), "maria");
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(SECRET));
  });

  it("says what to add when NATE_WEB_SECRET is missing, without showing any value", async (t) => {
    const root = await shopProject(t);
    await cli(["person", "maria", "--name", "Maria", "--project", root, "--json"]);
    await writeFile(join(root, ".env"), "NATE_WEB_SECRET=tiny-secret-value\n");
    const result = await cli(["token", "stock_checker", "--as", "maria", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    const error = result.json().error as { message: string; hint: string };
    assert.match(error.message, /NATE_WEB_SECRET/);
    assert.match(error.hint, /32/);
    assert.doesNotMatch(result.stdout + result.stderr, /tiny-secret-value/);
  });

  it("refuses a person who is not in people.yaml", async (t) => {
    const root = await shopProject(t);
    await writeFile(join(root, ".env"), `NATE_WEB_SECRET=${SECRET}\n`);
    const result = await cli(["token", "stock_checker", "--as", "nobody", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /no person named nobody/);
  });
});

describe("ask, dev and test before any app starts", () => {
  it("ask needs --as, and refuses an unknown person before building anything", async (t) => {
    const root = await shopProject(t);
    const missing = await cli(["ask", "stock_checker", "hello", "--project", root, "--json"]);
    assert.equal(missing.code, 2);
    assert.match(String((missing.json().error as { message: string }).message), /--as is required/);

    const stranger = await cli(["ask", "stock_checker", "--as", "nobody", "hello", "--project", root, "--json"]);
    assert.equal(stranger.code, 2);
    await assert.rejects(readFile(join(root, ".nate", "build", "stock_checker", "agent", "lib", "config.ts")));
  });

  it("dev needs --as", async (t) => {
    const root = await shopProject(t);
    const result = await cli(["dev", "stock_checker", "--project", root]);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /--as is required/);
  });

  it("test exits 1 with a hint when there are no test cases at all", async (t) => {
    const root = await shopProject(t);
    const result = await cli(["test", "--project", root, "--json"]);
    assert.equal(result.code, 1);
    const error = result.json().error as { message: string; hint: string };
    assert.match(error.message, /no tests/);
    assert.match(error.hint, /tests\.yaml/);
  });

  it("test names an assistant that does not exist", async (t) => {
    const root = await shopProject(t);
    const result = await cli(["test", "nobody_here", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /no assistant named nobody_here/);
  });
});

describe("project search", () => {
  it("finds the project from a folder inside it, and says so when there is none", async (t) => {
    const root = await newProject(t);
    await mkdir(join(root, "deep", "er"), { recursive: true });
    const found = await cli(["access", "--json"], { cwd: join(root, "deep", "er") });
    assert.equal(found.code, 0, found.stderr);

    const outside = await tempProject(t);
    const none = await cli(["access", "--json"], { cwd: outside });
    assert.equal(none.code, 2);
    assert.match(String((none.json().error as { message: string }).message), /No nate\.yaml found/);
  });
});
