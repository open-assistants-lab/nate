import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decide } from "../../src/runtime/decide.ts";
import type { Decision, Grant } from "../../src/runtime/types.ts";
import { findAction, harbourAssistant, person } from "./support/fixtures.ts";

const config = harbourAssistant();
const counts = findAction(config, "stock.list_counts");
const searchCounts = findAction(config, "stock.search_counts");
const setPrice = findAction(config, "stock.set_price");
const listSites = findAction(config, "stock.list_sites");
const listOrders = findAction(config, "stock.list_orders");
const cancelOrder = findAction(config, "stock.cancel_order");

const countFields = ["siteId", "item", "count"];
const priceFields = ["siteId", "item", "price"];
const price = { siteId: "north", item: "rye", price: 3.5 };

function denied(decision: Decision): string {
  assert.equal(decision.decision, "deny", `expected deny, got ${JSON.stringify(decision)}`);
  return (decision as { reason: string }).reason;
}

function grantsFor(...grants: Grant[]) {
  return person("maria", grants);
}

describe("decide: identity, action and grant", () => {
  it("denies an unknown person", () => {
    const reason = denied(decide(undefined, counts, { siteId: "north" }));
    assert.match(reason, /not listed/);
  });

  it("denies an unknown action", () => {
    const reason = denied(decide(grantsFor({ action: "stock.x", scopes: "*" }), undefined, {}));
    assert.match(reason, /unknown action/i);
  });

  it("denies when the person has no grant for the action", () => {
    const reason = denied(decide(grantsFor({ action: "stock.list_sites", scopes: "*" }), counts, { siteId: "north" }));
    assert.match(reason, /stock\.list_counts/);
  });
});

describe("decide: input", () => {
  const reader = grantsFor({ action: "stock.list_counts", scopes: ["north"] });

  it("denies a non-object input", () => {
    denied(decide(reader, counts, "north"));
    denied(decide(reader, counts, ["north"]));
    denied(decide(reader, counts, null));
  });

  it("denies an unknown input key", () => {
    const reason = denied(decide(reader, counts, { siteId: "north", tenant: "other" }));
    assert.match(reason, /unknown input "tenant"/);
  });

  it("denies a missing required path value", () => {
    denied(decide(reader, counts, {}));
  });

  it("denies path values that are empty, '.' or '..'", () => {
    for (const siteId of ["", ".", ".."]) {
      denied(decide(grantsFor({ action: "stock.list_counts", scopes: "*" }), counts, { siteId }));
    }
  });

  it("denies a value of the wrong type (no coercion)", () => {
    denied(decide(grantsFor({ action: "stock.set_price", scopes: "*" }), setPrice, { ...price, price: "3.50" }));
  });
});

describe("decide: scopes", () => {
  it("allows a read when one grant covers the requested scope", () => {
    const decision = decide(grantsFor({ action: "stock.list_counts", scopes: ["north"] }), counts, { siteId: "north" });
    assert.deepEqual(decision, { decision: "allow", scopes: ["north"], fields: countFields });
  });

  it("compares a numeric scope as text", () => {
    const decision = decide(grantsFor({ action: "stock.list_counts", scopes: ["7"] }), counts, { siteId: 7 });
    assert.deepEqual(decision, { decision: "allow", scopes: ["7"], fields: countFields });
  });

  it("denies a scope the grant does not cover and names the person's own scopes", () => {
    const reason = denied(decide(grantsFor({ action: "stock.list_counts", scopes: ["north"] }), counts, { siteId: "harbour" }));
    assert.match(reason, /north/);
    assert.doesNotMatch(reason, /harbour/);
  });

  it("denies a mixed request [north, harbour] when a single grant covers only north", () => {
    const reason = denied(decide(grantsFor({ action: "stock.search_counts", scopes: ["north"] }), searchCounts, { siteId: ["north", "harbour"] }));
    assert.match(reason, /covered by one grant/);
  });

  it("denies a mixed request [north, harbour] even when two separate grants cover each one", () => {
    const two = grantsFor(
      { action: "stock.search_counts", scopes: ["north"] },
      { action: "stock.search_counts", scopes: ["harbour"] },
    );
    const reason = denied(decide(two, searchCounts, { siteId: ["north", "harbour"] }));
    assert.match(reason, /covered by one grant/);
  });

  it("allows a mixed request when one grant covers every value", () => {
    const decision = decide(grantsFor({ action: "stock.search_counts", scopes: ["north", "harbour"] }), searchCounts, { siteId: ["north", "harbour"] });
    assert.deepEqual(decision, { decision: "allow", scopes: ["north", "harbour"], fields: countFields });
  });

  it("denies an empty scope array", () => {
    const reason = denied(decide(grantsFor({ action: "stock.search_counts", scopes: "*" }), searchCounts, { siteId: [] }));
    assert.match(reason, /at least one value/);
  });

  it("with no scope given, requires a '*' grant and otherwise names the scopes the person may use", () => {
    const reason = denied(decide(grantsFor({ action: "stock.search_counts", scopes: ["north"] }), searchCounts, {}));
    assert.match(reason, /north/);
  });

  it("with no scope given, a '*' grant may proceed", () => {
    const decision = decide(grantsFor({ action: "stock.search_counts", scopes: "*" }), searchCounts, {});
    assert.deepEqual(decision, { decision: "allow", scopes: "*", fields: countFields });
  });
});

describe("decide: one grant at a time", () => {
  it("never takes scopes from one grant and fields from another", () => {
    const split = grantsFor(
      { action: "stock.list_counts", scopes: ["north"], fields: ["item"] },
      { action: "stock.list_counts", scopes: ["harbour"], fields: ["count"] },
    );
    const decision = decide(split, counts, { siteId: "north" });
    assert.deepEqual(decision, { decision: "allow", scopes: ["north"], fields: ["item"] });
  });

  it("unions fields of several grants that each cover the request", () => {
    const pair = grantsFor(
      { action: "stock.list_counts", scopes: "*", fields: ["item"] },
      { action: "stock.list_counts", scopes: ["north"], fields: ["count"] },
    );
    const decision = decide(pair, counts, { siteId: "north" });
    assert.deepEqual(decision, { decision: "allow", scopes: ["north"], fields: ["item", "count"] });
  });

  it("does not narrow fields when a covering grant has none", () => {
    const pair = grantsFor(
      { action: "stock.list_counts", scopes: "*" },
      { action: "stock.list_counts", scopes: ["north"], fields: ["count"] },
    );
    const decision = decide(pair, counts, { siteId: "north" });
    assert.deepEqual(decision, { decision: "allow", scopes: ["north"], fields: countFields });
  });
});

describe("decide: actions without a scope parameter", () => {
  it("denies a grant with a scope list when the action has no scope setting", () => {
    const reason = denied(decide(grantsFor({ action: "stock.list_sites", scopes: ["north"] }), listSites, {}));
    assert.match(reason, /"\*"/);
  });

  it("allows a '*' grant on an action with no scope setting", () => {
    const decision = decide(grantsFor({ action: "stock.list_sites", scopes: "*" }), listSites, {});
    assert.deepEqual(decision, { decision: "allow", scopes: "*" });
  });

  it("allows a read with a scope field and no scope parameter, using the grant's scopes", () => {
    const decision = decide(grantsFor({ action: "stock.list_orders", scopes: ["north"], fields: ["orderId"] }), listOrders, {});
    assert.deepEqual(decision, { decision: "allow", scopes: ["north"], fields: ["orderId"] });
  });

  it("denies a write that has a scope field but no scope parameter", () => {
    denied(decide(grantsFor({ action: "stock.cancel_order", scopes: ["north"] }), cancelOrder, { orderId: "42" }));
    denied(decide(grantsFor({ action: "stock.cancel_order", scopes: "*", mode: "direct" }), cancelOrder, { orderId: "42" }));
  });
});

describe("decide: fields and modes", () => {
  it("intersects the action's fields with the grant's fields", () => {
    const decision = decide(grantsFor({ action: "stock.list_counts", scopes: ["north"], fields: ["count", "secret"] }), counts, { siteId: "north" });
    assert.deepEqual(decision, { decision: "allow", scopes: ["north"], fields: ["count"] });
  });

  it("denies when the intersection of fields is empty", () => {
    denied(decide(grantsFor({ action: "stock.list_counts", scopes: ["north"], fields: ["secret"] }), counts, { siteId: "north" }));
  });

  it("asks for confirmation for a write by default", () => {
    const decision = decide(grantsFor({ action: "stock.set_price", scopes: ["north"] }), setPrice, price);
    assert.deepEqual(decision, { decision: "confirm", scopes: ["north"], fields: priceFields });
  });

  it("allows a direct write without confirmation", () => {
    const decision = decide(grantsFor({ action: "stock.set_price", scopes: ["north"], mode: "direct" }), setPrice, price);
    assert.deepEqual(decision, { decision: "allow", scopes: ["north"], fields: priceFields });
  });

  it("uses direct when any covering grant is direct", () => {
    const pair = grantsFor(
      { action: "stock.set_price", scopes: "*" },
      { action: "stock.set_price", scopes: ["north"], mode: "direct" },
    );
    const decision = decide(pair, setPrice, price);
    assert.equal(decision.decision, "allow");
  });

  it("denies a write at harbour for an editor whose grant covers north", () => {
    denied(decide(grantsFor({ action: "stock.set_price", scopes: ["north"], mode: "direct" }), setPrice, { ...price, siteId: "harbour" }));
  });

  it("denies a write when the person only has read grants", () => {
    denied(decide(grantsFor({ action: "stock.list_counts", scopes: "*" }), setPrice, price));
  });
});
