import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { addPerson, allow, accessMatrix, revoke } from "../../../src/core/access.ts";
import { ProjectError } from "../../../src/core/errors.ts";
import { loadProject } from "../../../src/core/project.ts";
import { parsePeople } from "../../../src/runtime/people.ts";
import { makeTempDir, readFixture, removeTempDir, validProjectFiles, writeFiles } from "./support.ts";

const PEOPLE = [
  "# Who may use what.",
  "people:",
  "  # Maria runs north",
  "  maria:",
  "    name: Maria",
  "    grants:",
  "      - { action: stock.list_counts, scopes: [north], fields: [siteId, count] }",
  "  sam:",
  "    name: Sam",
  "    grants:",
  "      - { action: stock.set_price, scopes: [north] }",
  "",
].join("\n");

async function projectWith(t: { after(fn: () => unknown): void }, people = PEOPLE): Promise<string> {
  const root = await makeTempDir();
  t.after(() => removeTempDir(root));
  const files = validProjectFiles(await readFixture("stock.openapi.json"));
  await writeFiles(root, { ...files, "people.yaml": people });
  return root;
}

async function rejectsWith(promise: Promise<unknown>, pattern: RegExp): Promise<ProjectError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof ProjectError, `expected a ProjectError, got ${String(error)}`);
    assert.match(error.message, pattern);
    return error;
  }
  assert.fail("expected the call to be refused");
}

const peopleText = (root: string) => readFile(join(root, "people.yaml"), "utf8");

describe("addPerson", () => {
  it("adds a person and keeps the comments already in people.yaml", async (t) => {
    const root = await projectWith(t);
    await addPerson(root, { id: "alex", name: "Alex", telegram: "1003" });
    const text = await peopleText(root);
    assert.match(text, /# Who may use what\./);
    assert.match(text, /# Maria runs north/);
    assert.deepEqual(parsePeople(text).alex, { id: "alex", name: "Alex", telegram: "1003", grants: [] });
  });

  it("refuses an id that is already listed, and leaves the file as it was", async (t) => {
    const root = await projectWith(t);
    const before = await peopleText(root);
    const error = await rejectsWith(addPerson(root, { id: "maria", name: "Maria Two" }), /maria is already in people\.yaml/);
    assert.match(error.hint ?? "", /nate allow maria/);
    assert.equal(await peopleText(root), before);
  });

  it("refuses a result that does not validate, and writes nothing", async (t) => {
    const root = await projectWith(t);
    const before = await peopleText(root);
    await rejectsWith(addPerson(root, { id: "alex", name: "" }), /people\.alex\.name/);
    assert.equal(await peopleText(root), before);
  });

  it("adds the first person to an empty people map", async (t) => {
    const root = await projectWith(t, "people: {}\n");
    await addPerson(root, { id: "maria", name: "Maria" });
    assert.deepEqual(Object.keys(parsePeople(await peopleText(root))), ["maria"]);
  });
});

describe("allow", () => {
  it("appends a new grant and returns the grants before and after", async (t) => {
    const root = await projectWith(t);
    const change = await allow(root, { person: "sam", action: "stock.list_counts", scopes: ["harbour"], fields: ["siteId"] });
    assert.deepEqual(change.before, [{ action: "stock.set_price", scopes: ["north"] }]);
    assert.deepEqual(change.after, [
      { action: "stock.set_price", scopes: ["north"] },
      { action: "stock.list_counts", scopes: ["harbour"], fields: ["siteId"] },
    ]);
    assert.deepEqual(parsePeople(await peopleText(root)).sam?.grants, change.after);
  });

  it("does nothing when an identical grant already exists, so the file is unchanged", async (t) => {
    const root = await projectWith(t);
    const before = await peopleText(root);
    const change = await allow(root, { person: "maria", action: "stock.list_counts", scopes: ["north"], fields: ["count", "siteId"] });
    assert.deepEqual(change.before, change.after);
    assert.equal(await peopleText(root), before);
  });

  it("saves scopes '*' and direct mode for a write", async (t) => {
    const root = await projectWith(t);
    const change = await allow(root, { person: "sam", action: "stock.set_price", scopes: "*", mode: "direct" });
    assert.deepEqual(change.after.at(-1), { action: "stock.set_price", scopes: "*", mode: "direct" });
  });

  it("refuses an action the project does not define, and names where to look", async (t) => {
    const root = await projectWith(t);
    const before = await peopleText(root);
    const error = await rejectsWith(allow(root, { person: "sam", action: "stock.list_countz", scopes: ["north"] }), /stock\.list_countz is not an action/);
    assert.match(error.hint ?? "", /Actions in it:/);
    assert.equal(await peopleText(root), before);
  });

  it("refuses an action whose system is not connected", async (t) => {
    const root = await projectWith(t);
    await rejectsWith(allow(root, { person: "sam", action: "jobs.list", scopes: ["north"] }), /systems\/jobs\.yaml does not exist/);
  });

  it("refuses an unknown person", async (t) => {
    const root = await projectWith(t);
    await rejectsWith(allow(root, { person: "nobody", action: "stock.list_counts", scopes: ["north"] }), /no person named nobody/);
  });

  it("refuses direct mode on a read, because only writes take a mode", async (t) => {
    const root = await projectWith(t);
    await rejectsWith(allow(root, { person: "sam", action: "stock.list_counts", scopes: ["north"], mode: "direct" }), /mode applies only to writes/);
  });
});

describe("revoke", () => {
  it("removes one action's grants and keeps the others and their comments", async (t) => {
    const root = await projectWith(t, PEOPLE.replace(
      "      - { action: stock.list_counts, scopes: [north], fields: [siteId, count] }\n",
      "      - { action: stock.list_counts, scopes: [north], fields: [siteId, count] }\n      - { action: stock.set_price, scopes: [north] }\n",
    ));
    const change = await revoke(root, { person: "maria", action: "stock.set_price" });
    assert.deepEqual(change.after, [{ action: "stock.list_counts", scopes: ["north"], fields: ["siteId", "count"] }]);
    const text = await peopleText(root);
    assert.deepEqual(parsePeople(text).maria?.grants, change.after);
    assert.deepEqual(parsePeople(text).sam?.grants, [{ action: "stock.set_price", scopes: ["north"] }]);
    assert.match(text, /# Maria runs north/);
    assert.match(text, /# Who may use what\./);
  });

  it("removes every grant when no action is named", async (t) => {
    const root = await projectWith(t);
    const change = await revoke(root, { person: "maria" });
    assert.deepEqual(change.after, []);
    assert.deepEqual(parsePeople(await peopleText(root)).maria?.grants, []);
  });

  it("does nothing, without error, when the person has no grant for that action", async (t) => {
    const root = await projectWith(t);
    const before = await peopleText(root);
    const change = await revoke(root, { person: "sam", action: "stock.list_counts" });
    assert.deepEqual(change.before, change.after);
    assert.equal(await peopleText(root), before);
  });

  it("works when the systems are broken, because taking access away must not depend on them", async (t) => {
    const root = await projectWith(t);
    await writeFile(join(root, "systems", "stock.yaml"), "actions: [this is not a system\n");
    const change = await revoke(root, { person: "sam" });
    assert.deepEqual(change.after, []);
  });

  it("refuses an unknown person", async (t) => {
    const root = await projectWith(t);
    await rejectsWith(revoke(root, { person: "nobody" }), /no person named nobody/);
  });
});

describe("accessMatrix", () => {
  it("lists one row per grant with its effect, mode and the assistants that list the action", async (t) => {
    const root = await projectWith(t, [
      "people:",
      "  maria:",
      "    name: Maria",
      "    grants:",
      "      - { action: stock.list_counts, scopes: [north], fields: [siteId, count] }",
      "      - { action: stock.set_price, scopes: '*', mode: direct }",
      "  sam:",
      "    name: Sam",
      "    grants:",
      "      - { action: stock.set_price, scopes: [north] }",
      "",
    ].join("\n"));
    const project = await loadProject(root);
    const rows = accessMatrix(project, parsePeople(await peopleText(root)));
    assert.deepEqual(rows, [
      { person: "maria", action: "stock.list_counts", effect: "read", scopes: ["north"], fields: ["siteId", "count"], mode: null, assistants: ["stock_checker"] },
      { person: "maria", action: "stock.set_price", effect: "write", scopes: "*", fields: null, mode: "direct", assistants: [] },
      { person: "sam", action: "stock.set_price", effect: "write", scopes: ["north"], fields: null, mode: "confirm", assistants: [] },
    ]);
  });
});
