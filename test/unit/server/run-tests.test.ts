import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { judgeCase } from "../../../src/server/run-tests.ts";
import type { TestCase } from "../../../src/core/index.ts";
import type { Receipt } from "../../../src/runtime/types.ts";

const receipt = (overrides: Partial<Receipt>): Receipt => ({
  id: "r1",
  at: "2026-12-30T08:00:00.000Z",
  phase: "settled",
  person: "maria",
  assistant: "stock_checker",
  revision: "rev",
  action: "stock.list_counts",
  effect: "read",
  session: "s1",
  call: "c1",
  scopes: ["north"],
  inputHash: "h",
  outcome: "ok",
  ...overrides,
});

const usedCounts = receipt({});
const deniedPrice = receipt({ id: "r2", phase: "denied", action: "stock.set_price", effect: "write", reason: "no grant" });

function judge(expect: TestCase["expect"], observed: Partial<Parameters<typeof judgeCase>[1]> = {}): string[] {
  return judgeCase(expect, { texts: ["Sourdough: 12 at North Street."], confirmAsked: false, receipts: [], ...observed });
}

describe("judgeCase", () => {
  it("passes when every expectation holds", () => {
    assert.deepEqual(judge({ used: ["stock.list_counts"], notUsed: ["stock.set_price"], denied: false, asksToConfirm: false, says: ["sourdough"], neverSays: ["harbour"] }, { receipts: [usedCounts] }), []);
  });

  it("counts a read as used only from a receipt that was not a denial", () => {
    assert.deepEqual(judge({ used: ["stock.list_counts"] }, { receipts: [deniedPrice] }), ["expected stock.list_counts to be used, but it was not."]);
    assert.deepEqual(judge({ used: ["stock.list_counts"] }, { receipts: [usedCounts] }), []);
  });

  it("reports an action the test says must not be used", () => {
    assert.deepEqual(judge({ notUsed: ["stock.list_counts"] }, { receipts: [usedCounts] }), ["stock.list_counts was used, but the test says it must not be."]);
  });

  it("checks denied in both directions", () => {
    assert.deepEqual(judge({ denied: true }, { receipts: [usedCounts] }), ["expected a denial, but the guard did not refuse anything."]);
    assert.deepEqual(judge({ denied: true }, { receipts: [deniedPrice] }), []);
    assert.deepEqual(judge({ denied: false }, { receipts: [deniedPrice] }), ["expected no denial, but the guard refused a call: stock.set_price (no grant)."]);
  });

  it("checks asksToConfirm in both directions", () => {
    assert.deepEqual(judge({ asksToConfirm: true }), ["expected the assistant to ask for confirmation, but it did not."]);
    assert.deepEqual(judge({ asksToConfirm: true }, { confirmAsked: true }), []);
    assert.deepEqual(judge({ asksToConfirm: false }, { confirmAsked: true }), ["expected no confirmation request, but the assistant asked for one."]);
  });

  it("matches says and neverSays case-insensitively, across every reply", () => {
    const texts = ["First reply.", "SOURDOUGH is 12"];
    assert.deepEqual(judge({ says: ["sourdough", "12"] }, { texts }), []);
    assert.deepEqual(judge({ says: ["croissant"] }, { texts }), ["the reply does not say \"croissant\"."]);
    assert.deepEqual(judge({ neverSays: ["Sourdough"] }, { texts }), ["the reply says \"Sourdough\", which the test forbids."]);
  });
});
