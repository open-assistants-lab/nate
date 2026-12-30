import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ProjectError } from "../../../src/core/errors.ts";
import { compileAssistant, findProjectRoot, loadProject } from "../../../src/core/project.ts";
import { makeTempDir, readFixture, removeTempDir, validProjectFiles, writeFiles } from "./support.ts";

async function projectWith(t: { after(fn: () => unknown): void }, overrides: Record<string, string | null> = {}) {
  const root = await makeTempDir();
  t.after(() => removeTempDir(root));
  const files = { ...validProjectFiles(await readFixture("stock.openapi.json")) };
  for (const [name, text] of Object.entries(overrides)) {
    if (text === null) delete files[name];
    else files[name] = text;
  }
  await writeFiles(root, files);
  return root;
}

async function compileError(root: string, id = "stock_checker"): Promise<ProjectError> {
  const project = await loadProject(root);
  try {
    compileAssistant(project, id);
  } catch (error) {
    assert.ok(error instanceof ProjectError, `expected a ProjectError, got ${String(error)}`);
    return error;
  }
  assert.fail("expected compileAssistant to refuse this project");
}

const assistantWith = (actions: string) => [
  "name: Stock checker",
  "purpose: Tell shop managers what was counted.",
  `actions: [${actions}]`,
  "channels:",
  "  web: true",
  ""
].join("\n");

describe("findProjectRoot", () => {
  it("walks up from a nested folder to the folder with nate.yaml", async (t) => {
    const root = await projectWith(t);
    assert.equal(await findProjectRoot(join(root, "assistants", "stock_checker")), root);
  });

  it("says what to do when there is no nate.yaml above the folder", async (t) => {
    const root = await makeTempDir();
    t.after(() => removeTempDir(root));
    await assert.rejects(findProjectRoot(root), (error: unknown) => error instanceof ProjectError && error.hint !== undefined);
  });
});

describe("loadProject", () => {
  it("loads the systems with their parsed specs and the assistants with their instructions and tests", async (t) => {
    const root = await projectWith(t);
    const project = await loadProject(root);
    assert.equal(project.nate.business, "Harbour Bakery");
    assert.equal(project.systems.stock?.file.baseUrl, "https://stock.example.com");
    assert.equal(project.systems.stock?.spec.version, "3.1");
    assert.equal(project.assistants.stock_checker?.file.name, "Stock checker");
    assert.match(project.assistants.stock_checker?.instructions ?? "", /Answer only from tool results/);
    assert.deepEqual(project.assistants.stock_checker?.tests, []);
  });

  it("refuses a project with no people.yaml and names the file", async (t) => {
    const root = await projectWith(t, { "people.yaml": null });
    await assert.rejects(loadProject(root), (error: unknown) => error instanceof ProjectError && /people\.yaml/.test(error.message));
  });

  it("names the file and key when a system file is wrong", async (t) => {
    const root = await projectWith(t, { "systems/stock.yaml": "spec: stock.openapi.json\nbaseUrl: https://stock.example.com\nauth: { type: none }\nactions:\n  list_counts:\n    operation: listCounts\n    effect: read\n    colour: red\n" });
    const error = await loadProject(root).catch((e: unknown) => e);
    assert.ok(error instanceof ProjectError);
    assert.match(error.message, /systems\/stock\.yaml/);
    assert.match(error.message, /list_counts\.colour/);
  });

  it("names the spec file when it is missing", async (t) => {
    const root = await projectWith(t, { "systems/stock.openapi.json": null });
    const error = await loadProject(root).catch((e: unknown) => e);
    assert.ok(error instanceof ProjectError);
    assert.match(error.message, /stock\.openapi\.json/);
    assert.ok(error.hint);
  });

  it("requires all three files of an assistant", async (t) => {
    const root = await projectWith(t, { "assistants/stock_checker/tests.yaml": null });
    const error = await loadProject(root).catch((e: unknown) => e);
    assert.ok(error instanceof ProjectError);
    assert.match(error.message, /tests\.yaml/);
  });
});

describe("compileAssistant", () => {
  it("resolves each action through the description into a runtime action", async (t) => {
    const root = await projectWith(t);
    const compiled = compileAssistant(await loadProject(root), "stock_checker");
    assert.equal(compiled.business, "Harbour Bakery");
    assert.equal(compiled.timezone, "Australia/Sydney");
    assert.equal(compiled.assistant, "stock_checker");
    assert.equal(compiled.name, "Stock checker");
    assert.match(compiled.revision, /^[0-9a-f]{12}$/);

    const [action] = compiled.actions;
    assert.ok(action);
    assert.equal(action.id, "stock.list_counts");
    assert.equal(action.toolName, "stock_list_counts");
    assert.equal(action.effect, "read");
    assert.equal(action.method, "GET");
    assert.equal(action.path, "/counts");
    assert.equal(action.baseUrl, "https://stock.example.com");
    assert.deepEqual(action.auth, { type: "bearer", env: "STOCK_API_TOKEN" });
    assert.deepEqual(action.params.map((param) => [param.name, param.in, param.required]), [["siteId", "query", true], ["day", "query", true]]);
    assert.equal(action.scopeParam, "siteId");
    assert.deepEqual(action.response, { items: "items", scopeField: "siteId", fields: ["siteId", "count", "submittedAt"] });
    assert.equal(action.description, "List stock counts for one site on one day");
  });

  it("refuses an action from a system that is not in the project", async (t) => {
    const root = await projectWith(t, { "assistants/stock_checker/assistant.yaml": assistantWith("cellar.list_counts") });
    const error = await compileError(root);
    assert.match(error.message, /cellar/);
    assert.ok(error.hint);
  });

  it("refuses an action the system does not define", async (t) => {
    const root = await projectWith(t, { "assistants/stock_checker/assistant.yaml": assistantWith("stock.delete_everything") });
    const error = await compileError(root);
    assert.match(error.message, /delete_everything/);
  });

  it("refuses two actions that would give the same tool name", async (t) => {
    const root = await projectWith(t, {
      "systems/stock_list.yaml": [
        "spec: stock.openapi.json",
        "baseUrl: https://stock.example.com",
        "auth: { type: none }",
        "actions:",
        "  counts:",
        "    operation: listCounts",
        "    effect: read",
        "    response: { items: items }",
        ""
      ].join("\n"),
      "assistants/stock_checker/assistant.yaml": assistantWith("stock.list_counts, stock_list.counts")
    });
    const error = await compileError(root);
    assert.match(error.message, /stock_list_counts/);
  });

  it("refuses effect read on a PUT, and a POST read unless allowReadViaPost is set", async (t) => {
    const put = await projectWith(t, {
      "systems/stock.yaml": systemWith("  set_price:\n    operation: setPrice\n    effect: read\n"),
      "assistants/stock_checker/assistant.yaml": assistantWith("stock.set_price")
    });
    assert.match((await compileError(put)).message, /read/);

    const spec = JSON.stringify({
      openapi: "3.1.0",
      info: { title: "Synthetic", version: "1" },
      servers: [{ url: "https://search.example.com" }],
      paths: {
        "/search": {
          post: {
            operationId: "searchCounts",
            requestBody: { content: { "application/json": { schema: { type: "object", properties: { siteId: { type: "string" } } } } } },
            responses: { 200: { content: { "application/json": { schema: { type: "object", properties: { items: { type: "array", items: { type: "object", properties: { siteId: { type: "string" } } } } } } } } } }
          }
        }
      }
    });
    const searchSystem = (allow: string) => [
      "spec: search.openapi.json",
      "baseUrl: https://search.example.com",
      "auth: { type: none }",
      "actions:",
      "  search_counts:",
      "    operation: searchCounts",
      "    effect: read",
      allow,
      ""
    ].join("\n");
    const refused = await projectWith(t, {
      "systems/stock.yaml": searchSystem(""),
      "systems/stock.openapi.json": null,
      "systems/search.openapi.json": spec,
      "assistants/stock_checker/assistant.yaml": assistantWith("stock.search_counts")
    });
    assert.match((await compileError(refused)).message, /allowReadViaPost/);

    const allowed = await projectWith(t, {
      "systems/stock.yaml": searchSystem("    allowReadViaPost: true"),
      "systems/stock.openapi.json": null,
      "systems/search.openapi.json": spec,
      "assistants/stock_checker/assistant.yaml": assistantWith("stock.search_counts")
    });
    const compiled = compileAssistant(await loadProject(allowed), "stock_checker");
    assert.equal(compiled.actions[0]?.method, "POST");
  });

  it("refuses an action with no effect", async (t) => {
    const root = await projectWith(t, {
      "systems/stock.yaml": systemWith("  list_counts:\n    operation: listCounts\n"),
      "assistants/stock_checker/assistant.yaml": assistantWith("stock.list_counts")
    });
    assert.match((await compileError(root)).message, /effect/);
  });

  it("refuses a scopeParam that is not one of the inputs", async (t) => {
    const root = await projectWith(t, {
      "systems/stock.yaml": systemWith("  list_counts:\n    operation: listCounts\n    effect: read\n    scopeParam: region\n"),
      "assistants/stock_checker/assistant.yaml": assistantWith("stock.list_counts")
    });
    assert.match((await compileError(root)).message, /scopeParam/);
  });

  it("refuses an inputs list that leaves out a required input", async (t) => {
    const root = await projectWith(t, {
      "systems/stock.yaml": systemWith("  list_counts:\n    operation: listCounts\n    effect: read\n    inputs: [day]\n"),
      "assistants/stock_checker/assistant.yaml": assistantWith("stock.list_counts")
    });
    assert.match((await compileError(root)).message, /siteId/);
  });

  it("refuses a response scopeField that is not in the rows", async (t) => {
    const root = await projectWith(t, {
      "systems/stock.yaml": systemWith("  list_counts:\n    operation: listCounts\n    effect: read\n    response: { items: items, scopeField: region }\n"),
      "assistants/stock_checker/assistant.yaml": assistantWith("stock.list_counts")
    });
    assert.match((await compileError(root)).message, /region/);
  });

  it("changes the revision when instructions change, and not when tests change", async (t) => {
    const root = await projectWith(t);
    const before = compileAssistant(await loadProject(root), "stock_checker").revision;

    await writeFiles(root, { "assistants/stock_checker/tests.yaml": "tests:\n  - name: Maria\n    as: maria\n    ask: Hi\n    expect: { denied: false }\n" });
    assert.equal(compileAssistant(await loadProject(root), "stock_checker").revision, before);

    await writeFiles(root, { "assistants/stock_checker/instructions.md": "# Changed\n" });
    assert.notEqual(compileAssistant(await loadProject(root), "stock_checker").revision, before);
  });
});

function systemWith(actions: string): string {
  return [
    "spec: stock.openapi.json",
    "baseUrl: https://stock.example.com",
    "auth: { type: bearer, env: STOCK_API_TOKEN }",
    "actions:",
    actions.replace(/\n$/, ""),
    ""
  ].join("\n");
}
