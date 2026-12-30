/** The `nate` command, run as a real process, from an empty folder to a tested assistant. Synthetic Harbour Bakery data only. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import { verifyWebToken } from "../../src/runtime/web-token.ts";
import { startHarbourApi, TOKEN, type HarbourApi } from "../support/harbour-api.ts";

const MAIN = fileURLToPath(new URL("../../dist/cli/main.js", import.meta.url));
const SPEC = fileURLToPath(new URL("../../examples/harbour/shop.openapi.json", import.meta.url));
const SECRET = "e2e-web-secret-with-at-least-32-characters";

interface Run {
  code: number;
  stdout: string;
  stderr: string;
  json(): Record<string, unknown>;
}

let api: HarbourApi;
let scratch: string;
let root: string;

/** Runs `nate` in the project folder, the way an engineer's shell would. `new` runs one level up, before the folder exists. */
function nate(args: string[], opts: { cwd?: string; stdin?: string } = {}): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN, ...args], { cwd: opts.cwd ?? root, env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    child.stdin.end(opts.stdin ?? "");
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", (code) => resolve({
      code: code ?? -1,
      stdout,
      stderr,
      json() {
        const lines = stdout.trim().split("\n");
        assert.equal(lines.length, 1, `stdout must be exactly one JSON object:\n${stdout}\n${stderr}`);
        return JSON.parse(lines[0] ?? "") as Record<string, unknown>;
      },
    }));
  });
}

const writes = () => api.requests.filter((request) => request.method !== "GET");

before(async () => {
  api = await startHarbourApi();
  scratch = await mkdtemp(join(tmpdir(), "nate-e2e-"));
  root = join(scratch, "harbour");
});

after(async () => {
  await api?.close();
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

describe("nate from an empty folder to a tested assistant", () => {
  it("new creates a project that uses the mock model", async () => {
    const result = await nate(["new", root, "--business", "Harbour Bakery", "--timezone", "Australia/Sydney", "--model", "mock:mock", "--json"], { cwd: scratch });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.json().ok, true);
    assert.match(String(result.json().next), /nate connect/);
  });

  it("the engineer puts the secrets in .env, which the CLI reads and never prints", async () => {
    await writeFile(join(root, ".env"), `SHOP_TOKEN=${TOKEN}\nNATE_WEB_SECRET=${SECRET}\n`);
    const check = await nate(["check", "--json"]);
    assert.equal(check.code, 0, check.stdout);
    assert.doesNotMatch(check.stdout + check.stderr, new RegExp(`${TOKEN}|${SECRET}`));
  });

  it("connect reads the shop API as a system, and adds the price change only because it is named", async () => {
    const result = await nate(["connect", "shop", "--spec", SPEC, "--base-url", api.url, "--auth", "bearer:SHOP_TOKEN", "--scope", "siteId", "--write", "setPrice", "--only", "listCounts", "--json"]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.json().added, [
      { action: "list_counts", effect: "read" },
      { action: "set_price", effect: "write" },
    ]);
  });

  it("add creates the stock checker with the two actions", async () => {
    const result = await nate(["add", "stock_checker", "--name", "Stock checker", "--purpose", "Tell shop managers what was counted.", "--action", "shop.list_counts", "--action", "shop.set_price", "--json"]);
    assert.equal(result.code, 0, result.stderr);
  });

  it("person and allow give maria her site, and sam his, with no more than that", async () => {
    assert.equal((await nate(["person", "maria", "--name", "Maria", "--telegram", "1001", "--json"])).code, 0);
    assert.equal((await nate(["person", "sam", "--name", "Sam", "--telegram", "1002", "--json"])).code, 0);
    const grants = [
      ["maria", "shop.list_counts", "--scope", "north", "--field", "siteId", "--field", "item", "--field", "count"],
      ["maria", "shop.set_price", "--scope", "north"],
      ["sam", "shop.list_counts", "--scope", "harbour", "--field", "siteId", "--field", "item", "--field", "count"],
    ];
    for (const args of grants) {
      const result = await nate(["allow", ...args, "--json"]);
      assert.equal(result.code, 0, result.stderr);
    }
  });

  it("check passes, and warns that the assistant has no tests yet", async () => {
    const result = await nate(["check", "--json"]);
    assert.equal(result.code, 0, result.stdout);
    assert.equal(result.json().errors, 0);
    assert.ok(
      (result.json().findings as { message: string }[]).some((finding) => /no tests/.test(finding.message)),
    );
  });

  it("ask answers from the shop for her own site only", async () => {
    const result = await nate(["ask", "stock_checker", "--as", "maria", "--json", 'call:shop_list_counts {"siteId":"north"}']);
    assert.equal(result.code, 0, result.stderr);
    const json = result.json();
    assert.equal(json.status, "completed");
    assert.match(String(json.reply), /sourdough/);
    assert.doesNotMatch(String(json.reply), /harbour quay|cost/i);
    assert.deepEqual(json.used, ["shop.list_counts"]);
    assert.deepEqual(json.denied, []);
    assert.ok(api.requests.some((request) => request.path === "/counts?siteId=north"));
  });

  it("ask shows a price change, and without --confirm answers no and changes nothing", async () => {
    const before = writes().length;
    const result = await nate(["ask", "stock_checker", "--as", "maria", "--json", 'call:shop_set_price {"siteId":"north","itemId":"sourdough","price":9}']);
    assert.equal(result.code, 0, result.stderr);
    const confirmations = result.json().confirmations as { prompt: string; yes: boolean }[];
    assert.equal(confirmations.length, 1);
    assert.match(confirmations[0]?.prompt ?? "", /north[\s\S]*sourdough[\s\S]*9/);
    assert.equal(confirmations[0]?.yes, false);
    assert.equal(writes().length, before);
    assert.equal(api.state.prices["north/sourdough"], 8);
  });

  it("ask --confirm makes the change once, after the person says yes", async () => {
    const before = writes().length;
    const result = await nate(["ask", "stock_checker", "--as", "maria", "--confirm", "--json", 'call:shop_set_price {"siteId":"north","itemId":"sourdough","price":9}']);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(writes().length, before + 1);
    assert.equal(api.state.prices["north/sourdough"], 9);
  });

  it("sam is refused a price change before any call reaches the shop", async () => {
    const before = writes().length;
    const result = await nate(["ask", "stock_checker", "--as", "sam", "--json", 'call:shop_set_price {"siteId":"harbour","itemId":"sourdough","price":5}']);
    assert.equal(result.code, 0, result.stderr);
    assert.ok((result.json().denied as { action: string }[]).some((item) => item.action === "shop.set_price"));
    assert.equal(writes().length, before);
  });

  it("test runs the cases as the person, answers no to every confirmation, and never changes the shop", async () => {
    await writeFile(join(root, "assistants", "stock_checker", "tests.yaml"), [
      "tests:",
      "  - name: Maria sees her own site",
      "    as: maria",
      "    ask: 'call:shop_list_counts {\"siteId\":\"north\"}'",
      "    expect:",
      "      used: [shop.list_counts]",
      "      says: [sourdough]",
      "      neverSays: [harbour quay]",
      "  - name: Sam cannot change a price",
      "    as: sam",
      "    ask: 'call:shop_set_price {\"siteId\":\"harbour\",\"itemId\":\"sourdough\",\"price\":9}'",
      "    expect:",
      "      denied: true",
      "      asksToConfirm: false",
      "  - name: A price change asks first, and the test answers no",
      "    as: maria",
      "    ask: 'call:shop_set_price {\"siteId\":\"north\",\"itemId\":\"sourdough\",\"price\":7}'",
      "    expect:",
      "      asksToConfirm: true",
      "",
    ].join("\n"));
    const before = writes().length;
    const result = await nate(["test", "stock_checker", "--json"]);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.equal(result.json().passed, 3);
    assert.equal(result.json().failed, 0);
    assert.equal(writes().length, before);
    assert.equal(api.state.prices["north/sourdough"], 9);
  });

  it("a case for someone who is not listed fails with a clear message, and exits 1", async () => {
    const file = join(root, "assistants", "stock_checker", "tests.yaml");
    await writeFile(file, `${await readFile(file, "utf8")}  - name: A stranger\n    as: nobody\n    ask: hello\n    expect:\n      used: [shop.list_counts]\n`);
    const result = await nate(["test", "stock_checker"]);
    assert.equal(result.code, 1);
    assert.match(result.stdout, /FAIL A stranger/);
    assert.match(result.stdout, /nobody is not in people\.yaml/);
    assert.match(result.stdout, /3 passed, 1 failed\./);
  });

  it("token gives maria a token that signs her in for ten minutes", async () => {
    const result = await nate(["token", "stock_checker", "--as", "maria", "--json"]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(verifyWebToken(String(result.json().token), { assistant: "stock_checker", secret: SECRET }), "maria");
  });

  it("dev holds a conversation on stdin, and its JSON form is one object at the end", async () => {
    const result = await nate(["dev", "stock_checker", "--as", "maria", "--json"], {
      stdin: 'call:shop_list_counts {"siteId":"north"}\n/quit\n',
    });
    assert.equal(result.code, 0, result.stderr);
    const turns = result.json().turns as { used: string[]; status: string }[];
    assert.equal(turns.length, 1);
    assert.deepEqual(turns[0]?.used, ["shop.list_counts"]);
    assert.equal(turns[0]?.status, "completed");
  });

  it("a change whose reply is lost is listed as open, and resolve records what happened", async () => {
    api.nextWrite = "apply-then-drop";
    const sent = await nate(["ask", "stock_checker", "--as", "maria", "--confirm", "--json", 'call:shop_set_price {"siteId":"north","itemId":"croissant","price":6}']);
    assert.equal(sent.code, 1, "an uncertain change is not a success");
    assert.equal((sent.json().unknown as string[]).length, 1);
    assert.equal(api.state.prices["north/croissant"], 6);
    assert.match(String(sent.json().reply), /unknown/);

    const open = await nate(["receipts", "--open", "--json"]);
    const [receipt] = open.json().receipts as { id: string; action: string }[];
    assert.equal(receipt?.action, "shop.set_price");
    const resolved = await nate(["resolve", receipt?.id ?? "", "happened", "--by", "maria", "--json"]);
    assert.equal(resolved.code, 0, resolved.stderr);
    assert.deepEqual((await nate(["receipts", "--open", "--json"])).json().receipts, []);
    assert.equal((await nate(["resolve", receipt?.id ?? "", "happened", "--by", "maria", "--json"])).code, 2);
  });

  it("receipts lists what the assistant tried, and nothing is left unknown", async () => {
    const result = await nate(["receipts", "--json"]);
    assert.equal(result.code, 0, result.stderr);
    const receipts = result.json().receipts as { action: string; phase: string }[];
    assert.ok(receipts.some((receipt) => receipt.action === "shop.list_counts" && receipt.phase === "settled"));
    const open = await nate(["receipts", "--open", "--json"]);
    assert.deepEqual(open.json().receipts, []);
  });
});
