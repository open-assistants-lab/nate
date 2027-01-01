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
  const { suggestions: [only] } = await connectSystem(root, { id: "shop", specText, auth: { type: "none" }, scopeParam: "siteId", writes: ["setPrice"], operations: ["listCounts"] });
  const text = YAML.parse(await readFile(join(root, "systems/shop.yaml"), "utf8"));
  assert.equal(text.actions.set_price.preview, undefined, "the engineer decides");
  const offered = YAML.parse(only!.yaml);
  assert.deepEqual(Object.keys(offered), ["get_price", "set_price"]);
  text.actions.get_price = offered.get_price;
  text.actions.set_price.preview = offered.set_price.preview;
  await writeFile(join(root, "systems/shop.yaml"), YAML.stringify(text));
  const { actions } = compileAssistant(await loadProject(root), "stock_checker");
  assert.equal(actions.find((a) => a.id === "shop.get_price")?.hidden, true);
  assert.equal(offered.get_price.scopeParam, "siteId");
});
