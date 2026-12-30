import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { accessFingerprint, loadPeople, parsePeople } from "../../src/runtime/people.ts";

const example = `
people:
  maria:
    name: Maria
    telegram: "1001"
    grants:
      - { action: stock.list_counts, scopes: [north], fields: [siteId, count] }
      - { action: stock.set_price, scopes: "*", mode: direct }
  sam:
    name: Sam
    grants:
      - { action: stock.list_counts, scopes: [harbour] }
`;

function withPerson(body: string): string {
  return `people:\n  alex:\n    name: Alex\n${body}`;
}

describe("parsePeople", () => {
  it("reads people, grants, telegram ids and optional keys", () => {
    const people = parsePeople(example);
    assert.deepEqual(people.maria, {
      id: "maria",
      name: "Maria",
      telegram: "1001",
      grants: [
        { action: "stock.list_counts", scopes: ["north"], fields: ["siteId", "count"] },
        { action: "stock.set_price", scopes: "*", mode: "direct" },
      ],
    });
    assert.equal("telegram" in people.sam!, false);
    assert.equal("fields" in people.sam!.grants[0]!, false);
  });

  it("accepts an empty people map", () => {
    assert.deepEqual(Object.keys(parsePeople("people: {}\n")), []);
  });

  it("names the person and key for an unknown key", () => {
    assert.throws(
      () => parsePeople(withPerson("    role: admin\n    grants: []\n")),
      /people\.alex.*"role"/,
    );
  });

  it("names the person when name is missing", () => {
    assert.throws(
      () => parsePeople("people:\n  alex:\n    grants: []\n"),
      /people\.alex.*name/,
    );
  });

  it("rejects an unquoted numeric telegram id", () => {
    assert.throws(
      () => parsePeople(withPerson("    telegram: 1001\n    grants: []\n")),
      /people\.alex.*telegram.*string/,
    );
  });

  it("rejects two people with the same telegram id and names both", () => {
    const text = `people:
  maria:
    name: Maria
    telegram: "1001"
    grants: []
  sam:
    name: Sam
    telegram: "1001"
    grants: []
`;
    assert.throws(() => parsePeople(text), /maria.*sam|sam.*maria/);
  });

  it("rejects an empty scopes array", () => {
    assert.throws(
      () => parsePeople(withPerson("    grants:\n      - { action: stock.list_counts, scopes: [] }\n")),
      /people\.alex.*scopes/,
    );
  });

  it("rejects a bad mode", () => {
    assert.throws(
      () => parsePeople(withPerson("    grants:\n      - { action: stock.set_price, scopes: \"*\", mode: always }\n")),
      /people\.alex.*mode/,
    );
  });

  it("rejects non-string scope values", () => {
    assert.throws(
      () => parsePeople(withPerson("    grants:\n      - { action: stock.list_counts, scopes: [1] }\n")),
      /people\.alex.*scopes/,
    );
  });

  it("rejects an unsafe person id", () => {
    assert.throws(
      () => parsePeople("people:\n  Maria:\n    name: Maria\n    grants: []\n"),
      /Maria/,
    );
  });

  it("returns undefined for prototype names that are not people", () => {
    const people = parsePeople("people: {}\n");
    assert.equal(people["constructor"], undefined);
    assert.equal(people["__proto__"], undefined);
    assert.equal(people["toString"], undefined);
  });

  it("keeps a person whose id is a prototype name as a normal person", () => {
    const people = parsePeople("people:\n  constructor:\n    name: Odd\n    grants: []\n");
    assert.equal(people["constructor"]?.name, "Odd");
  });
});

describe("loadPeople", () => {
  it("reads and parses a people file", async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "nate-people-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = join(dir, "people.yaml");
    await writeFile(file, example);
    const people = await loadPeople(file);
    assert.equal(people.sam?.name, "Sam");
  });

  it("rejects when the file is missing", async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "nate-people-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    await assert.rejects(loadPeople(join(dir, "absent.yaml")));
  });
});

describe("accessFingerprint", () => {
  const maria = parsePeople(example).maria!;

  it("is 16 hex characters", () => {
    assert.match(accessFingerprint(maria), /^[0-9a-f]{16}$/);
  });

  it("does not change when grants, scopes or fields are reordered", () => {
    const reordered = parsePeople(`people:
  maria:
    name: Maria
    grants:
      - { action: stock.set_price, scopes: "*", mode: direct }
      - { action: stock.list_counts, scopes: [north], fields: [count, siteId] }
`).maria!;
    assert.equal(accessFingerprint(reordered), accessFingerprint(maria));
  });

  it("does not change when the name changes", () => {
    const renamed = { ...maria, name: "Maria Lopez" };
    assert.equal(accessFingerprint(renamed), accessFingerprint(maria));
  });

  it("changes when any grant changes", () => {
    const wider = parsePeople(example.replace("scopes: [north]", "scopes: [north, harbour]")).maria!;
    const narrowerFields = parsePeople(example.replace("fields: [siteId, count]", "fields: [count]")).maria!;
    const directToConfirm = parsePeople(example.replace("mode: direct", "mode: confirm")).maria!;
    assert.notEqual(accessFingerprint(wider), accessFingerprint(maria));
    assert.notEqual(accessFingerprint(narrowerFields), accessFingerprint(maria));
    assert.notEqual(accessFingerprint(directToConfirm), accessFingerprint(maria));
  });
});
