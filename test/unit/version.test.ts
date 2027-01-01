import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { cp, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { run } from "../../src/cli/main.ts";
import { compileAssistant, loadProject } from "../../src/core/index.ts";
import { APP_DEPENDENCIES } from "../../src/eve/app-dependencies.ts";
import { createRelease } from "../../src/release/releases.ts";
import { buildPackage, readBuild } from "../../src/release/package.ts";
import { VERSION } from "../../src/version.ts";

const at = (path: string) => new URL(`../../${path}`, import.meta.url);
const json = async (path: string) => JSON.parse(await readFile(at(path), "utf8"));
async function output(...argv: string[]) {
  let out = "";
  const sink = (write: (s: string) => void) => ({ write: (s: string) => { write(s); return true; } });
  const code = await run(argv, { stdout: sink((s) => { out += s; }), stderr: sink(() => undefined), stdin: [] as never, cwd: process.cwd(), env: {} } as never);
  return { code, out };
}

test("one version, everywhere it is written", async () => {
  const lock = await json("package-lock.json");
  assert.match(VERSION, /^\d+\.\d+\.\d+/);
  assert.deepEqual([(await json("package.json")).version, lock.version, lock.packages[""].version], [VERSION, VERSION, VERSION]);
  assert.match(await readFile(at("CHANGELOG.md"), "utf8"), new RegExp(`^## ${VERSION.replaceAll(".", "\\.")}\\b`, "m"));
  assert.deepEqual(await output("--version"), { code: 0, out: `${VERSION}\n` });
  assert.deepEqual(JSON.parse((await output("--version", "--json")).out), { ok: true, version: VERSION, projectFormat: 1 });
});

test("the toolkit is never published by accident", async () => assert.equal((await json("package.json")).private, true));

test("the shipped lock holds exactly the versions every app asks for, for the image's platforms", async () => {
  const lock = await json("src/eve/app-lock.json");
  assert.deepEqual(lock.packages[""].dependencies, { ...APP_DEPENDENCIES });
  for (const [name, version] of Object.entries(APP_DEPENDENCIES)) assert.equal(lock.packages[`node_modules/${name}`].version, version);
  for (const arch of ["x64", "arm64"]) assert.ok(lock.packages[`node_modules/@rolldown/binding-linux-${arch}-musl`], arch);
  for (const [path, entry] of Object.entries(lock.packages) as [string, { integrity?: string }][]) if (path !== "") assert.ok(entry.integrity, path);
});

/** A project as 0.1.0 writes it. Keep this folder unchanged: later versions must still read it. */
async function oldProject() {
  const root = await mkdtemp(join(tmpdir(), "nate-format-1-"));
  await cp(at("test/fixtures/project-format-1"), root, { recursive: true });
  return root;
}

test("a project made with format 1 loads and packages, and says what it was made with", async (t) => {
  const root = await oldProject();
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(compileAssistant(await loadProject(root), "stock_checker").actions.length, 2);
  const release = await createRelease(root);
  const { dir, warnings } = await buildPackage(root);
  assert.deepEqual(warnings, []);
  assert.deepEqual(await readBuild(dir), { nate: VERSION, eve: APP_DEPENDENCIES.eve, release: 1, digest: release.digest, assistants: release.assistants });
  const app = JSON.parse(await readFile(join(dir, "apps/stock_checker/package.json"), "utf8"));
  assert.equal(app.nate, VERSION);
  assert.match(await readFile(join(dir, "apps/stock_checker/Dockerfile"), "utf8"), /RUN npm ci\n/);
  for (const damaged of ["", "{", "null", "[]", "7"]) {
    await writeFile(join(dir, "build.json"), damaged);
    assert.match((await buildPackage(root)).warnings[0]!, /before 0\.1\.0|unreadable/, damaged);
  }
  await writeFile(join(dir, "build.json"), JSON.stringify({ nate: "0.0.9" }));
  assert.match((await buildPackage(root)).warnings[0]!, /0\.0\.9.*CHANGELOG/);
});

test("a project in a later format is refused, and left as it was", async (t) => {
  const root = await oldProject();
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "nate.yaml");
  const text = (await readFile(file, "utf8")).replace("nate: 1", "nate: 2");
  await writeFile(file, text);
  await assert.rejects(loadProject(root), /reads project format 1/);
  assert.equal(await readFile(file, "utf8"), text);
});
