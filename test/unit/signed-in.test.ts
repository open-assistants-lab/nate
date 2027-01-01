/** Everyone a host application has signed in, and the engineer's own tools. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ReceiptLog, accessFingerprint, createGuard, mintWebToken, parsePeople, personFor, verifyWebToken, type CodeTool, type CompiledAction } from "../../src/runtime/index.ts";

const PEOPLE = `signedIn:
  from: hub
  grants:
    - { action: hub.list, scopes: "*" }
    - { action: hub.save, scopes: "*", mode: direct }
    - { action: hub.send, scopes: "*" }
    - { action: plain.list, scopes: "*" }
    - { action: own.peek, scopes: "*" }
people:
  maria: { name: Maria, ids: { hub: u1 }, grants: [{ action: plain.list, scopes: "*" }] }
  hub: { name: Not a prefix, grants: [] }
`;
async function setup(t: TestContext, code: Record<string, CodeTool> = {}, reply: { status: number; body: unknown } = { status: 200, body: { rows: 1 } }) {
  const seen: { url: string; who?: string }[] = [];
  const server = createServer((req, res) => { seen.push({ url: req.url!, who: req.headers["x-user"] as string }); res.writeHead(reply.status, { "content-type": "application/json" }).end(JSON.stringify(reply.body)); });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base: CompiledAction = { id: "hub.list", toolName: "list", system: "hub", description: "", effect: "read", method: "POST", path: "/list", baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`, auth: { type: "none" }, person: { header: "X-User", id: "hub" }, params: [], response: { explain: ["errors"] } };
  const { person: _, ...plain } = base;
  const actions: CompiledAction[] = [base, { ...base, id: "hub.save", path: "/save", effect: "write", hidden: true }, { ...base, id: "hub.send", path: "/send", effect: "write" }, { ...plain, id: "plain.list", system: "plain", path: "/plain" },
    { ...plain, id: "own.peek", system: "own", kind: "code", params: [{ name: "id", in: "body", required: false, schema: { type: "string" } }] }];
  let people = PEOPLE;
  const receipts = new ReceiptLog(join(await mkdtemp(join(tmpdir(), "nate-signed-")), "r.jsonl"));
  const guard = createGuard({ config: { business: "b", timezone: "UTC", assistant: "a", name: "A", revision: "r", actions }, loadPeople: async () => parsePeople(people), receipts, env: {}, code });
  let n = 0;
  return { seen, guard, receipts, setPeople: (text: string) => { people = text; }, run: (personId: string, actionId: string, input: object = {}) => guard.run({ personId, actionId, input, session: "s", call: `c${++n}`, confirmed: false }) };
}

test("anyone the application signed in can use what it checks itself, under their own id", async (t) => {
  const s = await setup(t);
  assert.equal((await s.run("hub:u7", "hub.list")).status, "ok");
  assert.deepEqual(s.seen, [{ url: "/list", who: "u7" }]);
  assert.equal((await s.receipts.all())[0]!.person, "hub:u7");
});

test("they cannot use a system that would not tell them apart, even if granted", async (t) => {
  const s = await setup(t);
  assert.match(JSON.stringify(await s.run("hub:u7", "plain.list")), /only for people listed/);
  assert.equal(s.seen.length, 0);
});

test("a listed person keeps exactly their own access, however they sign in", async (t) => {
  const s = await setup(t);
  assert.equal(personFor(parsePeople(PEOPLE), "hub:u1")!.id, "maria");
  assert.equal((await s.run("hub:u1", "hub.list")).status, "denied");
  assert.equal((await s.run("hub:u1", "plain.list")).status, "ok");
});

test("without the setting, or from another application, nobody unlisted gets in", () => {
  const none = parsePeople("people: {}\n");
  for (const id of ["hub:u7", "hub", ":u7", "hub:", "x:y"]) assert.equal(personFor(none, id), undefined, id);
  const people = parsePeople(PEOPLE);
  for (const id of ["shop:u7", "hub:", "hub:a b", "hub:a\nb", "u7", "__proto__", "constructor", "nate.signedIn"]) assert.equal(personFor(people, id), undefined, JSON.stringify(id));
  assert.notEqual(accessFingerprint(personFor(people, "hub:u7")!), accessFingerprint(personFor(people, "hub:u8")!));
});

test("a token cannot pass one kind of person off as the other", () => {
  const secret = "s".repeat(32), assistant = "a";
  const read = (token: string) => verifyWebToken(token, { assistant, secret });
  assert.equal(read(mintWebToken({ person: "maria", assistant, secret })), "maria");
  assert.equal(read(mintWebToken({ person: "maria", from: "hub", assistant, secret })), "hub:maria");
  assert.equal(read(mintWebToken({ person: "hub:u7", assistant, secret })), undefined);
  assert.equal(read(mintWebToken({ person: "u7", from: "Hub:x", assistant, secret })), undefined);
});

test("the engineer's tool runs as the same person, and its business calls are checked and recorded", async (t) => {
  const s = await setup(t, { "own.peek": async (input, ctx) => ({ input, who: ctx.person.ids.hub, list: await ctx.call("hub.list", {}), save: await ctx.call("hub.save", {}), send: await ctx.call("hub.send", {}), plain: await ctx.call("plain.list", {}) }) });
  const result = await s.run("hub:u7", "own.peek", { id: "x" }) as { status: string; data: Record<string, { status: string }> };
  assert.equal(result.status, "ok");
  assert.equal(result.data.who, "u7");
  assert.deepEqual([result.data.list!.status, result.data.save!.status, result.data.send!.status, result.data.plain!.status], ["ok", "ok", "denied", "denied"]);
  assert.deepEqual(s.seen.map((r) => [r.url, r.who]), [["/list", "u7"], ["/save", "u7"]]);
  assert.equal((await s.receipts.all()).filter((r) => r.action === "own.peek").length, 1);
});

test("a tool needs a grant, checked inputs, and never leaks its error", async (t) => {
  const log = t.mock.method(console, "error", () => undefined);
  const s = await setup(t, { "own.peek": async () => { throw new Error("password=hunter2"); } });
  assert.doesNotMatch(JSON.stringify(await s.run("hub:u7", "own.peek")), /hunter2/);
  assert.equal(log.mock.callCount(), 1);
  assert.equal((await s.run("hub:u7", "own.peek", { other: 1 })).status, "denied");
  assert.equal((await s.run("maria", "own.peek")).status, "denied");
});

test("a refusal explains itself only through the fields the engineer named", async (t) => {
  const s = await setup(t, {}, { status: 400, body: { errors: [{ path: "/x", message: "too long" }], other: "store 12 owes 500" } });
  const result = await s.run("hub:u7", "hub.list");
  assert.match(JSON.stringify(result), /too long/);
  assert.doesNotMatch(JSON.stringify(result), /owes/);
  const down = await setup(t, {}, { status: 500, body: { errors: ["stack trace"] } });
  assert.doesNotMatch(JSON.stringify(await down.run("hub:u7", "hub.list")), /stack/);
});

test("a tool that stops after making a change is unknown, and is not run again until someone has looked", async (t) => {
  t.mock.method(console, "error", () => undefined);
  let runs = 0;
  const s = await setup(t, { "own.peek": async (_input, ctx) => { runs++; await ctx.call("hub.save", {}); throw new Error("later step"); } });
  const first = await s.run("hub:u7", "own.peek", { id: "x" }) as { status: string; receipt: string };
  assert.equal(first.status, "unknown");
  assert.equal((await s.run("hub:u7", "own.peek", { id: "x" })).status, "denied");
  assert.equal(runs, 1);
  assert.equal(s.seen.length, 1);
  await s.guard.resolve(first.receipt, "did_not_happen", "maria");
  assert.equal((await s.run("hub:u7", "own.peek", { id: "x" })).status, "unknown");
  assert.equal(runs, 2);
});

test("a tool that stops after only reading has simply failed, and can be tried again", async (t) => {
  t.mock.method(console, "error", () => undefined);
  const s = await setup(t, { "own.peek": async (_input, ctx) => { await ctx.call("hub.list", {}); await ctx.call("hub.send", {}); throw new Error("x"); } });
  for (let i = 0; i < 2; i++) assert.equal((await s.run("hub:u7", "own.peek")).status, "failed");
});

test("a refusal or an uncertain change inside a tool is not dressed up as success", async (t) => {
  const s = await setup(t, { "own.peek": async (_input, ctx) => ctx.call("plain.list", {}) });
  assert.equal((await s.run("hub:u7", "own.peek")).status, "denied");
  const u = await setup(t, { "own.peek": async (_input, ctx) => ctx.call("hub.save", {}) }, { status: 500, body: {} });
  const result = await u.run("hub:u7", "own.peek") as { status: string; receipt?: string };
  assert.equal(result.status, "unknown");
  assert.ok(result.receipt);
});

test("tools cannot call each other without end", async (t) => {
  t.mock.method(console, "error", () => undefined);
  let runs = 0;
  const s = await setup(t, { "own.peek": async (_input, ctx) => { runs++; return ctx.call("own.peek", {}); } });
  assert.equal((await s.run("hub:u7", "own.peek")).status, "failed");
  assert.ok(runs <= 6, String(runs));
});

test("an explanation is kept from someone limited to a scope, because it may name others", async (t) => {
  const s = await setup(t, {}, { status: 400, body: { errors: ["use north or harbour"] } });
  s.setPeople('people:\n  maria: { name: M, ids: { hub: u1 }, grants: [{ action: hub.list, scopes: [north] }] }\n');
  assert.doesNotMatch(JSON.stringify(await s.run("maria", "hub.list")), /harbour/);
});

test("nobody can be listed under the name that stands for everyone", () => {
  assert.throws(() => parsePeople("people:\n  signed-in: { name: X }\n"), /signed-in/);
});

test("a tool that made a change and then passes on a refusal is half done, not failed", async (t) => {
  const s = await setup(t, { "own.peek": async (_input, ctx) => { await ctx.call("hub.save", {}); return ctx.call("hub.send", {}); } });
  const first = await s.run("hub:u7", "own.peek") as { status: string; reason: string };
  assert.equal(first.status, "unknown");
  assert.match(first.reason, /half done/);
  assert.equal((await s.run("hub:u7", "own.peek")).status, "denied");
  assert.equal(s.seen.length, 1);
});
