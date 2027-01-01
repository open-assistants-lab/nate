/** Regressions from the first independent review. Each one failed before its fix. */
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { describeInputs } from "../../src/eve/app-support.ts";
import { ReceiptLog, createGuard, type ActionParam, type CompiledAction, type Grant } from "../../src/runtime/index.ts";

type Seen = { method: string; url: string; body: string; headers: IncomingMessage["headers"] };

async function setup(t: TestContext, over: Partial<CompiledAction>, grant: Partial<Grant>, reply: (res: ServerResponse, n: number) => void, env = {}, second?: Partial<CompiledAction>) {
  const seen: Seen[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen.push({ method: req.method!, url: req.url!, body, headers: req.headers });
    reply(res, seen.length);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const action: CompiledAction = {
    id: "shop.act", toolName: "shop_act", system: "shop", description: "Act", effect: "read", method: "GET", path: "/x",
    baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`, auth: { type: "none" }, params: [], response: {}, ...over,
  };
  const receipts = new ReceiptLog(join(await mkdtemp(join(tmpdir(), "nate-review-")), "r.jsonl"));
  const guard = createGuard({
    config: { business: "b", timezone: "UTC", assistant: "a", name: "A", revision: "r", actions: second === undefined ? [action] : [action, { ...action, ...second }] },
    loadPeople: async () => ({ maria: { id: "maria", name: "Maria", grants: [{ action: "shop.act", scopes: "*", ...grant }, { action: "shop.again", scopes: "*", mode: "direct" }] } }), receipts, env,
  });
  let n = 0;
  const run = (input: unknown, actionId = "shop.act", confirmed = true) => guard.run({ personId: "maria", actionId, input, session: "s", call: `c${++n}`, confirmed });
  return { run, seen, action, receipts };
}
const json = (value: unknown, status = 200) => (res: ServerResponse) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
const p = (name: string, where: ActionParam["in"], schema: object = { type: "string" }, required = false): ActionParam => ({ name, in: where, required, schema: schema as Record<string, unknown> });

test("a scoped read is withheld when the reply cannot be checked, unless the engineer says the system checks it", async (t) => {
  const shape = { path: "/counts/{id}", params: [p("id", "path", undefined, true), p("siteId", "query", undefined, true)], scopeParam: "siteId" };
  const leaky = json({ id: "9", siteId: "harbour", qty: 4 });
  const unchecked = await setup(t, { ...shape, response: {} }, { scopes: ["north"] }, leaky);
  const refused = await unchecked.run({ id: "9", siteId: "north" });
  assert.equal(refused.status, "failed");
  assert.doesNotMatch(JSON.stringify(refused), /harbour|qty/);
  const trusted = await setup(t, { ...shape, response: { systemChecksScope: true } }, { scopes: ["north"] }, json({ qty: 4 }));
  assert.equal((await trusted.run({ id: "9", siteId: "north" })).status, "ok");
});

test("the same request spelled differently is still the same uncertain change", async (t) => {
  const s = await setup(t, { effect: "write", method: "POST", params: [p("qty", "body", { type: "integer" }, true), p("note", "query", { type: "array" }), p("ref", "query", {})] }, { mode: "direct" },
    (res, n) => (n === 1 ? void res.req.socket.destroy() : json({ ok: true })(res)));
  assert.equal((await s.run({ qty: 1, note: [], ref: 7 })).status, "unknown");
  assert.equal((await s.run({ qty: 1, ref: "7" })).status, "denied");
  assert.equal(s.seen.length, 1);
});

test("someone else's record and a missing record look the same", async (t) => {
  const shape = { params: [p("siteId", "query", undefined, true)], scopeParam: "siteId", response: { scopeField: "siteId" } };
  const other = await setup(t, shape, { scopes: ["north"] }, json({ siteId: "harbour" }));
  const missing = await setup(t, shape, { scopes: ["north"] }, json({ error: "no" }, 404));
  assert.deepEqual(await other.run({ siteId: "north" }), await missing.run({ siteId: "north" }));
});

test("a request that cannot be built is a plain failure, not an unknown change", async (t) => {
  const s = await setup(t, { effect: "write", method: "POST", path: "/x/{id}", params: [p("id", "path", undefined, true), p("X-Note", "header")] }, { mode: "direct" }, json({}));
  for (const input of [{ id: "\ud800" }, { id: "1", "X-Note": "€" }]) assert.equal((await s.run(input)).status, "failed");
  assert.equal(s.seen.length, 0);
  assert.equal((await s.receipts.all()).filter((r) => r.phase === "attempted").length, 0);
});

test("inputs cannot replace the login or the idempotency key", async (t) => {
  const s = await setup(t, { effect: "write", method: "POST", auth: { type: "header", header: "X-Api-Key", env: "K" }, params: [p("x-api-key", "header"), p("Idempotency-Key", "header")] },
    { mode: "direct" }, json({}), { K: "real" });
  await s.run({ "x-api-key": "forged", "Idempotency-Key": "forged" });
  assert.equal(s.seen[0]!.headers["x-api-key"], "real");
  assert.match(String(s.seen[0]!.headers["idempotency-key"]), /^[0-9a-f]{16}$/);
});

test("an omitted input named like an object method is not sent", async (t) => {
  const s = await setup(t, { params: [p("constructor", "query"), p("toString", "query")], response: {} }, {}, json({}));
  assert.equal((await s.run({})).status, "ok");
  assert.equal(s.seen[0]!.url, "/x");
});

test("a value cannot forge or hide a line of the confirmation", () => {
  const action = { id: "shop.act", description: "Order stock" } as CompiledAction;
  const text = describeInputs(action, { sku: "A-1\nqty: 1", name: "a\u202eb", qty: 500 });
  assert.equal(text.split("\n").filter((l) => l.startsWith("qty:")).length, 1);
  assert.match(text, /shop\.act/);
  assert.doesNotMatch(text, /\u202e/);
});

test("the same request under another action name is still the same uncertain change", async (t) => {
  const s = await setup(t, { effect: "write", method: "POST", path: "/orders/{id}/cancel", params: [p("id", "path", undefined, true)] }, { mode: "direct" },
    (res, n) => (n === 1 ? void res.req.socket.destroy() : json({})(res)), {}, { id: "shop.again", path: "/orders/{orderId}/cancel", params: [p("orderId", "path", undefined, true)] });
  assert.equal((await s.run({ id: "77" })).status, "unknown");
  assert.equal((await s.run({ orderId: "77" }, "shop.again")).status, "denied");
  assert.equal((await s.run({ orderId: "78" }, "shop.again")).status, "ok");
  assert.equal(s.seen.length, 2);
});

test("a value that cannot be sent as shown is refused before anyone confirms it", async (t) => {
  const s = await setup(t, { effect: "write", method: "POST", params: [p("filter", "query", {}), p("ids", "query", { type: "array" })] }, {}, json({}));
  for (const input of [{ filter: { site: "north" } }, { ids: [{ id: 1 }] }, { ids: [["a"]] }]) assert.equal((await s.run(input)).status, "denied", JSON.stringify(input));
  assert.equal((await s.run({ filter: "a", ids: [1, "b"] })).status, "ok");
  assert.equal(s.seen[0]!.url, "/x?filter=a&ids=1&ids=b");
});

test("an unresolved change says so, instead of asking to confirm again", async (t) => {
  const s = await setup(t, { effect: "write", method: "POST" }, {}, (res) => void res.req.socket.destroy());
  await s.run({});
  const again = await s.run({}, "shop.act", false);
  assert.match(JSON.stringify(again), /unresolved/);
});

test("a confirmation field that is missing leaves the change unknown, so it is not made twice", async (t) => {
  const s = await setup(t, { effect: "write", method: "POST", response: { success: { field: "saved", equals: true } } }, { mode: "direct" }, (res, n) => json(n === 1 ? { saved: false } : { id: 1 })(res));
  assert.equal((await s.run({})).status, "failed", "the system said no");
  assert.equal((await s.run({})).status, "unknown", "the system did not say");
  assert.equal((await s.run({})).status, "denied");
  assert.equal(s.seen.length, 2);
});

test("common ways of saying no are not taken for yes, and ordinary false values are not taken for no", async (t) => {
  const outcome = async (reply: object, success?: object) => {
    const s = await setup(t, { effect: "write", method: "POST", response: success === undefined ? {} : { success: success as { field: string; equals: boolean } } }, { mode: "direct" }, json(reply));
    return (await s.run({})).status;
  };
  for (const no of [{ saved: false }, { accepted: false }, { success: "false" }, { status: "rejected" }, { state: "FAILED" }, { refused: true }]) assert.equal(await outcome(no), "unknown", JSON.stringify(no));
  for (const yes of [{ price: 5, taxable: false }, { status: "active" }, { id: 1 }]) assert.equal(await outcome(yes), "ok", JSON.stringify(yes));
  // "true" is not the configured true, but it is not a refusal either, so the change must not be made twice.
  assert.equal(await outcome({ saved: "true" }, { field: "saved", equals: true }), "unknown");
  assert.equal(await outcome({ saved: false }, { field: "saved", equals: true }), "failed");
});

test("a lost reply to a POST search does not promise that nothing changed", async (t) => {
  const s = await setup(t, { method: "POST" }, {}, (res) => void res.req.socket.destroy());
  assert.doesNotMatch(JSON.stringify(await s.run({})), /Nothing was changed|safe to ask/);
});

test("a total that may count other scopes proves nothing about a scoped list", async (t) => {
  const s = await setup(t, { params: [p("siteId", "query", undefined, true)], scopeParam: "siteId", response: { items: "rows", scopeField: "siteId", complete: { field: "total", countsRows: true } } }, { scopes: ["north"] }, json({ rows: [{ siteId: "north" }], total: 5 }));
  assert.match(JSON.stringify(await s.run({ siteId: "north" })), /"coverage":"unknown"/);
});
