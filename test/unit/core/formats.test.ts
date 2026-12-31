import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { modelApiKeyEnv, NateFileSchema, parseYamlFile, parseYamlText, SystemFileSchema, TestsFileSchema } from "../../../src/core/formats.ts";
import { ProjectError } from "../../../src/core/errors.ts";
import { makeTempDir, removeTempDir, writeFiles } from "./support.ts";

const nateYaml = [
  "nate: 1",
  "business: Harbour Bakery",
  "timezone: Australia/Sydney",
  "model:",
  "  provider: anthropic",
  "  name: claude-haiku-5-5",
  ""
].join("\n");

describe("parseYamlFile", () => {
  it("reads and validates a file", async (t) => {
    const root = await makeTempDir();
    t.after(() => removeTempDir(root));
    await writeFiles(root, { "nate.yaml": nateYaml });
    const nate = await parseYamlFile(join(root, "nate.yaml"), NateFileSchema);
    assert.equal(nate.business, "Harbour Bakery");
    assert.equal(nate.timezone, "Australia/Sydney");
  });

  it("names the file and key of an unknown key, with a hint", async (t) => {
    const root = await makeTempDir();
    t.after(() => removeTempDir(root));
    const file = join(root, "nate.yaml");
    await writeFiles(root, { "nate.yaml": `${nateYaml}colour: red\n` });
    const error = await parseYamlFile(file, NateFileSchema).catch((e: unknown) => e);
    assert.ok(error instanceof ProjectError);
    assert.equal(error.file, file);
    assert.match(error.message, /colour/);
    assert.ok(error.hint, "an unknown key needs a hint");
  });

  it("names the line of a YAML syntax error", async (t) => {
    const root = await makeTempDir();
    t.after(() => removeTempDir(root));
    const file = join(root, "nate.yaml");
    await writeFiles(root, { "nate.yaml": "nate: 1\nbusiness: [unclosed\n" });
    const error = await parseYamlFile(file, NateFileSchema).catch((e: unknown) => e);
    assert.ok(error instanceof ProjectError);
    assert.equal(error.file, file);
    assert.match(error.message, /is not valid YAML at line \d+: /);
    assert.equal(error.message.includes("\n"), false, "the message stays on one line");
  });

  it("says what to do when the file does not exist", async (t) => {
    const root = await makeTempDir();
    t.after(() => removeTempDir(root));
    const file = join(root, "nate.yaml");
    const error = await parseYamlFile(file, NateFileSchema).catch((e: unknown) => e);
    assert.ok(error instanceof ProjectError);
    assert.equal(error.file, file);
    assert.match(error.message, /does not exist/);
    assert.ok(error.hint);
  });
});

describe("NateFileSchema", () => {
  it("rejects a timezone that is not an IANA zone", () => {
    const result = NateFileSchema.safeParse({
      nate: 1, business: "Harbour Bakery", timezone: "Sydney/Nowhere", model: { provider: "mock", name: "m" }
    });
    assert.equal(result.success, false);
    assert.match(JSON.stringify(result.error?.issues), /timezone/);
  });

  it("requires baseUrl for openai-compatible and nothing else", () => {
    const base = { nate: 1, business: "Harbour Bakery", timezone: "Australia/Sydney" };
    assert.equal(NateFileSchema.safeParse({ ...base, model: { provider: "openai-compatible", name: "m" } }).success, false);
    assert.equal(
      NateFileSchema.safeParse({ ...base, model: { provider: "openai-compatible", name: "m", baseUrl: "https://llm.example.com/v1" } }).success,
      true
    );
  });

  it("uses the provider's default key variable when apiKeyEnv is absent", () => {
    assert.equal(modelApiKeyEnv({ provider: "anthropic", name: "m" }), "ANTHROPIC_API_KEY");
    assert.equal(modelApiKeyEnv({ provider: "mock", name: "m" }), "MODEL_API_KEY");
    assert.equal(modelApiKeyEnv({ provider: "openai-compatible", name: "m", baseUrl: "https://llm.example.com/v1" }), "MODEL_API_KEY");
    assert.equal(modelApiKeyEnv({ provider: "mock", name: "m", apiKeyEnv: "OTHER_KEY" }), "OTHER_KEY");
  });
});

describe("SystemFileSchema", () => {
  const base = {
    spec: "stock.openapi.json",
    baseUrl: "https://stock.example.com",
    auth: { type: "none" }
  };

  it("keeps the spec inside systems/", () => {
    assert.equal(SystemFileSchema.safeParse({ ...base, spec: "../secrets/stock.json" }).success, false);
    assert.equal(SystemFileSchema.safeParse({ ...base, spec: "/etc/stock.json" }).success, false);
    assert.equal(SystemFileSchema.safeParse({ ...base, spec: "specs/stock.json" }).success, true);
  });

  it("refuses an action with an unknown key", () => {
    const result = SystemFileSchema.safeParse({
      ...base,
      actions: { list_counts: { operation: "listCounts", effect: "read", scope: "siteId" } }
    });
    assert.equal(result.success, false);
    assert.match(JSON.stringify(result.error?.issues), /scope/);
  });

  it("refuses an action id that is not snake_case", () => {
    const result = SystemFileSchema.safeParse({
      ...base,
      actions: { "List-Counts": { operation: "listCounts", effect: "read" } }
    });
    assert.equal(result.success, false);
  });
});

describe("SystemFileSchema reply settings", () => {
  const base = {
    spec: "stock.openapi.json",
    baseUrl: "https://stock.example.com",
    auth: { type: "none" }
  };

  it("accepts response.success with a text, number or boolean value, and response.complete with null", () => {
    const result = SystemFileSchema.safeParse({
      ...base,
      actions: {
        set_price: { operation: "setPrice", effect: "write", response: { success: { field: "saved", equals: true } } },
        list_counts: { operation: "listCounts", effect: "read", response: { items: "counts", complete: { field: "nextCursor", equals: null } } }
      }
    });
    assert.equal(result.success, true);
  });

  it("refuses a success setting without a field, or a complete setting with an object value", () => {
    const missingField = SystemFileSchema.safeParse({ ...base, actions: { set_price: { operation: "setPrice", effect: "write", response: { success: { equals: true } } } } });
    const objectValue = SystemFileSchema.safeParse({ ...base, actions: { list_counts: { operation: "listCounts", effect: "read", response: { complete: { field: "hasMore", equals: {} } } } } });
    assert.equal(missingField.success, false);
    assert.equal(objectValue.success, false);
  });

  it("refuses null as the value that proves a change was confirmed", () => {
    const result = SystemFileSchema.safeParse({ ...base, actions: { set_price: { operation: "setPrice", effect: "write", response: { success: { field: "saved", equals: null } } } } });
    assert.equal(result.success, false);
  });
});

describe("TestsFileSchema", () => {
  it("requires at least one expectation per test", () => {
    const result = TestsFileSchema.safeParse({
      tests: [{ name: "Maria sees her site", as: "maria", ask: "What was counted?", expect: {} }]
    });
    assert.equal(result.success, false);
  });

  it("accepts a question as a string or as a conversation", () => {
    const result = TestsFileSchema.safeParse({
      tests: [
        { name: "one", as: "maria", ask: "What was counted at north today?", expect: { used: ["stock.list_counts"] } },
        { name: "two", as: "sam", ask: ["Hi", "What is missing?"], expect: { denied: true } }
      ]
    });
    assert.equal(result.success, true);
  });
});

describe("nate.yaml id", () => {
  const withId = (id: string) => `nate: 1\nid: ${id}\nbusiness: Harbour Bakery\ntimezone: Australia/Sydney\nmodel: { provider: mock, name: mock }\n`;

  it("is optional, and accepts lower-case letters, digits and hyphens", () => {
    assert.equal(parseYamlText(withId("harbour-bakery-a1b2c3"), "nate.yaml", NateFileSchema).id, "harbour-bakery-a1b2c3");
    assert.equal(parseYamlText(nateYaml, "nate.yaml", NateFileSchema).id, undefined);
  });

  it("refuses any other id, and says what a valid one looks like", () => {
    for (const id of ["Harbour", "a", "-harbour", "harbour_bakery", "harbour bakery", "x".repeat(42)]) {
      assert.throws(
        () => parseYamlText(withId(id), "nate.yaml", NateFileSchema),
        (error: unknown) => error instanceof ProjectError && /id/.test(error.message) && /harbour-bakery-a1b2c3/.test(error.hint ?? error.message),
        id,
      );
    }
  });
});
