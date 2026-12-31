import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { ReceiptLog } from "../../src/runtime/receipts.ts";
import { call, harness, PEOPLE, TOKEN, withAction } from "./support/guard-harness.ts";
import { respondJson } from "./support/business-server.ts";

const counts = (rows: unknown[]) => respondJson(200, { totals: { rows: rows.length }, counts: rows });

describe("guard: reads", () => {
  it("returns in-scope rows with allowed fields and writes a settled receipt", async (t) => {
    const h = await harness(t, {
      handler: counts([
        { siteId: "north", item: "rye", count: 12, cost: 4 },
        { siteId: "harbour", item: "rye", count: 3, cost: 4 },
      ]),
    });
    const result = await h.guard.run(call());
    assert.deepEqual(result, { status: "ok", data: { items: [{ siteId: "north", item: "rye", count: 12 }], coverage: "unknown" } });
    assert.equal(h.server.requests.length, 1);
    assert.equal(h.server.requests[0]?.headers.authorization, `Bearer ${TOKEN}`);
    const receipts = await new ReceiptLog(h.receiptsFile).all();
    assert.deepEqual(receipts.map((r) => [r.phase, r.outcome, r.person, r.action]), [["settled", "ok", "maria", "stock.list_counts"]]);
  });

  it("never returns other sites' rows or top-level totals", async (t) => {
    const h = await harness(t, { handler: counts([{ siteId: "harbour", item: "rye", count: 3 }]) });
    const result = await h.guard.run(call());
    assert.deepEqual(result, { status: "ok", data: { items: [], coverage: "unknown" } });
    assert.equal(JSON.stringify(result).includes("totals"), false);
  });

  it("withholds the response when a row has no scope field", async (t) => {
    const h = await harness(t, { handler: counts([{ item: "rye", count: 12 }]) });
    const result = await h.guard.run(call());
    assert.equal(result.status, "failed");
    assert.equal(JSON.stringify(result).includes("rye"), false);
  });

  it("reports only the HTTP status when the business returns an error body", async (t) => {
    const h = await harness(t, {
      handler: (_request, response) => {
        response.writeHead(500, { "content-type": "text/plain" });
        response.end("harbour: upstream row rye 3");
      },
    });
    const result = await h.guard.run(call());
    assert.deepEqual(result, { status: "failed", reason: "stock.list_counts returned HTTP 500.", httpStatus: 500 });
    assert.equal(JSON.stringify(result).includes("upstream"), false);
  });

  it("returns failed when the business refuses the connection", async (t) => {
    const h = await harness(t, { env: { NATE_STOCK_BASE_URL: "http://127.0.0.1:1/api" } });
    const result = await h.guard.run(call());
    assert.equal(result.status, "failed");
    assert.equal(h.server.requests.length, 0);
  });

  it("returns failed, not data, when the read receipt cannot be written", async (t) => {
    const h = await harness(t, {
      handler: counts([{ siteId: "north", item: "rye", count: 12 }]),
      receipts: (file) => new ReceiptLog(file.replace("receipts/receipts.jsonl", "blocked/receipts.jsonl")),
    });
    await writeFile(`${h.dir}/blocked`, "a file where a folder should be");
    const result = await h.guard.run(call());
    assert.equal(result.status, "failed");
    assert.equal(JSON.stringify(result).includes("rye"), false);
  });
});

describe("guard: denials send nothing", () => {
  it("a reader cannot write", async (t) => {
    const h = await harness(t);
    const result = await h.guard.run(call({ personId: "alex", actionId: "stock.set_price", input: { siteId: "north", item: "rye", price: 3 } }));
    assert.equal(result.status, "denied");
    assert.match((result as { reason: string }).reason, /no grant for stock\.set_price/);
    assert.equal(h.server.requests.length, 0);
  });

  it("an editor at north cannot write harbour", async (t) => {
    const h = await harness(t);
    const result = await h.guard.run(call({ actionId: "stock.set_price", input: { siteId: "harbour", item: "rye", price: 3 } }));
    assert.equal(result.status, "denied");
    assert.equal(h.server.requests.length, 0);
  });

  it("a mixed request [north, harbour] is denied for a grant that only covers north", async (t) => {
    const people = `people:
  alex:
    name: Alex
    grants:
      - { action: stock.search_counts, scopes: [north] }
`;
    const h = await harness(t, { people });
    const result = await h.guard.run(call({ personId: "alex", actionId: "stock.search_counts", input: { siteId: ["north", "harbour"] } }));
    assert.equal(result.status, "denied");
    assert.match((result as { reason: string }).reason, /covered by one grant/);
    assert.equal(h.server.requests.length, 0);
  });

  it("a mixed request [north, harbour] is denied when two separate grants cover each one", async (t) => {
    const people = `people:
  kim:
    name: Kim
    grants:
      - { action: stock.search_counts, scopes: [north] }
      - { action: stock.search_counts, scopes: [harbour] }
`;
    const h = await harness(t, { people });
    const result = await h.guard.run(call({ personId: "kim", actionId: "stock.search_counts", input: { siteId: ["north", "harbour"] } }));
    assert.equal(result.status, "denied");
    assert.match((result as { reason: string }).reason, /covered by one grant/);
    assert.equal(h.server.requests.length, 0);
  });

  it("an unknown input key is denied", async (t) => {
    const h = await harness(t);
    const result = await h.guard.run(call({ input: { siteId: "north", tenant: "other" } }));
    assert.equal(result.status, "denied");
    assert.equal(h.server.requests.length, 0);
  });

  it("scopes from one grant and fields from another are never combined", async (t) => {
    const people = `people:
  kim:
    name: Kim
    grants:
      - { action: stock.list_counts, scopes: [north], fields: [item] }
      - { action: stock.list_counts, scopes: [harbour], fields: [count] }
`;
    const h = await harness(t, { people, handler: counts([{ siteId: "north", item: "rye", count: 12 }]) });
    const result = await h.guard.run(call({ personId: "kim" }));
    assert.deepEqual(result, { status: "ok", data: { items: [{ item: "rye" }], coverage: "unknown" } });
    assert.equal(JSON.stringify(result).includes("count"), false);
    assert.equal(h.server.requests.length, 1);
  });

  it("access removed between decide and run is enforced at run", async (t) => {
    const h = await harness(t);
    const first = await h.guard.decide("maria", "stock.set_price", { siteId: "north", item: "rye", price: 3 });
    assert.equal(first.decision, "allow");
    await writeFile(h.peopleFile, "people: {}\n");
    const result = await h.guard.run(call({ actionId: "stock.set_price", input: { siteId: "north", item: "rye", price: 3 }, confirmed: true }));
    assert.equal(result.status, "denied");
    assert.equal(h.server.requests.length, 0);
  });

  it("a write that needs confirmation is denied without confirmed and sends nothing", async (t) => {
    const h = await harness(t);
    const input = { siteId: "north", item: "rye", price: 3 };
    const result = await h.guard.run(call({ personId: "sam", actionId: "stock.set_price", input }));
    assert.equal(result.status, "denied");
    assert.equal(h.server.requests.length, 0);
    const receipts = await new ReceiptLog(h.receiptsFile).all();
    assert.deepEqual(receipts.map((r) => r.phase), ["denied"]);
  });

  it("an unknown person is denied", async (t) => {
    const h = await harness(t);
    const result = await h.guard.run(call({ personId: "nobody" }));
    assert.equal(result.status, "denied");
    assert.equal(h.server.requests.length, 0);
  });

  it("every denial is recorded with its reason", async (t) => {
    const h = await harness(t);
    await h.guard.run(call({ personId: "alex", actionId: "stock.set_price", input: { siteId: "north", item: "rye", price: 3 } }));
    const receipts = await new ReceiptLog(h.receiptsFile).all();
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0]?.phase, "denied");
    assert.match(receipts[0]?.reason ?? "", /no grant/);
  });

  it("a people file that cannot be read denies everything", async (t) => {
    const h = await harness(t);
    await writeFile(h.peopleFile, "people:\n  maria: [unclosed\n");
    const result = await h.guard.run(call());
    assert.deepEqual(result, { status: "denied", reason: "Access rules could not be read." });
    assert.deepEqual(await h.guard.decide("maria", "stock.list_counts", { siteId: "north" }), {
      decision: "deny",
      reason: "Access rules could not be read.",
    });
    assert.equal(h.server.requests.length, 0);
  });
});

describe("guard: decide", () => {
  it("returns the decision without writing a receipt", async (t) => {
    const h = await harness(t);
    const decision = await h.guard.decide("maria", "stock.list_counts", { siteId: "north" });
    assert.deepEqual(decision, { decision: "allow", scopes: ["north"], fields: ["siteId", "item", "count"] });
    assert.deepEqual(await new ReceiptLog(h.receiptsFile).all(), []);
    assert.equal(h.server.requests.length, 0);
  });

  it("reads the people file on every call, so removed access takes effect without a restart", async (t) => {
    const h = await harness(t);
    assert.equal((await h.guard.decide("alex", "stock.list_counts", { siteId: "north" })).decision, "allow");
    await writeFile(h.peopleFile, "people: {}\n");
    assert.equal((await h.guard.decide("alex", "stock.list_counts", { siteId: "north" })).decision, "deny");
  });
});

describe("guard: reads that may be partial", () => {
  const complete = withAction("stock.list_counts", {
    response: { items: "counts", scopeField: "siteId", fields: ["siteId", "item", "count"], complete: { field: "hasMore", equals: false } },
  });
  const row = { siteId: "north", item: "rye", count: 12 };

  it("reports coverage complete when the reply's own field says it holds everything", async (t) => {
    const h = await harness(t, { adjust: complete, handler: respondJson(200, { hasMore: false, counts: [row] }) });
    assert.deepEqual(await h.guard.run(call()), { status: "ok", data: { items: [{ siteId: "north", item: "rye", count: 12 }], coverage: "complete" } });
  });

  it("reports coverage incomplete, and never shows the cursor, the field or a total", async (t) => {
    const h = await harness(t, { adjust: complete, handler: respondJson(200, { hasMore: true, nextCursor: "page-2", totals: { rows: 40 }, counts: [row] }) });
    const result = await h.guard.run(call());
    assert.equal(result.status, "ok");
    assert.equal(result.status === "ok" && (result.data as { coverage: string }).coverage, "incomplete");
    const text = JSON.stringify(result);
    for (const hidden of ["page-2", "hasMore", "totals", "40"]) assert.equal(text.includes(hidden), false, hidden);
  });
});
