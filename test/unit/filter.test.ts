import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { filterResponse } from "../../src/runtime/filter.ts";
import { findAction, harbourAssistant } from "./support/fixtures.ts";

const config = harbourAssistant();
const counts = findAction(config, "stock.list_counts");
const setPrice = findAction(config, "stock.set_price");
const listSites = findAction(config, "stock.list_sites");

const body = {
  totals: { rows: 3, value: 912.4 },
  counts: [
    { siteId: "north", item: "rye", count: 12, supplier: "Mill A" },
    { siteId: "harbour", item: "rye", count: 4, supplier: "Mill B" },
    { siteId: "north", item: "sourdough", count: 7, supplier: "Mill A" },
  ],
};

describe("filterResponse: row lists", () => {
  it("keeps rows in scope and returns only { items, coverage } (totals stripped)", () => {
    const result = filterResponse(counts, body, ["north"]);
    assert.deepEqual(result, {
      ok: true,
      data: {
        items: [
          { siteId: "north", item: "rye", count: 12 },
          { siteId: "north", item: "sourdough", count: 7 },
        ],
        coverage: "unknown",
      },
    });
  });

  it("does not reveal how many rows were removed", () => {
    const result = filterResponse(counts, body, ["north"]);
    assert.equal(JSON.stringify(result).includes("harbour"), false);
    assert.equal("removed" in (result.ok ? (result.data as object) : {}), false);
  });

  it("returns { items, coverage } for '*' with no fields, still without totals, limited to the action's fields", () => {
    const result = filterResponse(counts, body, "*");
    assert.deepEqual(result, {
      ok: true,
      data: {
        items: [
          { siteId: "north", item: "rye", count: 12 },
          { siteId: "harbour", item: "rye", count: 4 },
          { siteId: "north", item: "sourdough", count: 7 },
        ],
        coverage: "unknown",
      },
    });
  });

  it("passes rows through unchanged when the action lists no fields", () => {
    const action = { ...counts, response: { items: "counts", scopeField: "siteId" } };
    assert.deepEqual(filterResponse(action, body, "*"), { ok: true, data: { items: body.counts, coverage: "unknown" } });
  });

  it("keeps only the allowed fields", () => {
    const result = filterResponse(counts, body, ["north"], ["item"]);
    assert.deepEqual(result, {
      ok: true,
      data: { items: [{ item: "rye" }, { item: "sourdough" }], coverage: "unknown" },
    });
  });

  it("intersects the caller's fields with the action's own fields", () => {
    const result = filterResponse(counts, body, "*", ["supplier", "count"]);
    assert.deepEqual(result, { ok: true, data: { items: [{ count: 12 }, { count: 4 }, { count: 7 }], coverage: "unknown" } });
  });

  it("withholds everything when a row lacks the scope field", () => {
    const broken = { counts: [{ siteId: "north", item: "rye" }, { item: "sourdough" }] };
    const result = filterResponse(counts, broken, ["north"]);
    assert.equal(result.ok, false);
    assert.equal(JSON.stringify(result).includes("rye"), false);
  });

  it("withholds everything when the items path is not an array", () => {
    const result = filterResponse(counts, { counts: { siteId: "north" } }, ["north"]);
    assert.equal(result.ok, false);
  });

  it("withholds everything when the items path is missing", () => {
    const result = filterResponse(counts, { rows: [] }, ["north"]);
    assert.equal(result.ok, false);
  });

  it("withholds everything when a row is not an object", () => {
    const result = filterResponse(counts, { counts: ["north", { siteId: "north" }] }, ["north"]);
    assert.equal(result.ok, false);
  });

  it("finds rows at a nested dot path", () => {
    const nested = { result: { counts: [{ siteId: "north", item: "rye", count: 1 }] } };
    const action = { ...counts, response: { ...counts.response, items: "result.counts" } };
    assert.deepEqual(filterResponse(action, nested, ["north"]), {
      ok: true,
      data: { items: [{ siteId: "north", item: "rye", count: 1 }], coverage: "unknown" },
    });
  });

  it("treats the body itself as the list when items is an empty path", () => {
    const action = { ...counts, response: { ...counts.response, items: "" } };
    const rows = [{ siteId: "north", item: "rye", count: 1 }];
    assert.deepEqual(filterResponse(action, rows, ["north"]), { ok: true, data: { items: rows, coverage: "unknown" } });
  });

  it("keeps a row whose scope field is numeric when the scope is its text form", () => {
    const numeric = { counts: [{ siteId: 7, item: "rye", count: 1 }] };
    assert.deepEqual(filterResponse(counts, numeric, ["7"]), {
      ok: true,
      data: { items: [{ siteId: 7, item: "rye", count: 1 }], coverage: "unknown" },
    });
  });

  it("withholds rows it cannot check, unless the engineer says the system checks them", () => {
    const action = { ...listSites, response: { items: "counts" } };
    assert.equal(filterResponse(action, body, ["north"]).ok, false);
    assert.deepEqual(filterResponse(action, body, "*"), { ok: true, data: { items: body.counts, coverage: "unknown" } });
    const trusted = { ...action, response: { items: "counts", systemChecksScope: true } };
    assert.deepEqual(filterResponse(trusted, body, ["north"]), { ok: true, data: { items: body.counts, coverage: "unknown", shows: "only what this person may see" } });
  });
});

describe("filterResponse: coverage of a row list", () => {
  const partial = { ...counts, response: { ...counts.response, complete: { field: "hasMore", equals: false } } };

  it("is complete when the field has the value that proves the reply holds everything", () => {
    const result = filterResponse(partial, { ...body, hasMore: false }, ["north"]);
    assert.equal(result.ok && (result.data as { coverage: string }).coverage, "complete");
  });

  it("is incomplete when the field has another value, and never shows the field or the cursor", () => {
    const result = filterResponse(partial, { ...body, hasMore: true, nextCursor: "c-2" }, ["north"]);
    assert.equal(result.ok && (result.data as { coverage: string }).coverage, "incomplete");
    const text = JSON.stringify(result);
    assert.equal(text.includes("c-2"), false);
    assert.equal(text.includes("hasMore"), false);
    assert.equal(text.includes("912.4"), false);
  });

  it("is unknown when the field is absent from the reply", () => {
    const result = filterResponse(partial, body, ["north"]);
    assert.equal(result.ok && (result.data as { coverage: string }).coverage, "unknown");
  });

  it("compares null, so a nullable cursor can prove the last page", () => {
    const cursor = { ...counts, response: { ...counts.response, complete: { field: "nextCursor", equals: null } } };
    const last = filterResponse(cursor, { ...body, nextCursor: null }, ["north"]);
    const more = filterResponse(cursor, { ...body, nextCursor: "c-2" }, ["north"]);
    assert.equal(last.ok && (last.data as { coverage: string }).coverage, "complete");
    assert.equal(more.ok && (more.data as { coverage: string }).coverage, "incomplete");
  });
});

describe("filterResponse: single records", () => {
  const record = { siteId: "north", item: "rye", price: 3.5, updatedBy: "maria" };

  it("returns the record in scope with only allowed fields", () => {
    assert.deepEqual(filterResponse(setPrice, record, ["north"], ["item", "price"]), {
      ok: true,
      data: { item: "rye", price: 3.5 },
    });
  });

  it("refuses a record outside scope without saying why in detail", () => {
    assert.deepEqual(filterResponse(setPrice, { ...record, siteId: "harbour" }, ["north"]), {
      ok: false,
      reason: "not found or not permitted",
    });
  });

  it("withholds a record that lacks the scope field", () => {
    const result = filterResponse(setPrice, { item: "rye", price: 3.5 }, ["north"]);
    assert.equal(result.ok, false);
  });

  it("withholds a record that is not an object", () => {
    assert.equal(filterResponse(setPrice, "north", ["north"]).ok, false);
  });

  it("passes a record through with '*' when the action lists no fields", () => {
    const action = { ...setPrice, response: { scopeField: "siteId" } };
    assert.deepEqual(filterResponse(action, record, "*"), { ok: true, data: record });
  });

  it("limits a record to the action's fields with '*' and no caller fields", () => {
    assert.deepEqual(filterResponse(setPrice, record, "*"), { ok: true, data: { siteId: "north", item: "rye", price: 3.5 } });
  });

  it("applies the fields to a record with '*'", () => {
    assert.deepEqual(filterResponse(setPrice, record, "*", ["item"]), { ok: true, data: { item: "rye" } });
  });
});
