/** Regressions from the first adversarial test of the commands. Each failed before its fix. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { checkProject, compileAssistant, loadProject } from "../../../src/core/index.ts";
import { loadPeople } from "../../../src/runtime/index.ts";
import { createRelease } from "../../../src/release/releases.ts";
import { harbourProject } from "../../support/project.ts";

const MAIN = fileURLToPath(new URL("../../../src/cli/main.ts", import.meta.url));
const nate = (root: string, ...args: string[]) => new Promise<{ code: number; out: string; err: string }>((done) =>
  execFile(process.execPath, [MAIN, ...args, "--project", root], (error, out, err) => done({ code: error ? Number(error.code) : 0, out, err })));
async function project(t: TestContext) {
  const root = await harbourProject("http://127.0.0.1:1");
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
async function second(root: string, actions: string) {
  await mkdir(join(root, "assistants/other"));
  await writeFile(join(root, "assistants/other/assistant.yaml"), `name: Other\npurpose: Also changes prices.\nactions: [${actions}]\n`);
  await writeFile(join(root, "assistants/other/instructions.md"), "x\n");
  await writeFile(join(root, "assistants/other/tests.yaml"), "tests: []\n");
}

test("one change belongs to one assistant, so an uncertain one cannot be repeated by another", async (t) => {
  const root = await project(t);
  await second(root, "shop.list_counts, shop.set_price");
  const loaded = await loadProject(root);
  for (const id of ["stock_checker", "other"]) assert.throws(() => compileAssistant(loaded, id), /shop\.set_price.*(stock_checker|other)/s);
  assert.equal((await checkProject(root, {})).ok, false);
});

test("the same change under another name counts as the same change; a shared read does not", async (t) => {
  const root = await project(t);
  const system = join(root, "systems/shop.yaml");
  await writeFile(system, `${await readFile(system, "utf8")}  also_price: { operation: setPrice, effect: write, inputs: [siteId, itemId, price], scopeParam: siteId }\n`);
  await second(root, "shop.also_price");
  await assert.rejects(async () => compileAssistant(await loadProject(root), "other"), /set_price/);
  await writeFile(join(root, "assistants/other/assistant.yaml"), "name: Other\npurpose: Reads.\nactions: [shop.list_counts]\n");
  assert.equal(compileAssistant(await loadProject(root), "other").actions.length, 1);
});

test("access removed while other commands are writing stays removed", async (t) => {
  const root = await project(t);
  for (let round = 0; round < 4; round++) {
    assert.equal((await nate(root, "allow", "sam", "shop.list_counts", "--scope", "harbour")).code, 0);
    const all = await Promise.all([
      nate(root, "allow", "maria", "shop.list_counts", "--scope", `s${round}`),
      nate(root, "revoke", "sam", "shop.list_counts"),
      nate(root, "person", `new${round}`, "--name", "New"),
    ]);
    assert.deepEqual(all.map((r) => r.code), [0, 0, 0], all.map((r) => r.err).join());
    const people = await loadPeople(join(root, "people.yaml"));
    assert.deepEqual(people.sam!.grants, [], `round ${round}`);
    assert.ok(people[`new${round}`]);
    assert.ok(people.maria!.grants.some((g) => g.scopes.includes(`s${round}`)));
  }
});

test("revoke also removes the access from a deployed copy at once, and gives nothing else to it", async (t) => {
  const root = await project(t);
  const deployed = join(root, ".nate/deploy/access");
  await mkdir(deployed, { recursive: true });
  await writeFile(join(deployed, "people.yaml"), await readFile(join(root, "people.yaml"), "utf8"));
  await writeFile(join(root, ".nate/deploy/compose.yaml"), "services: {}\n");
  await nate(root, "allow", "maria", "shop.list_counts", "--scope", "harbour");
  assert.equal((await nate(root, "revoke", "sam")).code, 0);
  const live = await loadPeople(join(deployed, "people.yaml"));
  assert.deepEqual(live.sam!.grants, []);
  assert.ok(!live.maria!.grants.some((g) => g.scopes.includes("harbour")), "a new grant still waits for sync-access");
});

test("a release refuses links to files outside the project", async (t) => {
  for (const name of ["nate.yaml", "systems", "assistants"]) {
    const root = await project(t);
    await rename(join(root, name), `${root}-outside`);
    await symlink(`${root}-outside`, join(root, name));
    t.after(() => rm(`${root}-outside`, { recursive: true, force: true }));
    await assert.rejects(createRelease(root), /symbolic link/, name);
  }
});

test("connect writes the inputs down, so an engineer can see and remove one", async (t) => {
  const root = await project(t);
  const spec = fileURLToPath(new URL("../../../examples/harbour/shop.openapi.json", import.meta.url));
  await nate(root, "connect", "again", "--spec", spec, "--auth", "none", "--scope", "siteId", "--write", "setPrice");
  assert.match(await readFile(join(root, "systems/again.yaml"), "utf8"), /set_price:[\s\S]*inputs:\s*\n\s*- siteId\s*\n\s*- itemId\s*\n\s*- price\s*\n\s*- cost/);
});

test("two names for one endpoint are caught even when its placeholders are named differently", async (t) => {
  const root = await project(t);
  const spec = join(root, "systems/shop.openapi.json");
  const doc = JSON.parse(await readFile(spec, "utf8"));
  const put = structuredClone(doc.paths["/sites/{siteId}/prices/{itemId}"].put);
  put.operationId = "setPriceAgain";
  put.parameters[0].name = "shopId";
  doc.paths["/sites/{shopId}/prices/{itemId}"] = { put };
  await writeFile(spec, JSON.stringify(doc));
  const system = join(root, "systems/shop.yaml");
  await writeFile(system, `${await readFile(system, "utf8")}  again: { operation: setPriceAgain, effect: write, scopeParam: shopId }\n`);
  const file = join(root, "assistants/stock_checker/assistant.yaml");
  await writeFile(file, (await readFile(file, "utf8")).replace("shop.set_price]", "shop.set_price, shop.again]"));
  await assert.rejects(async () => compileAssistant(await loadProject(root), "stock_checker"), /same change/);
});

test("revoke succeeds when the deployed copy has never heard of the person", async (t) => {
  const root = await project(t);
  await mkdir(join(root, ".nate/deploy/access"), { recursive: true });
  await writeFile(join(root, ".nate/deploy/compose.yaml"), "services: {}\n");
  await writeFile(join(root, ".nate/deploy/access/people.yaml"), "people: {}\n");
  const run = await nate(root, "revoke", "sam");
  assert.equal(run.code, 0, run.err);
});
