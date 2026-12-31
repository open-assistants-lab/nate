import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { connectSystem } from "../../../src/core/connect.ts";
import { ProjectError } from "../../../src/core/errors.ts";
import { compileAssistant, loadProject } from "../../../src/core/project.ts";
import { makeTempDir, NATE_YAML_TEXT, readFixture, removeTempDir, writeFiles } from "./support.ts";

const bearer = { type: "bearer", env: "STOCK_API_TOKEN" } as const;

async function emptyProject(t: { after(fn: () => unknown): void }): Promise<string> {
  const root = await makeTempDir();
  t.after(() => removeTempDir(root));
  await writeFiles(root, { "nate.yaml": NATE_YAML_TEXT });
  return root;
}

function specWith(paths: unknown, servers: unknown = [{ url: "https://api.example.com" }]): string {
  return JSON.stringify({ openapi: "3.1.0", info: { title: "Synthetic", version: "1" }, servers, paths });
}

describe("connectSystem", () => {
  it("adds GET operations as reads, adds named writes, and saves the pinned spec", async (t) => {
    const root = await emptyProject(t);
    const specText = await readFixture("stock.openapi.json");
    const result = await connectSystem(root, {
      id: "stock",
      specText,
      auth: bearer,
      description: "Stock counts and prices",
      scopeParam: "siteId",
      writes: ["setPrice"]
    });

    assert.equal(result.file, "systems/stock.yaml");
    assert.deepEqual(result.added, [
      { action: "list_counts", effect: "read" },
      { action: "list_sites", effect: "read" },
      { action: "set_price", effect: "write" }
    ]);
    assert.deepEqual(result.skipped, []);
    assert.equal(await readFile(join(root, "systems", "stock.openapi.json"), "utf8"), specText);
  });

  it("writes a system file that loads, and whose actions compile for an assistant", async (t) => {
    const root = await emptyProject(t);
    await connectSystem(root, {
      id: "stock",
      specText: await readFixture("stock.openapi.json"),
      baseUrl: "https://stock.example.com",
      auth: bearer,
      scopeParam: "siteId",
      writes: ["setPrice"]
    });
    await writeFiles(root, {
      "people.yaml": "people: {}\n",
      "assistants/stock_checker/assistant.yaml": "name: Stock checker\npurpose: Tell managers what was counted.\nactions: [stock.list_counts, stock.set_price]\n",
      "assistants/stock_checker/instructions.md": "# Stock checker\n",
      "assistants/stock_checker/tests.yaml": "tests: []\n"
    });
    const compiled = compileAssistant(await loadProject(root), "stock_checker");
    const byId = Object.fromEntries(compiled.actions.map((action) => [action.id, action]));
    assert.equal(byId["stock.list_counts"]?.scopeParam, "siteId");
    assert.deepEqual(byId["stock.list_counts"]?.response, {
      items: "items",
      scopeField: "siteId",
      fields: ["siteId", "siteName", "item", "count", "submittedAt", "cost"]
    });
    assert.equal(byId["stock.set_price"]?.method, "PUT");
    assert.equal(byId["stock.set_price"]?.path, "/sites/{siteId}/prices/{itemId}");
  });

  it("lists a write that was not named as skipped, with the reason to name it", async (t) => {
    const root = await emptyProject(t);
    const result = await connectSystem(root, { id: "stock", specText: await readFixture("stock.openapi.json"), auth: bearer });
    assert.deepEqual(result.added.map((added) => added.action), ["list_counts", "list_sites"]);
    assert.deepEqual(result.skipped, [
      { operation: "setPrice", reason: "write: name it explicitly to include it, or as a read if it only searches" }
    ]);
  });

  it("connects only the named GET operations when operations is given", async (t) => {
    const root = await emptyProject(t);
    const result = await connectSystem(root, {
      id: "stock",
      specText: await readFixture("stock.openapi.json"),
      auth: bearer,
      operations: ["listCounts"]
    });
    assert.deepEqual(result.added.map((added) => added.action), ["list_counts"]);
    assert.ok(result.skipped.some((skip) => skip.operation === "listSites" && /not in operations/.test(skip.reason)));
  });

  it("refuses to overwrite an existing system and leaves its file alone", async (t) => {
    const root = await emptyProject(t);
    await writeFiles(root, { "systems/stock.yaml": "keep me\n" });
    await assert.rejects(
      connectSystem(root, { id: "stock", specText: await readFixture("stock.openapi.json"), auth: bearer }),
      (error: unknown) => error instanceof ProjectError && /already exists/.test(error.message)
    );
    assert.equal(await readFile(join(root, "systems", "stock.yaml"), "utf8"), "keep me\n");
  });

  it("takes the base URL from the first absolute server, and an explicit baseUrl wins", async (t) => {
    const root = await emptyProject(t);
    const relativeFirst = specWith({}, [{ url: "/api" }, { url: "https://first.example.com" }, { url: "https://second.example.com" }]);
    await connectSystem(root, { id: "first", specText: relativeFirst, auth: { type: "none" } });
    assert.match(await readFile(join(root, "systems", "first.yaml"), "utf8"), /baseUrl: https:\/\/first\.example\.com/);

    await connectSystem(root, { id: "second", specText: relativeFirst, baseUrl: "https://override.example.com", auth: { type: "none" } });
    assert.match(await readFile(join(root, "systems", "second.yaml"), "utf8"), /baseUrl: https:\/\/override\.example\.com/);
  });

  it("says to pass a baseUrl when the description lists no absolute server", async (t) => {
    const root = await emptyProject(t);
    await assert.rejects(
      connectSystem(root, { id: "stock", specText: specWith({}, [{ url: "/api" }]), auth: { type: "none" } }),
      (error: unknown) => error instanceof ProjectError && /baseUrl/.test(error.message) && error.hint !== undefined
    );
  });

  it("names the operation to write when it does not exist, or is a GET", async (t) => {
    const root = await emptyProject(t);
    const specText = await readFixture("stock.openapi.json");
    await assert.rejects(
      connectSystem(root, { id: "stock", specText, auth: bearer, writes: ["deleteEverything"] }),
      (error: unknown) => error instanceof ProjectError && /deleteEverything/.test(error.message)
    );
    await assert.rejects(
      connectSystem(root, { id: "stock", specText, auth: bearer, writes: ["listCounts"] }),
      (error: unknown) => error instanceof ProjectError && /GET/.test(error.message)
    );
  });

  it("skips an unsupported operation with its reason, and refuses one that is named", async (t) => {
    const root = await emptyProject(t);
    const specText = specWith({
      "/upload": {
        post: {
          operationId: "upload",
          requestBody: { content: { "multipart/form-data": { schema: { type: "object" } } } },
          responses: {}
        }
      }
    });
    const result = await connectSystem(root, { id: "files", specText, auth: { type: "none" } });
    assert.deepEqual(result.added, []);
    assert.match(result.skipped[0]?.reason ?? "", /multipart\/form-data/);

    await assert.rejects(
      connectSystem(root, { id: "uploads", specText, auth: { type: "none" }, writes: ["upload"] }),
      (error: unknown) => error instanceof ProjectError && /upload/.test(error.message)
    );
  });

  it("gives action ids that stay unique and deterministic", async (t) => {
    const root = await emptyProject(t);
    const specText = specWith({
      "/a": { get: { operationId: "listCounts", responses: {} } },
      "/b": { get: { operationId: "list_counts", responses: {} } },
      "/c": { get: { responses: {} } }
    });
    const result = await connectSystem(root, { id: "stock", specText, auth: { type: "none" } });
    assert.deepEqual(result.added.map((added) => added.action), ["list_counts", "list_counts_2", "get_c"]);
  });

  it("suggests the row array, fields and scope field from the response schema", async (t) => {
    const root = await emptyProject(t);
    await connectSystem(root, { id: "stock", specText: await readFixture("stock.openapi.json"), baseUrl: "https://stock.example.com", auth: bearer, scopeParam: "siteId" });
    const yaml = await readFile(join(root, "systems", "stock.yaml"), "utf8");
    assert.match(yaml, /list_sites:\n[\s\S]*response:\n\s+items: ""\n\s+fields:\n\s+- siteId\n\s+- name/);
  });

  it("warns that an action with no scope can only be used with scopes \"*\"", async (t) => {
    const root = await emptyProject(t);
    const result = await connectSystem(root, { id: "stock", specText: await readFixture("stock.openapi.json"), auth: bearer, scopeParam: "siteId" });
    assert.ok(result.warnings.some((warning) => warning.includes("list_sites") && warning.includes('scopes: "*"')));
    assert.equal(result.warnings.some((warning) => warning.includes("list_counts")), false);
  });

  it("suggests response.success for a change whose reply has a boolean success or ok, and response.complete for a list whose reply says more follow", async (t) => {
    const root = await emptyProject(t);
    const specText = specWith({
      "/lots": {
        get: {
          operationId: "listLots",
          responses: { "200": { content: { "application/json": { schema: { type: "object", properties: { lots: { type: "array", items: { type: "object", properties: { lotId: { type: "string" } } } }, hasMore: { type: "boolean" } } } } } } }
        }
      },
      "/pages": {
        get: {
          operationId: "listPages",
          responses: { "200": { content: { "application/json": { schema: { type: "object", properties: { pages: { type: "array", items: { type: "object", properties: { pageId: { type: "string" } } } }, nextCursor: { type: ["string", "null"] } } } } } } }
        }
      },
      "/orders/{orderId}/cancel": {
        post: {
          operationId: "cancelOrder",
          parameters: [{ name: "orderId", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { content: { "application/json": { schema: { type: "object", properties: { ok: { type: "boolean" } } } } } } }
        }
      }
    });
    const result = await connectSystem(root, { id: "stock", specText, baseUrl: "https://stock.example.com", auth: bearer, writes: ["POST /orders/{orderId}/cancel"] });
    assert.ok(result.warnings.some((warning) => warning.includes("cancel_order") && warning.includes('response.success: { field: "ok", equals: true }')));
    assert.ok(result.warnings.some((warning) => warning.includes("list_lots") && warning.includes('response.complete: { field: "hasMore", equals: false }')));
    assert.ok(result.warnings.some((warning) => warning.includes("list_pages") && warning.includes('response.complete: { field: "nextCursor", equals: null }')));
  });

  it("refuses an id that is not a valid name and a folder that is not a project", async (t) => {
    const root = await emptyProject(t);
    await assert.rejects(connectSystem(root, { id: "Stock", specText: "{}", auth: { type: "none" } }), ProjectError);
    const bare = await makeTempDir();
    t.after(() => removeTempDir(bare));
    await assert.rejects(
      connectSystem(bare, { id: "stock", specText: await readFixture("stock.openapi.json"), auth: bearer }),
      (error: unknown) => error instanceof ProjectError && /nate\.yaml/.test(error.message)
    );
  });

  it("saves a YAML description with a .yaml spec name", async (t) => {
    const root = await emptyProject(t);
    const yamlSpec = [
      "openapi: 3.0.3",
      "info: {title: Synthetic, version: '1'}",
      "servers: [{url: 'https://yaml.example.com'}]",
      "paths:",
      "  /sites:",
      "    get: {operationId: listSites, responses: {'200': {description: ok}}}",
      ""
    ].join("\n");
    await connectSystem(root, { id: "sites", specText: yamlSpec, auth: { type: "none" } });
    assert.equal(await readFile(join(root, "systems", "sites.openapi.yaml"), "utf8"), yamlSpec);
    assert.match(await readFile(join(root, "systems", "sites.yaml"), "utf8"), /spec: sites\.openapi\.yaml/);

    await writeFiles(root, { "people.yaml": "people: {}\n" });
    const project = await loadProject(root);
    assert.equal(project.systems.sites?.spec.version, "3.0");
    assert.equal(project.systems.sites?.spec.servers[0], "https://yaml.example.com");
  });
});

describe("connectSystem: an application that keeps its own access rules", () => {
  const spec = specWith({ "/tools/list": { post: { operationId: "listThings", summary: "List", requestBody: { content: { "application/json": { schema: { type: "object", properties: { limit: { type: "integer" } } } } } }, responses: { 200: { description: "ok" } } } } });

  it("connects a POST search as a read only when it is named as one, and records who is asking", async (t) => {
    const root = await emptyProject(t);
    const result = await connectSystem(root, { id: "hub", specText: spec, auth: bearer, reads: ["listThings"], person: { header: "X-User-Id", id: "hub" } });
    assert.deepEqual(result.added, [{ action: "list_things", effect: "read" }]);
    await writeFiles(root, { "people.yaml": "people: {}\n", "assistants/a/assistant.yaml": "name: A\npurpose: B\nactions: [hub.list_things]\n", "assistants/a/instructions.md": "x\n", "assistants/a/tests.yaml": "tests: []\n" });
    const [action] = compileAssistant(await loadProject(root), "a").actions;
    assert.equal(action!.effect, "read");
    assert.deepEqual(action!.person, { header: "X-User-Id", id: "hub" });
  });

  it("refuses one operation named as both a read and a change", async (t) => {
    const root = await emptyProject(t);
    await assert.rejects(connectSystem(root, { id: "hub", specText: spec, auth: bearer, reads: ["listThings"], writes: ["listThings"] }), /both/);
  });

  it("refuses a person header that is also the login header", async (t) => {
    const root = await emptyProject(t);
    await assert.rejects(connectSystem(root, { id: "hub", specText: spec, auth: { type: "header", header: "X-Key", env: "K" }, reads: ["listThings"], person: { header: "x-key", id: "hub" } }), /login/);
  });
});
