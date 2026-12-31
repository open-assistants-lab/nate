import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadProject } from "../../../src/core/project.ts";
import { generateEveApp } from "../../../src/eve/generate.ts";
import { makeTempDir, readFixture, removeTempDir, validProjectFiles, writeFiles } from "../core/support.ts";

describe("generateEveApp: instructions the assistant follows", () => {
  it("says ok means the business system answered that it accepted the change, and that a partial list is never presented as whole", async (t) => {
    const root = await makeTempDir();
    t.after(() => removeTempDir(root));
    await writeFiles(root, validProjectFiles(await readFixture("stock.openapi.json")));
    const project = await loadProject(root);
    const out = await makeTempDir();
    t.after(() => removeTempDir(out));
    await generateEveApp(project, "stock_checker", join(out, "app"));

    const text = await readFile(join(out, "app", "agent", "instructions.md"), "utf8");
    assert.match(text, /Only say a change was made when its result has status "ok"\. That means the business system answered that it accepted the change\./);
    assert.match(text, /coverage is "incomplete" or "unknown"/);
    assert.match(text, /may be partial/);
    assert.match(text, /Never say that something is missing, that there is nothing, or give a total or a count from it\./);
  });
});
