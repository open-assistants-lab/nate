import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadProject } from "../../../src/core/index.ts";
import { generateEveApp } from "../../../src/eve/generate.ts";
import { ReceiptLog, type Receipt } from "../../../src/runtime/index.ts";
import { harbourProject } from "../../support/project.ts";

const ADMIN = "agent/admin";

/** Runs the generated admin script the way the container does: node, argv, NATE_DATA_DIR set. */
function admin(app: string, args: string[], dataDir: string) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((done) => {
    execFile(process.execPath, [join(app, ADMIN + ".ts"), ...args], {
      env: { PATH: process.env.PATH, NATE_DATA_DIR: dataDir, NATE_PEOPLE_FILE: join(app, "people.yaml") },
    }, (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, stdout, stderr }));
  });
}

/** An attempted write with no reply: the change whose outcome is unknown. */
const unknownChange: Receipt = {
  id: "0123456789abcdef", at: "2026-12-30T08:00:00.000Z", phase: "attempted", person: "maria", assistant: "stock_checker",
  revision: "rev-1", action: "shop.set_price", effect: "write", session: "s1", call: "c1", scopes: ["north"], inputHash: "hash-1", confirmed: true,
};

describe("the admin script in a packaged app", () => {
  it("is generated only for a packaged app, never for a local build", async (t) => {
    const root = await harbourProject("https://shop.example.test/api");
    t.after(() => rm(root, { recursive: true, force: true }));
    const project = await loadProject(root);
    const packaged = join(root, "packaged");
    const local = join(root, "local");
    await generateEveApp(project, "stock_checker", packaged, { admin: true });
    await generateEveApp(project, "stock_checker", local);
    assert.ok((await readdir(join(packaged, "agent"))).includes("admin.ts"));
    assert.ok((await readdir(join(packaged, "agent/lib/eve"))).includes("admin.ts"));
    await assert.rejects(access(join(local, "agent/admin.ts")));
    await assert.rejects(access(join(local, "agent/lib/eve/admin.ts")));
  });

  it("lists the open unknown changes, and resolves one as happened once it is checked", async (t) => {
    const root = await harbourProject("https://shop.example.test/api");
    t.after(() => rm(root, { recursive: true, force: true }));
    const app = join(root, "packaged");
    const dataDir = join(root, "data");
    await generateEveApp(await loadProject(root), "stock_checker", app, { admin: true, linkModules: true });
    const log = new ReceiptLog(join(dataDir, "receipts.jsonl"));
    await log.append(unknownChange);

    const listed = await admin(app, ["receipts", "--open"], dataDir);
    assert.equal(listed.code, 0, listed.stderr);
    assert.deepEqual(JSON.parse(listed.stdout).receipts.map((r: Receipt) => r.id), [unknownChange.id]);

    const resolved = await admin(app, ["resolve", unknownChange.id, "happened", "maria"], dataDir);
    assert.equal(resolved.code, 0, resolved.stderr);
    assert.deepEqual(JSON.parse(resolved.stdout), { receipt: unknownChange.id, outcome: "happened", by: "maria" });
    assert.deepEqual(JSON.parse((await admin(app, ["receipts", "--open"], dataDir)).stdout).receipts, []);
    const written = (await readFile(join(dataDir, "receipts.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line) as Receipt);
    assert.deepEqual(written.at(-1)?.phase, "resolved");
    assert.deepEqual(written.at(-1)?.outcome, "happened");
  });

  it("refuses to resolve a receipt that is not an open unknown change, with the reason on stderr", async (t) => {
    const root = await harbourProject("https://shop.example.test/api");
    t.after(() => rm(root, { recursive: true, force: true }));
    const app = join(root, "packaged");
    const dataDir = join(root, "data");
    await generateEveApp(await loadProject(root), "stock_checker", app, { admin: true, linkModules: true });
    const missing = await admin(app, ["resolve", "fedcba9876543210", "did_not_happen", "sam"], dataDir);
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /fedcba9876543210 is not an open unknown change/);
    assert.equal(missing.stdout, "");
  });

  it("refuses an unknown command or outcome, and writes nothing", async (t) => {
    const root = await harbourProject("https://shop.example.test/api");
    t.after(() => rm(root, { recursive: true, force: true }));
    const app = join(root, "packaged");
    const dataDir = join(root, "data");
    await generateEveApp(await loadProject(root), "stock_checker", app, { admin: true, linkModules: true });
    await new ReceiptLog(join(dataDir, "receipts.jsonl")).append(unknownChange);
    const bad = await admin(app, ["resolve", unknownChange.id, "maybe", "maria"], dataDir);
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /happened or did_not_happen/);
    assert.equal((await admin(app, ["delete-everything"], dataDir)).code, 1);
    assert.match(await readFile(join(dataDir, "receipts.jsonl"), "utf8"), /"phase":"attempted"/);
  });
});
