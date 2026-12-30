import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ProjectError } from "../../../src/core/errors.ts";
import { listOperations, parseOpenApi } from "../../../src/core/openapi.ts";
import { readFixture } from "./support.ts";

function operationByKey(text: string, key: string) {
  const op = listOperations(parseOpenApi(text)).find((candidate) => candidate.key === key);
  assert.ok(op, `expected an operation keyed ${key}`);
  return op;
}

function doc(paths: unknown, components: unknown = {}, version = "3.1.0"): string {
  return JSON.stringify({
    openapi: version,
    info: { title: "Synthetic", version: "1" },
    servers: [{ url: "https://api.example.com" }],
    paths,
    components
  });
}

describe("parseOpenApi", () => {
  it("reads JSON and YAML descriptions and reports the version and servers", () => {
    const json = parseOpenApi(doc({}));
    assert.equal(json.version, "3.1");
    assert.deepEqual(json.servers, ["https://api.example.com"]);

    const yamlText = [
      "openapi: 3.0.3",
      "info: {title: Synthetic, version: '1'}",
      "servers:",
      "  - url: https://yaml.example.com",
      "paths: {}",
      ""
    ].join("\n");
    const yaml = parseOpenApi(yamlText);
    assert.equal(yaml.version, "3.0");
    assert.deepEqual(yaml.servers, ["https://yaml.example.com"]);
  });

  it("refuses Swagger 2 and says to convert it", () => {
    const error = (() => {
      try {
        parseOpenApi(JSON.stringify({ swagger: "2.0", info: {}, paths: {} }));
      } catch (caught) {
        return caught;
      }
      return undefined;
    })();
    assert.ok(error instanceof ProjectError);
    assert.match(error.message, /Swagger 2/);
    assert.match(error.message, /OpenAPI 3/);
    assert.ok(error.hint);
  });

  it("refuses text that is neither JSON nor YAML", () => {
    assert.throws(() => parseOpenApi("openapi: [unclosed"), ProjectError);
  });
});

describe("listOperations on the stock fixture", () => {
  it("lists the three operations with keys, methods and paths", async () => {
    const ops = listOperations(parseOpenApi(await readFixture("stock.openapi.json")));
    assert.deepEqual(
      ops.map((op) => [op.key, op.method, op.path]),
      [
        ["listCounts", "GET", "/counts"],
        ["listSites", "GET", "/sites"],
        ["setPrice", "PUT", "/sites/{siteId}/prices/{itemId}"]
      ]
    );
    assert.equal(ops.every((op) => op.unsupported === undefined), true);
  });

  it("gives query inputs and merges path-level parameters with the operation's", async () => {
    const text = await readFixture("stock.openapi.json");
    const counts = operationByKey(text, "listCounts");
    assert.deepEqual(
      counts.params.map((param) => [param.name, param.in, param.required]),
      [["siteId", "query", true], ["day", "query", true]]
    );
    assert.equal(counts.params[1]?.schema.format, "date");

    const price = operationByKey(text, "setPrice");
    assert.deepEqual(
      price.params.map((param) => [param.name, param.in, param.required]),
      [["siteId", "path", true], ["itemId", "path", true], ["price", "body", true], ["cost", "body", false]]
    );
  });

  it("inlines the response schema, resolving its $ref", async () => {
    const counts = operationByKey(await readFixture("stock.openapi.json"), "listCounts");
    const row = (counts.responseSchema as { properties: { items: { items: { properties: object } } } })
      .properties.items.items.properties;
    assert.deepEqual(Object.keys(row), ["siteId", "siteName", "item", "count", "submittedAt", "cost"]);
  });
});

describe("parameters and bodies", () => {
  it("uses an operation's own key and METHOD path when there is no operationId", () => {
    const text = doc({ "/counts": { get: { responses: {} } } });
    assert.equal(operationByKey(text, "GET /counts").summary, "");
  });

  it("resolves $ref parameters and request bodies", () => {
    const text = doc(
      {
        "/things": {
          post: {
            operationId: "makeThing",
            parameters: [{ $ref: "#/components/parameters/Region" }],
            requestBody: { $ref: "#/components/requestBodies/Thing" }
          }
        }
      },
      {
        parameters: { Region: { name: "region", in: "query", required: true, schema: { type: "string" } } },
        requestBodies: {
          Thing: {
            required: true,
            content: { "application/json": { schema: { type: "object", required: ["name"], properties: { name: { type: "string" } } } } }
          }
        }
      }
    );
    const op = operationByKey(text, "makeThing");
    assert.deepEqual(op.params.map((param) => [param.name, param.in, param.required]), [["region", "query", true], ["name", "body", true]]);
  });

  it("flattens allOf object members into body inputs", () => {
    const text = doc(
      {
        "/notes": {
          post: {
            operationId: "addNote",
            requestBody: {
              content: {
                "application/json": {
                  schema: {
                    allOf: [
                      { $ref: "#/components/schemas/Base" },
                      { type: "object", required: ["note"], properties: { note: { type: "string" } } }
                    ]
                  }
                }
              }
            }
          }
        }
      },
      { schemas: { Base: { type: "object", required: ["siteId"], properties: { siteId: { type: "string" } } } } }
    );
    const op = operationByKey(text, "addNote");
    assert.equal(op.unsupported, undefined);
    assert.deepEqual(op.params.map((param) => [param.name, param.required]), [["siteId", true], ["note", true]]);
  });

  it("marks a non-JSON request body as unsupported with a reason", () => {
    const text = doc({
      "/upload": {
        post: {
          operationId: "upload",
          requestBody: { content: { "multipart/form-data": { schema: { type: "object", properties: { file: { type: "string" } } } } } }
        }
      }
    });
    const op = operationByKey(text, "upload");
    assert.match(op.unsupported ?? "", /multipart\/form-data/);
    assert.ok(op.warnings.length > 0);
  });

  it("marks a body that is not an object as unsupported", () => {
    const text = doc({
      "/ids": { post: { operationId: "addIds", requestBody: { content: { "application/json": { schema: { type: "array", items: { type: "string" } } } } } } }
    });
    assert.match(operationByKey(text, "addIds").unsupported ?? "", /not a JSON object/);
  });

  it("marks an operation unsupported when one input name is used in two places", () => {
    const text = doc({
      "/counts": {
        post: {
          operationId: "clash",
          parameters: [{ name: "day", in: "query", required: false, schema: { type: "string" } }],
          requestBody: { content: { "application/json": { schema: { type: "object", properties: { day: { type: "string" } } } } } }
        }
      }
    });
    assert.match(operationByKey(text, "clash").unsupported ?? "", /"day"/);
  });

  it("treats a required cookie as unsupported and drops an optional one with a warning", () => {
    const text = doc({
      "/a": { get: { operationId: "requiredCookie", parameters: [{ name: "session", in: "cookie", required: true, schema: { type: "string" } }] } },
      "/b": { get: { operationId: "optionalCookie", parameters: [{ name: "theme", in: "cookie", required: false, schema: { type: "string" } }] } }
    });
    assert.match(operationByKey(text, "requiredCookie").unsupported ?? "", /session/);
    const optional = operationByKey(text, "optionalCookie");
    assert.equal(optional.unsupported, undefined);
    assert.deepEqual(optional.params, []);
    assert.ok(optional.warnings.some((warning) => warning.includes("theme")));
  });

  it("ignores Authorization, Accept and Content-Type header parameters with a warning", () => {
    const text = doc({
      "/a": {
        get: {
          operationId: "headers",
          parameters: [
            { name: "Authorization", in: "header", required: true, schema: { type: "string" } },
            { name: "X-Trace", in: "header", required: false, schema: { type: "string" } }
          ]
        }
      }
    });
    const op = operationByKey(text, "headers");
    assert.deepEqual(op.params.map((param) => param.name), ["X-Trace"]);
    assert.ok(op.warnings.some((warning) => warning.includes("Authorization")));
  });
});

describe("schemas", () => {
  it("cuts a recursive schema with {} and a warning instead of looping", () => {
    const text = doc(
      {
        "/trees": {
          get: {
            operationId: "getTree",
            responses: { 200: { content: { "application/json": { schema: { $ref: "#/components/schemas/Node" } } } } }
          }
        }
      },
      {
        schemas: {
          Node: { type: "object", properties: { name: { type: "string" }, child: { $ref: "#/components/schemas/Node" } } }
        }
      }
    );
    const op = operationByKey(text, "getTree");
    const schema = op.responseSchema as { properties: { child: unknown } };
    assert.deepEqual(schema.properties.child, {});
    assert.ok(op.warnings.some((warning) => warning.includes("Node")));
  });

  it("converts OpenAPI 3.0 nullable and boolean exclusiveMinimum", () => {
    const text = doc(
      {
        "/a": {
          get: {
            operationId: "nullables",
            responses: {
              200: {
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        note: { type: "string", nullable: true },
                        count: { type: "integer", minimum: 1, exclusiveMinimum: true }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      },
      {},
      "3.0.3"
    );
    const props = (operationByKey(text, "nullables").responseSchema as { properties: Record<string, unknown> }).properties;
    assert.deepEqual(props.note, { type: ["string", "null"] });
    assert.deepEqual(props.count, { type: "integer", exclusiveMinimum: 1 });
  });

  it("refuses an external $ref", () => {
    const text = doc({
      "/a": { get: { operationId: "external", responses: { 200: { content: { "application/json": { schema: { $ref: "./other.json#/Thing" } } } } } } }
    });
    assert.throws(() => listOperations(parseOpenApi(text)), (error: unknown) => error instanceof ProjectError && /external/.test(error.message));
  });

  it("refuses two operations with the same operationId", () => {
    const text = doc({
      "/a": { get: { operationId: "same" } },
      "/b": { get: { operationId: "same" } }
    });
    assert.throws(() => listOperations(parseOpenApi(text)), (error: unknown) => error instanceof ProjectError && /same/.test(error.message));
  });
});
