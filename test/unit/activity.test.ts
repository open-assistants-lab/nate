/** What the business's own app can list: each change once, with how it ended and never a value. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { changesIn, mintWebToken, verifyWebClaims, verifyWebToken, type Receipt } from "../../src/runtime/index.ts";

const receipt = (id: string, phase: Receipt["phase"], rest: Partial<Receipt> = {}): Receipt => ({
  id, phase, at: `2027-01-02T00:00:0${rest.at ?? 0}.000Z`, person: "maria", assistant: "a", revision: "r", action: "shop.set_price", effect: "write", session: "s", call: "c", scopes: ["north"], inputHash: "hash", ...(({ at: _at, ...other }) => other)(rest),
});

test("each change appears once, as it ended, newest first", () => {
  const changes = changesIn([
    receipt("done", "asked"), receipt("done", "attempted"), receipt("done", "settled", { outcome: "ok", at: "1" }),
    receipt("lost", "attempted"), receipt("lost", "settled", { outcome: "unknown", at: "2", reason: "No reply." }),
    receipt("checked", "attempted"), receipt("checked", "settled", { outcome: "unknown" }), receipt("checked", "resolved", { outcome: "did_not_happen", by: "olive", at: "3" }),
    receipt("crashed", "attempted", { at: "4" }),
  ]);
  assert.deepEqual(changes.map((c) => [c.receipt, c.outcome, c.settledBy]), [["crashed", "unknown", undefined], ["checked", "not_done", "olive"], ["lost", "unknown", undefined], ["done", "done", undefined]]);
  assert.doesNotMatch(JSON.stringify(changes), /hash|session|inputHash/);
});

test("reads, refusals and unanswered questions are not changes", () => {
  assert.deepEqual(changesIn([receipt("a", "settled", { effect: "read", outcome: "ok" }), receipt("b", "denied"), receipt("c", "asked")]), []);
});

test("only an exact manage claim in a good token lets someone manage changes", () => {
  const opts = { assistant: "a", secret: "s".repeat(32) };
  assert.deepEqual(verifyWebClaims(mintWebToken({ person: "maria", ...opts }), opts), { person: "maria", manage: false });
  assert.deepEqual(verifyWebClaims(mintWebToken({ person: "7", from: "hub", manage: true, ...opts }), opts), { person: "hub:7", manage: true });
  assert.equal(verifyWebToken(mintWebToken({ person: "maria", manage: true, ...opts }), opts), "maria");
  assert.deepEqual(verifyWebClaims(mintWebToken({ person: "maria", manage: "yes" as unknown as boolean, ...opts }), opts), { person: "maria", manage: false });
  assert.equal(verifyWebClaims(mintWebToken({ person: "maria", manage: true, ...opts, assistant: "b" }), opts), undefined);
});
