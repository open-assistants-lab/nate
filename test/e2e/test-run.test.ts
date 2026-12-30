import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { startHarbourApi } from "../support/harbour-api.ts";
import { harbourProject } from "../support/project.ts";

const MAIN = fileURLToPath(new URL("../../dist/cli/main.js", import.meta.url));
const nate = (root: string, ...args: string[]) => new Promise<{ code: number; out: string }>((done) =>
  execFile(process.execPath, [MAIN, ...args, "--project", root], (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, out: stdout + stderr })));

test("nate test never changes the business system, even for someone who may change it directly", async (t) => {
  const api = await startHarbourApi();
  const root = await harbourProject(api.url);
  t.after(async () => { await api.close(); await rm(root, { recursive: true, force: true }); });
  await writeFile(join(root, "assistants/stock_checker/tests.yaml"), `tests:
  - name: Olive changes a price
    as: olive
    ask: 'call:shop_set_price {"siteId":"north","itemId":"sourdough","price":1}'
    expect: { used: [shop.set_price], denied: false, says: ["test run"] }
`);
  const run = await nate(root, "test");
  assert.equal(run.code, 0, run.out);
  assert.deepEqual(api.requests.filter((r) => r.method !== "GET"), []);
  assert.equal(api.state.prices["north/sourdough"], 8);
  // The same person can still do it for real.
  await nate(root, "ask", "stock_checker", "--as", "olive", 'call:shop_set_price {"siteId":"north","itemId":"sourdough","price":2}');
  assert.equal(api.state.prices["north/sourdough"], 2);
});

test("stopping nate at any moment leaves nothing running, and a second run waits its turn", async (t) => {
  const { spawn, execFileSync } = await import("node:child_process");
  const api = await startHarbourApi();
  const root = await harbourProject(api.url);
  t.after(async () => { await api.close(); await rm(root, { recursive: true, force: true }); });
  const running = () => { try { return execFileSync("pgrep", ["-fl", `${root}/.nate/build`]).toString().trim(); } catch { return ""; } };
  for (const [signal, delay] of [["SIGINT", 500], ["SIGTERM", 1200], ["SIGTERM", 3500]] as const) {
    const child = spawn(process.execPath, [MAIN, "dev", "stock_checker", "--as", "maria", "--project", root], { stdio: ["pipe", "ignore", "ignore"] });
    const gone = new Promise((r) => child.once("exit", r));
    await new Promise((r) => setTimeout(r, delay));
    if (delay === 3500) {
      const second = await nate(root, "ask", "stock_checker", "--as", "maria", "hi");
      assert.equal(second.code, 2);
      assert.match(second.out, /already running/);
    }
    child.kill(signal);
    await gone;
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(running(), "", `${signal} after ${delay} ms`);
  }
  assert.equal((await nate(root, "ask", "stock_checker", "--as", "maria", "hi")).code, 0);
});

test("a local conversation does not make real changes once a deployed copy exists, and tests leave no receipts", async (t) => {
  const { mkdir } = await import("node:fs/promises");
  const api = await startHarbourApi();
  const root = await harbourProject(api.url);
  t.after(async () => { await api.close(); await rm(root, { recursive: true, force: true }); });
  await writeFile(join(root, "assistants/stock_checker/tests.yaml"), "tests:\n  - { name: a, as: maria, ask: 'call:shop_list_counts {\"siteId\":\"harbour\"}', expect: { denied: true } }\n");
  assert.equal((await nate(root, "test")).code, 0);
  assert.deepEqual(JSON.parse((await nate(root, "receipts", "--json")).out).receipts, []);
  await mkdir(join(root, ".nate/deploy"), { recursive: true });
  await writeFile(join(root, ".nate/deploy/compose.yaml"), "services: {}\n");
  const run = await nate(root, "ask", "stock_checker", "--as", "olive", 'call:shop_set_price {"siteId":"north","itemId":"sourdough","price":3}');
  assert.match(run.out, /not sent/i);
  assert.match(run.out, /deployed copy/);
  assert.equal(api.state.prices["north/sourdough"], 8);
});
