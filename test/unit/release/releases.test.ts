import assert from "node:assert/strict";
import { readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ProjectError } from "../../../src/core/errors.ts";
import { createRelease, currentRelease, listReleases, releaseProjectDir, rollback } from "../../../src/release/releases.ts";
import { filesUnder, releaseProject, removeProject, textUnder } from "./support.ts";

async function withProject(t: { after(fn: () => unknown): void }): Promise<string> {
  const root = await releaseProject();
  t.after(() => removeProject(root));
  return root;
}

describe("createRelease", () => {
  it("copies the definitions and leaves out people, .env and .nate", async (t) => {
    const root = await withProject(t);
    await mkdir(join(root, ".nate"), { recursive: true });
    await writeFile(join(root, ".nate", "receipts.jsonl"), "{}\n");

    const release = await createRelease(root, { note: "First cut" });

    assert.equal(release.number, 1);
    assert.equal(release.note, "First cut");
    assert.deepEqual(Object.keys(release.assistants), ["stock_checker"]);
    const copied = await filesUnder(releaseProjectDir(root, 1));
    assert.ok(copied.includes("nate.yaml"));
    assert.ok(copied.includes("systems/shop.yaml"));
    assert.ok(copied.includes("assistants/stock_checker/assistant.yaml"));
    assert.equal(copied.filter((file) => /(^|\/)(people\.yaml|\.env|\.nate)/.test(file)).length, 0, copied.join(", "));
  });

  it("never writes a secret value from .env into the release", async (t) => {
    const root = await withProject(t);
    await writeFile(join(root, ".env"), "SHOP_TOKEN=release-secret-value-91\n");
    await createRelease(root);
    const all = Object.values(await textUnder(join(root, ".nate", "releases")));
    assert.ok(all.length > 0);
    assert.ok(all.every((text) => !text.includes("release-secret-value-91")));
  });

  it("returns the current release unchanged when nothing changed, and ignores people", async (t) => {
    const root = await withProject(t);
    const first = await createRelease(root);
    await writeFile(join(root, "people.yaml"), "people: {}\n");
    const again = await createRelease(root, { note: "No real change" });
    assert.equal(again.unchanged, true);
    assert.equal(again.number, first.number);
    assert.equal((await listReleases(root)).length, 1);
  });

  it("makes a new release when a definition changes, and keeps the earlier one", async (t) => {
    const root = await withProject(t);
    await createRelease(root);
    await writeFile(join(root, "assistants/stock_checker/instructions.md"), "Shorter answers.\n");

    const second = await createRelease(root, { note: "Shorter answers" });

    assert.equal(second.number, 2);
    assert.equal(second.unchanged, undefined);
    assert.equal((await currentRelease(root))?.number, 2);
    assert.deepEqual((await listReleases(root)).map((release) => release.number), [1, 2]);
    assert.match(await readFile(join(releaseProjectDir(root, 1), "assistants/stock_checker/instructions.md"), "utf8"), /Report counts/);
  });

  it("refuses a project that does not load, and creates nothing", async (t) => {
    const root = await withProject(t);
    await writeFile(join(root, "nate.yaml"), "nate: 1\nbusiness: Harbour Bakery\ntimezone: Not/AZone\nmodel: { provider: mock, name: mock }\n");
    await assert.rejects(createRelease(root), (error: unknown) => error instanceof ProjectError && /timezone/.test(error.message));
    assert.equal(await currentRelease(root), undefined);
    assert.deepEqual(await listReleases(root), []);
  });
});

describe("rollback", () => {
  it("points current at the release before it and leaves the working files alone", async (t) => {
    const root = await withProject(t);
    await createRelease(root);
    await writeFile(join(root, "assistants/stock_checker/instructions.md"), "Shorter answers.\n");
    await createRelease(root);

    const result = await rollback(root);

    assert.equal(result.release.number, 1);
    assert.equal((await currentRelease(root))?.number, 1);
    assert.equal(await readFile(join(root, "assistants/stock_checker/instructions.md"), "utf8"), "Shorter answers.\n");
    assert.match(result.notice, /people's access is not rolled back/i);
    assert.match(result.notice, /business systems stay made/i);
  });

  it("refuses to roll back past the first release, or to a release that is not earlier", async (t) => {
    const root = await withProject(t);
    await createRelease(root);
    await assert.rejects(rollback(root), (error: unknown) => error instanceof ProjectError && /first release/.test(error.message));

    await writeFile(join(root, "assistants/stock_checker/instructions.md"), "Shorter answers.\n");
    await createRelease(root);
    await assert.rejects(rollback(root, 2), (error: unknown) => error instanceof ProjectError && /not earlier/.test(error.message));
    await assert.rejects(rollback(root, 9), (error: unknown) => error instanceof ProjectError && /no release 9/.test(error.message));
    assert.equal((await currentRelease(root))?.number, 2);
  });

  it("refuses a release whose files were altered after it was made", async (t) => {
    const root = await withProject(t);
    await createRelease(root);
    await writeFile(join(root, "assistants/stock_checker/instructions.md"), "Shorter answers.\n");
    await createRelease(root);
    await writeFile(join(releaseProjectDir(root, 1), "nate.yaml"), "nate: 1\nbusiness: Changed\ntimezone: Australia/Sydney\nmodel: { provider: mock, name: mock }\n");

    await assert.rejects(rollback(root, 1), (error: unknown) => error instanceof ProjectError && /Release 1 was altered/.test(error.message));
    assert.equal((await currentRelease(root))?.number, 2);
  });

  it("treats a release whose folder has gone as not there", async (t) => {
    const root = await withProject(t);
    await createRelease(root);
    await writeFile(join(root, "assistants/stock_checker/instructions.md"), "Shorter answers.\n");
    await createRelease(root);
    await rm(join(root, ".nate", "releases", "1"), { recursive: true, force: true });
    await assert.rejects(rollback(root, 1), (error: unknown) => error instanceof ProjectError && /no release 1/.test(error.message));
  });
});
