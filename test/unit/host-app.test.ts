/** A business application that keeps its own access rules: it must be told who is asking, and its answer stands. */
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { describeAccess } from "../../src/eve/app-support.ts";
import { ReceiptLog, accessFingerprint, createGuard, parsePeople, type CompiledAction, type CompiledAssistant } from "../../src/runtime/index.ts";

const PEOPLE = `people:
  maria: { name: Maria, ids: { hub: u-maria }, grants: [{ action: hub.list, scopes: "*" }, { action: hub.act, scopes: "*", mode: direct }] }
  sam: { name: Sam, ids: { hub: u-sam }, grants: [{ action: hub.list, scopes: "*" }] }
  alex: { name: Alex, grants: [{ action: hub.list, scopes: "*" }] }
`;
async function setup(t: TestContext) {
  const seen: { headers: IncomingMessage["headers"]; body: string }[] = [];
  const access: Record<string, string[]> = { "u-maria": ["north", "harbour"], "u-sam": ["harbour"] };
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen.push({ headers: req.headers, body });
    const mine = access[String(req.headers["x-user-id"])];
    if (mine === undefined) return void res.writeHead(403).end("{}");
    const rows = mine.map((store) => ({ store, lines: 3 }));
    const limit = (JSON.parse(body || "{}") as { limit?: number }).limit ?? 20;
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ rows: rows.slice(0, limit), total: rows.length }));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base: CompiledAction = {
    id: "hub.list", toolName: "hub_list", system: "hub", description: "List", effect: "read", method: "POST", path: "/list",
    baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`, auth: { type: "header", header: "X-Secret", env: "HUB" }, person: { header: "X-User-Id", id: "hub" },
    params: [{ name: "limit", in: "body", required: false, schema: { type: "integer" } }, { name: "x-user-id", in: "header", required: false, schema: { type: "string" } }],
    response: { items: "rows", complete: { field: "total", countsRows: true } },
  };
  const config: CompiledAssistant = { business: "b", timezone: "UTC", assistant: "a", name: "A", revision: "r", actions: [base, { ...base, id: "hub.act", toolName: "hub_act", effect: "write" }] };
  const guard = createGuard({ config, loadPeople: async () => parsePeople(PEOPLE), receipts: new ReceiptLog(join(await mkdtemp(join(tmpdir(), "nate-host-")), "r.jsonl")), env: { HUB: "s3cret" } });
  let n = 0;
  return { seen, access, config, run: (personId: string, input: object = {}, actionId = "hub.list") => guard.run({ personId, actionId, input, session: "s", call: `c${++n}`, confirmed: false }) };
}

test("the application is told who is asking, and each person gets what it gives them", async (t) => {
  const s = await setup(t);
  assert.deepEqual(await s.run("maria"), { status: "ok", data: { items: [{ store: "north", lines: 3 }, { store: "harbour", lines: 3 }], coverage: "complete", shows: "only what this person may see" } });
  assert.deepEqual(await s.run("sam"), { status: "ok", data: { items: [{ store: "harbour", lines: 3 }], coverage: "complete", shows: "only what this person may see" } });
  assert.deepEqual(s.seen.map((r) => r.headers["x-user-id"]), ["u-maria", "u-sam"]);
});

test("no input can change who is asking", async (t) => {
  const s = await setup(t);
  await s.run("sam", { "x-user-id": "u-maria" });
  assert.equal(s.seen[0]!.headers["x-user-id"], "u-sam");
});

test("someone the application cannot identify is refused before anything is sent", async (t) => {
  const s = await setup(t);
  const result = await s.run("alex");
  assert.equal(result.status, "denied");
  assert.match(JSON.stringify(result), /hub id/);
  assert.equal(s.seen.length, 0);
});

test("access removed in the application itself stops the next request, and says so plainly", async (t) => {
  const s = await setup(t);
  delete s.access["u-sam"];
  const result = await s.run("sam");
  assert.equal(result.status, "failed");
  assert.match(JSON.stringify(result), /does not allow this person/);
});

test("a change also carries the person", async (t) => {
  const s = await setup(t);
  assert.equal((await s.run("maria", {}, "hub.act")).status, "ok");
  assert.equal(s.seen[0]!.headers["x-user-id"], "u-maria");
});

test("a total larger than the rows received means the list is incomplete", async (t) => {
  const s = await setup(t);
  assert.match(JSON.stringify(await s.run("maria", { limit: 1 })), /"coverage":"incomplete"/);
  assert.doesNotMatch(JSON.stringify(await s.run("maria", { limit: 1 })), /total/);
});

test("ids are unique, safe and part of a person's access", () => {
  assert.throws(() => parsePeople("people:\n  a: { name: A, ids: { hub: x } }\n  b: { name: B, ids: { hub: x } }\n"), /people\.b\.ids\.hub.*people\.a/s);
  assert.throws(() => parsePeople('people:\n  a: { name: A, ids: { hub: "x\\r\\nX-Admin: 1" } }\n'), /ids\.hub/);
  assert.throws(() => parsePeople("people:\n  a: { name: A, ids: { hub: 7 } }\n"), /ids\.hub/);
  const [one, two] = ["x", "y"].map((id) => accessFingerprint(parsePeople(`people:\n  a: { name: A, ids: { hub: ${id} }, grants: [] }\n`).a!));
  assert.notEqual(one, two);
});

test("the model is told what this person can do here, and nothing about anyone else", async (t) => {
  const { config } = await setup(t);
  const people = parsePeople(PEOPLE);
  const sam = describeAccess(config, people.sam!);
  assert.match(sam, /hub_list/);
  assert.doesNotMatch(sam, /hub_act|Maria|u-/);
  assert.match(describeAccess(config, { id: "n", name: "N", grants: [{ action: "hub.act", scopes: ["north"] }] }), /hub_act \(north only, asks to confirm\)/);
  assert.match(describeAccess(config, { id: "n", name: "N", grants: [] }), /nothing/);
});

test("a list the application has already cut to one person's access says so, in the same words for everyone", async (t) => {
  const s = await setup(t);
  const said = async (who: string) => ((await s.run(who)) as { data: { shows?: string } }).data.shows;
  assert.match(String(await said("sam")), /only what this person may see/);
  assert.equal(await said("sam"), await said("maria"));
});
