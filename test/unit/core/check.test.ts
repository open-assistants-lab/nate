import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkProject, type Finding } from "../../../src/core/check.ts";
import { makeTempDir, readFixture, removeTempDir, validProjectFiles, writeFiles } from "./support.ts";

const BOTH_ACTIONS = [
  "name: Stock checker",
  "purpose: Tell shop managers what was counted.",
  "actions: [stock.list_counts, stock.set_price]",
  "channels:",
  "  web: true",
  "",
].join("\n");

const SYSTEM_WITHOUT_SCOPE_FIELD = [
  "description: Stock counts and prices",
  "spec: stock.openapi.json",
  "baseUrl: https://stock.example.com",
  "auth: { type: bearer, env: STOCK_API_TOKEN }",
  "actions:",
  "  list_counts:",
  "    operation: listCounts",
  "    effect: read",
  "    scopeParam: siteId",
  "    response: { items: items, fields: [siteId, count] }",
  "  set_price:",
  "    operation: setPrice",
  "    effect: write",
  "",
].join("\n");

const SYSTEM_WITHOUT_FIELDS = [
  "description: Stock counts and prices",
  "spec: stock.openapi.json",
  "baseUrl: https://stock.example.com",
  "auth: { type: bearer, env: STOCK_API_TOKEN }",
  "actions:",
  "  list_counts:",
  "    operation: listCounts",
  "    effect: read",
  "    scopeParam: siteId",
  "    response: { items: items, scopeField: siteId }",
  "  set_price:",
  "    operation: setPrice",
  "    effect: write",
  "",
].join("\n");

const GRANTED = [
  "people:",
  "  maria:",
  "    name: Maria",
  "    telegram: \"1001\"",
  "    grants:",
  "      - { action: stock.list_counts, scopes: [north], fields: [siteId, count] }",
  "      - { action: stock.set_price, scopes: '*', mode: direct }",
  "",
].join("\n");

interface Setup {
  people?: string | null;
  system?: string;
  assistant?: string;
  tests?: string;
  extra?: Record<string, string>;
}

async function projectWith(t: { after(fn: () => unknown): void }, setup: Setup): Promise<string> {
  const root = await makeTempDir();
  t.after(() => removeTempDir(root));
  const files: Record<string, string> = { ...validProjectFiles(await readFixture("stock.openapi.json")), ...setup.extra };
  if (setup.people !== undefined) {
    if (setup.people === null) delete files["people.yaml"];
    else files["people.yaml"] = setup.people;
  } else {
    files["people.yaml"] = GRANTED;
  }
  if (setup.system !== undefined) files["systems/stock.yaml"] = setup.system;
  if (setup.assistant !== undefined) files["assistants/stock_checker/assistant.yaml"] = setup.assistant;
  if (setup.tests !== undefined) files["assistants/stock_checker/tests.yaml"] = setup.tests;
  await writeFiles(root, files);
  return root;
}

const TESTED = "tests:\n  - name: Maria sees north\n    as: maria\n    ask: What was counted?\n    expect: { used: [stock.list_counts] }\n";
const ENV = { STOCK_API_TOKEN: "unit-test-value" };

function errors(findings: Finding[]): Finding[] {
  return findings.filter((finding) => finding.level === "error");
}

function warnings(findings: Finding[]): Finding[] {
  return findings.filter((finding) => finding.level === "warning");
}

describe("checkProject", () => {
  it("a complete, granted project with tests is ok, with no errors", async (t) => {
    const root = await projectWith(t, { tests: TESTED });
    const result = await checkProject(root, ENV);
    assert.equal(result.ok, true);
    assert.deepEqual(errors(result.findings), []);
  });

  it("reports people.yaml that does not validate, naming the file and the key", async (t) => {
    const root = await projectWith(t, { people: "people:\n  maria:\n    name: Maria\n    role: admin\n" });
    const result = await checkProject(root, ENV);
    assert.equal(result.ok, false);
    const [finding] = errors(result.findings);
    assert.equal(finding?.where, "people.yaml");
    assert.match(finding?.message ?? "", /people\.maria.*"role"/);
  });

  it("reports a missing people.yaml as an error with a hint", async (t) => {
    const root = await projectWith(t, { people: null });
    const result = await checkProject(root, ENV);
    const finding = errors(result.findings).find((item) => item.where === "people.yaml");
    assert.match(finding?.message ?? "", /does not exist/);
    assert.ok(finding?.hint);
  });

  it("reports a grant that names an action the project does not define", async (t) => {
    const root = await projectWith(t, {
      people: "people:\n  maria:\n    name: Maria\n    grants:\n      - { action: stock.list_countz, scopes: [north] }\n",
    });
    const result = await checkProject(root, ENV);
    assert.equal(result.ok, false);
    assert.ok(errors(result.findings).some((item) => /stock\.list_countz/.test(item.message)));
  });

  it("reports a scoped grant that the guard could never honour, because the action has no scope setting", async (t) => {
    const root = await projectWith(t, {
      assistant: BOTH_ACTIONS,
      people: "people:\n  sam:\n    name: Sam\n    grants:\n      - { action: stock.set_price, scopes: [north] }\n",
    });
    const result = await checkProject(root, ENV);
    const [finding] = errors(result.findings);
    assert.match(finding?.message ?? "", /stock\.set_price has no scope setting/);
    assert.equal(finding?.where, "people.yaml: people.sam.grants[0]");
  });

  it("accepts the same action with scopes '*', which the guard can honour", async (t) => {
    const root = await projectWith(t, {
      assistant: BOTH_ACTIONS,
      people: "people:\n  sam:\n    name: Sam\n    grants:\n      - { action: stock.set_price, scopes: '*' }\n",
    });
    const result = await checkProject(root, ENV);
    assert.deepEqual(errors(result.findings), []);
  });

  it("accepts a scoped read whose scope field is set, because the guard can filter it", async (t) => {
    const root = await projectWith(t, {
      people: "people:\n  maria:\n    name: Maria\n    grants:\n      - { action: stock.list_counts, scopes: [north] }\n",
    });
    const result = await checkProject(root, ENV);
    assert.deepEqual(errors(result.findings), []);
  });

  it("reports a grant whose fields none of the action's fields include", async (t) => {
    const root = await projectWith(t, {
      people: "people:\n  maria:\n    name: Maria\n    grants:\n      - { action: stock.list_counts, scopes: [north], fields: [costPrice] }\n",
    });
    const result = await checkProject(root, ENV);
    assert.ok(errors(result.findings).some((item) => /None of the fields/.test(item.message)));
  });

  it("reports an assistant with no actions", async (t) => {
    const root = await projectWith(t, {
      assistant: "name: Stock checker\npurpose: Nothing yet.\nactions: []\n",
    });
    const result = await checkProject(root, ENV);
    assert.equal(result.ok, false);
    assert.ok(errors(result.findings).some((item) => item.where.includes("assistant.yaml") && /no actions/.test(item.message)));
  });

  it("turns a project that fails to load into findings, and never throws", async (t) => {
    const root = await projectWith(t, { system: "actions: [this is not a system\n" });
    const result = await checkProject(root, ENV);
    assert.equal(result.ok, false);
    const [finding] = errors(result.findings);
    assert.match(finding?.where ?? "", /systems\/stock\.yaml/);
    assert.ok(finding?.hint, "the finding says what to do");
  });

  it("warns that a secret variable is not set, by name, and never shows a value", async (t) => {
    const root = await projectWith(t, { tests: TESTED });
    const result = await checkProject(root, {});
    const [finding] = warnings(result.findings).filter((item) => /STOCK_API_TOKEN/.test(item.message));
    assert.match(finding?.message ?? "", /STOCK_API_TOKEN is not set/);
    assert.equal(result.ok, true);
  });

  it("does not warn about a secret that is set, and never includes its value", async (t) => {
    const root = await projectWith(t, { tests: TESTED });
    const result = await checkProject(root, { STOCK_API_TOKEN: "value-that-must-not-leak-12345" });
    assert.equal(warnings(result.findings).some((item) => /STOCK_API_TOKEN/.test(item.message)), false);
    assert.doesNotMatch(JSON.stringify(result), /value-that-must-not-leak/);
  });

  it("warns about a direct grant, because the change then needs no confirmation", async (t) => {
    const root = await projectWith(t, { tests: TESTED });
    const result = await checkProject(root, ENV);
    assert.ok(warnings(result.findings).some((item) => /maria.*without confirmation/.test(item.message)));
  });

  it("warns about a read action with no fields, because every field then reaches the model", async (t) => {
    const root = await projectWith(t, { system: SYSTEM_WITHOUT_FIELDS, tests: TESTED });
    const result = await checkProject(root, ENV);
    assert.ok(warnings(result.findings).some((item) => item.where.includes("list_counts") && /no fields/.test(item.message)));
  });

  it("warns about a scoped read with no scope field, which relies on the business system to filter", async (t) => {
    const root = await projectWith(t, { system: SYSTEM_WITHOUT_SCOPE_FIELD, tests: TESTED });
    const result = await checkProject(root, ENV);
    assert.ok(warnings(result.findings).some((item) => /list_counts.*scopeField/.test(item.message)));
  });

  it("warns about an assistant with no tests", async (t) => {
    const root = await projectWith(t, {});
    const result = await checkProject(root, ENV);
    assert.ok(warnings(result.findings).some((item) => item.where.includes("stock_checker") && /no tests/.test(item.message)));
  });

  it("warns about a person with no grants", async (t) => {
    const root = await projectWith(t, { people: "people:\n  sam:\n    name: Sam\n    grants: []\n", tests: TESTED });
    const result = await checkProject(root, ENV);
    assert.ok(warnings(result.findings).some((item) => /sam has no grants/.test(item.message)));
  });

  it("warns about an action nobody may use", async (t) => {
    const root = await projectWith(t, {
      tests: TESTED,
      people: "people:\n  maria:\n    name: Maria\n    grants:\n      - { action: stock.list_counts, scopes: [north], fields: [siteId, count] }\n",
    });
    const result = await checkProject(root, ENV);
    assert.ok(warnings(result.findings).some((item) => /nobody may use stock\.set_price/.test(item.message)));
  });
});

describe("checkProject: reply settings", () => {
  const SETTLED_SYSTEM = [
    "description: Stock counts and prices",
    "spec: stock.openapi.json",
    "baseUrl: https://stock.example.com",
    "auth: { type: bearer, env: STOCK_API_TOKEN }",
    "actions:",
    "  list_counts:",
    "    operation: listCounts",
    "    effect: read",
    "    scopeParam: siteId",
    "    response: { items: items, scopeField: siteId, fields: [siteId, count], complete: { field: total, equals: 3 } }",
    "  set_price:",
    "    operation: setPrice",
    "    effect: write",
    "    scopeParam: siteId",
    "    response: { scopeField: siteId, fields: [siteId, price], success: { field: siteId, equals: north } }",
    "",
  ].join("\n");

  it("warns for each change with no response.success, and says how to confirm it", async (t) => {
    const root = await projectWith(t, { tests: TESTED });
    const result = await checkProject(root, ENV);
    const finding = warnings(result.findings).find((item) => item.where === "systems/stock.yaml: actions.set_price");
    assert.match(finding?.message ?? "", /stock\.set_price.*response\.success/);
    assert.match(finding?.hint ?? "", /response\.success/);
  });

  it("warns for each list read with no response.complete, and says how to prove it holds everything", async (t) => {
    const root = await projectWith(t, { tests: TESTED });
    const result = await checkProject(root, ENV);
    const finding = warnings(result.findings).find((item) => item.where === "systems/stock.yaml: actions.list_counts");
    assert.match(finding?.message ?? "", /stock\.list_counts.*response\.complete/);
    assert.match(finding?.hint ?? "", /response\.complete/);
  });

  it("does not warn about reply settings once both are present", async (t) => {
    const root = await projectWith(t, { tests: TESTED, system: SETTLED_SYSTEM });
    const result = await checkProject(root, ENV);
    assert.deepEqual(warnings(result.findings).filter((item) => /response\.(success|complete)/.test(item.message)), []);
  });
});
