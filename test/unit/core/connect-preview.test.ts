/** `connect` offers a preview when the API has a lookup for the record a change is about. */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import YAML from "yaml";
import { compileAssistant, connectSystem, loadProject } from "../../../src/core/index.ts";
import { harbourProject } from "../../support/project.ts";

const roots: string[] = [];
after(() => Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))));
const str = { type: "string" };
const reply = (schema: unknown) => ({ 200: { description: "ok", content: { "application/json": { schema } } } });
const path = (name: string) => ({ name, in: "path", required: true, schema: str });
const body = (properties: unknown) => ({ content: { "application/json": { schema: { type: "object", properties } } } });
const spec = JSON.stringify({
  openapi: "3.0.3", info: { title: "x", version: "1" }, servers: [{ url: "https://x.example.com" }],
  paths: {
    "/bookings": { get: { operationId: "listBookings", responses: reply({ type: "object", properties: { rows: { type: "array", items: { type: "object", properties: { id: str, customerName: str, startsAt: str, status: str } } } } }) } },
    "/bookings/{id}": { patch: { operationId: "moveBooking", parameters: [path("id")], requestBody: body({ startsAt: str }), responses: reply({ type: "object" }) } },
    "/counts/{countId}": { get: { operationId: "getCount", parameters: [path("countId")], responses: reply({ type: "object", properties: { countId: str, shopName: str, status: str } }) } },
    "/counts/{countId}/approve": { post: { operationId: "approveCount", parameters: [path("countId")], responses: reply({ type: "object" }) } },
    "/notes": { post: { operationId: "addNote", requestBody: body({ text: str }), responses: reply({ type: "object" }) } },
  },
});
async function connect(writes: string[], operations?: string[], specText = spec) {
  const root = await mkdtemp(join(tmpdir(), "nate-connect-"));
  roots.push(root);
  await writeFile(join(root, "nate.yaml"), "nate: 1\nbusiness: X\ntimezone: UTC\nmodel: { provider: mock, name: mock }\n");
  return connectSystem(root, { id: "x", specText, auth: { type: "none" }, writes, ...(operations === undefined ? {} : { operations }) });
}

test("a change to one record, looked up in a list", async () => {
  const [only] = (await connect(["moveBooking"])).suggestions;
  assert.equal(only?.action, "move_booking");
  assert.deepEqual(YAML.parse(only!.yaml), { preview: { lookup: "list_bookings", find: { id: "id" }, title: ["customerName"], changes: { "Starts at": { now: "startsAt", after: "startsAt" } } } });
});

test("a change with no values, such as approving, looks at the record above it", async () => {
  const [only] = (await connect(["approveCount"])).suggestions;
  assert.deepEqual(YAML.parse(only!.yaml).preview, { lookup: "get_count", with: { countId: "countId" }, title: ["shopName"], changes: { Status: { now: "status" } } });
  assert.match(only!.note, /becomes/);
});

test("nothing is suggested when there is no record to look at", async () => {
  assert.deepEqual((await connect(["addNote"])).suggestions, []);
});

test("a lookup that was left out is offered with it, and the suggestion works as written", async () => {
  const root = await harbourProject("http://127.0.0.1:1");
  roots.push(root);
  const specText = await readFile(join(root, "systems/shop.openapi.json"), "utf8");
  await rm(join(root, "systems"), { recursive: true });
  const { suggestions: [only], lookups } = await connectSystem(root, { id: "shop", specText, auth: { type: "none" }, scopeParam: "siteId", writes: ["setPrice"], operations: ["listCounts"] });
  const before = await readFile(join(root, "systems/shop.yaml"), "utf8");
  assert.doesNotMatch(before, /preview/, "the engineer decides");
  // Copied as text, the way the command says, so a repeated key would show.
  const indent = (text: string, by: string) => text.split("\n").map((line) => `${by}${line}`).join("\n");
  await writeFile(join(root, "systems/shop.yaml"), `${before.trimEnd().replace("  set_price:\n", `  set_price:\n${indent(only!.yaml, "    ")}\n`)}\n${indent(lookups!, "  ")}\n`);
  const { actions } = compileAssistant(await loadProject(root), "stock_checker");
  const lookup = actions.find((a) => a.id === "shop.get_price");
  assert.equal(lookup?.hidden, true);
  assert.equal(lookup?.scopeParam, "siteId");
});

test("two changes to one record share one lookup with the fields of both", async () => {
  const both = JSON.parse(spec);
  both.paths["/counts/{countId}"].patch = { operationId: "renameCount", parameters: [path("countId")], requestBody: body({ shopName: str, status: str }), responses: reply({ type: "object" }) };
  const { suggestions, lookups } = await connect(["approveCount", "renameCount"], ["listBookings"], JSON.stringify(both));
  assert.equal(suggestions.length, 2);
  assert.deepEqual(Object.keys(YAML.parse(lookups!)), ["get_count"]);
  assert.deepEqual(YAML.parse(lookups!).get_count.response.fields, ["shopName", "status"]);
});

test("secrets are never offered, and two names that read alike both stay", async () => {
  const odd = JSON.parse(spec);
  const fields = { password: str, pinCode: str, shipping: str, startsAt: str, starts_at: str };
  odd.paths["/logins/{id}"] = { get: { operationId: "getLogin", parameters: [path("id")], responses: reply({ type: "object", properties: fields }) }, put: { operationId: "setLogin", parameters: [path("id")], requestBody: body(fields), responses: reply({ type: "object" }) } };
  const [only] = (await connect(["setLogin"], undefined, JSON.stringify(odd))).suggestions;
  assert.deepEqual(Object.keys(YAML.parse(only!.yaml).preview.changes), ["Shipping", "startsAt", "starts_at"]);
});
