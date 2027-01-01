import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { describe, it } from "node:test";
import { ReceiptLog } from "../../src/runtime/receipts.ts";
import type { Receipt } from "../../src/runtime/types.ts";
import { call, harness, TOKEN, withAction } from "./support/guard-harness.ts";
import { respondJson } from "./support/business-server.ts";

const price = { siteId: "north", item: "rye", price: 3.5 };
const saved = respondJson(200, { siteId: "north", item: "rye", price: 3.5, updatedBy: "maria" });
const writeCall = (overrides: Parameters<typeof call>[0] = {}) => call({ actionId: "stock.set_price", input: price, ...overrides });

function receiptId(session: string, callId: string, actionId: string): string {
  return createHash("sha256").update(`${session}\0${callId}\0${actionId}`).digest("hex").slice(0, 16);
}

async function receiptsOf(file: string): Promise<Receipt[]> {
  return new ReceiptLog(file).all();
}

describe("guard: direct writes", () => {
  it("sends with an idempotency key equal to the receipt id and returns only the allowed fields", async (t) => {
    const h = await harness(t, { handler: saved });
    const result = await h.guard.run(writeCall({ session: "s9", call: "c9" }));
    assert.deepEqual(result, { status: "ok", data: { siteId: "north", item: "rye", price: 3.5 } });
    assert.equal(h.server.requests.length, 1);
    const seen = h.server.requests[0]!;
    assert.equal(seen.method, "PUT");
    assert.equal(seen.headers["idempotency-key"], receiptId("s9", "c9", "stock.set_price"));
    assert.deepEqual(JSON.parse(seen.body), { price: 3.5 });
    assert.equal(seen.headers.authorization, `Bearer ${TOKEN}`);
    const phases = (await receiptsOf(h.receiptsFile)).map((r) => [r.phase, r.outcome]);
    assert.deepEqual(phases, [["attempted", undefined], ["settled", "ok"]]);
  });

  it("reports ok with details withheld, and does not say accepted, when the reply is outside scope and nothing confirms it", async (t) => {
    const h = await harness(t, { handler: respondJson(200, { siteId: "harbour", item: "rye", price: 3.5 }) });
    const result = await h.guard.run(writeCall());
    assert.deepEqual(result, { status: "ok", data: { note: "The business system answered without an error. Its details were withheld." } });
  });

  it("returns failed with the HTTP status for a 4xx and allows the change to be asked again", async (t) => {
    let reject = true;
    const h = await harness(t, {
      handler: (request, response, body) => {
        if (reject) {
          response.writeHead(422, { "content-type": "application/json" });
          response.end(JSON.stringify({ error: "price too high for harbour rye" }));
          reject = false;
          return;
        }
        saved(request, response, body);
      },
    });
    const first = await h.guard.run(writeCall({ call: "c1" }));
    assert.deepEqual(first, { status: "failed", reason: "stock.set_price returned HTTP 422.", httpStatus: 422 });
    assert.equal(JSON.stringify(first).includes("too high"), false);
    const second = await h.guard.run(writeCall({ call: "c2" }));
    assert.equal(second.status, "ok");
    assert.equal(h.server.requests.length, 2);
  });
});

describe("guard: writes with an uncertain outcome", () => {
  it("a 500 on a write is unknown, and the same change is then denied with a new call id", async (t) => {
    const h = await harness(t, { handler: respondJson(500, { error: "boom" }) });
    const first = await h.guard.run(writeCall({ call: "c1" }));
    assert.equal(first.status, "unknown");
    const unknownReceipt = first.status === "unknown" ? first.receipt : "";
    assert.equal(unknownReceipt, receiptId("session-1", "c1", "stock.set_price"));

    const again = await h.guard.run(writeCall({ call: "c2" }));
    assert.equal(again.status, "denied");
    assert.match((again as { reason: string }).reason, new RegExp(unknownReceipt));
    assert.equal(h.server.requests.length, 1);
  });

  it("a lost reply is unknown, and the same change asked again with a new call id is blocked", async (t) => {
    const h = await harness(t, { handler: (request) => request.socket.destroy(), timeoutMs: 150 });
    const first = await h.guard.run(writeCall({ call: "c1" }));
    assert.equal(first.status, "unknown");
    const again = await h.guard.run(writeCall({ call: "c2" }));
    assert.equal(again.status, "denied");
    assert.equal(h.server.requests.length, 1);
  });

  it("an HTTP 408 is unknown", async (t) => {
    const h = await harness(t, { handler: respondJson(408, {}) });
    assert.equal((await h.guard.run(writeCall())).status, "unknown");
  });

  it("a 2xx with a body that is not JSON is unknown", async (t) => {
    const h = await harness(t, {
      handler: (_request, response) => {
        response.writeHead(200, { "content-type": "text/html" });
        response.end("<html>done?</html>");
      },
    });
    assert.equal((await h.guard.run(writeCall())).status, "unknown");
  });

  it("an unresolved unknown blocks the same input from every person", async (t) => {
    const h = await harness(t, { handler: respondJson(503, {}) });
    await h.guard.run(writeCall({ call: "c1" }));
    const decision = await h.guard.decide("maria", "stock.set_price", price);
    assert.equal(decision.decision, "deny");
    assert.match((decision as { reason: string }).reason, /unresolved/);
    assert.equal(h.server.requests.length, 1);
  });

  it("two identical writes at the same time send only once", async (t) => {
    const h = await harness(t, {
      handler: (_request, response) => {
        setTimeout(() => respondJson(500, {})(_request, response, ""), 100);
      },
    });
    const [first, second] = await Promise.all([
      h.guard.run(writeCall({ call: "c1" })),
      h.guard.run(writeCall({ call: "c2" })),
    ]);
    const statuses = [first.status, second.status].sort();
    assert.deepEqual(statuses, ["denied", "unknown"]);
    assert.equal(h.server.requests.length, 1);
  });
});

describe("guard: what a 2xx reply proves", () => {
  const confirmed = (equals: boolean | string | number = true) => withAction("stock.set_price", {
    response: { scopeField: "siteId", fields: ["siteId", "item", "price"], success: { field: "saved", equals } },
  });

  it("a 202 is unknown: the change was received but has not finished, so it is never sent again", async (t) => {
    const h = await harness(t, { handler: respondJson(202, {}) });
    const first = await h.guard.run(writeCall({ call: "c1" }));
    assert.equal(first.status, "unknown");
    assert.match((first as { reason: string }).reason, /received the change, but .* not finished/);
    assert.equal((await h.guard.run(writeCall({ call: "c2" }))).status, "denied");
    assert.equal(h.server.requests.length, 1);
  });

  it("with response.success, a confirming reply is ok and its allowed fields are returned", async (t) => {
    const h = await harness(t, { adjust: confirmed(), handler: respondJson(200, { saved: true, siteId: "north", item: "rye", price: 3.5, updatedBy: "maria" }) });
    assert.deepEqual(await h.guard.run(writeCall()), { status: "ok", data: { siteId: "north", item: "rye", price: 3.5 } });
  });

  it("with response.success, a reply that does not confirm the change is failed, and its text is never shown", async (t) => {
    const h = await harness(t, { adjust: confirmed(), handler: respondJson(200, { saved: false, error: "price too high for harbour rye" }) });
    const result = await h.guard.run(writeCall());
    assert.deepEqual(result, { status: "failed", reason: "stock.set_price was answered, but the business system did not confirm it." });
    assert.equal(JSON.stringify(result).includes("too high"), false);
  });

  it("with response.success, a reply without the field is unknown, because the system did not say", async (t) => {
    const h = await harness(t, { adjust: confirmed(), handler: respondJson(200, { siteId: "north", item: "rye", price: 3.5 }) });
    assert.equal((await h.guard.run(writeCall())).status, "unknown");
  });

  it("with response.success, a confirmed change whose details are outside scope says it was accepted", async (t) => {
    const h = await harness(t, { adjust: confirmed(), handler: respondJson(200, { saved: true, siteId: "harbour" }) });
    assert.deepEqual(await h.guard.run(writeCall()), { status: "ok", data: { note: "The change was accepted. Its details were withheld." } });
  });

  it("with response.success set to a text value, the reply must carry that exact value", async (t) => {
    const h = await harness(t, { adjust: confirmed("done"), handler: respondJson(200, { saved: "DONE", siteId: "north", item: "rye", price: 3.5 }) });
    assert.equal((await h.guard.run(writeCall())).status, "failed");
  });

  for (const body of [{ success: false }, { ok: false }, { error: "no stock for rye" }, { errors: ["bad price"] }]) {
    it(`without response.success, a 2xx reply ${JSON.stringify(body)} is unknown, names the setting, and does not repeat the text`, async (t) => {
      const h = await harness(t, { handler: respondJson(200, body) });
      const result = await h.guard.run(writeCall({ call: "c1" }));
      assert.equal(result.status, "unknown");
      assert.match((result as { reason: string }).reason, /response\.success/);
      assert.equal(JSON.stringify(result).includes("rye"), false);
      assert.equal((await h.guard.run(writeCall({ call: "c2" }))).status, "denied");
    });
  }

  it("without response.success, empty error fields do not count as an error", async (t) => {
    const h = await harness(t, { handler: respondJson(200, { ok: true, success: true, error: null, errors: [], siteId: "north", item: "rye", price: 3.5 }) });
    assert.deepEqual(await h.guard.run(writeCall()), { status: "ok", data: { siteId: "north", item: "rye", price: 3.5 } });
  });
});

describe("guard: replay and restarts", () => {
  it("the same call id replayed after a restart returns the stored outcome and sends nothing", async (t) => {
    const h = await harness(t, { handler: saved });
    assert.equal((await h.guard.run(writeCall({ call: "c1" }))).status, "ok");
    const restarted = h.restart();
    const replay = await restarted.run(writeCall({ call: "c1" }));
    assert.deepEqual(replay, { status: "ok", data: { note: "This change was already sent, and the business system answered without an error. It was not sent again." } });
    assert.equal(h.server.requests.length, 1);
  });

  it("the same call id replayed after a crash between attempt and send sends nothing and reports unknown", async (t) => {
    const h = await harness(t, { handler: saved });
    const id = receiptId("session-1", "c1", "stock.set_price");
    await new ReceiptLog(h.receiptsFile).append({
      id,
      at: "2026-12-30T01:00:00.000Z",
      phase: "attempted",
      person: "maria",
      assistant: "stock_checker",
      revision: "rev-1",
      action: "stock.set_price",
      effect: "write",
      session: "session-1",
      call: "c1",
      scopes: ["north"],
      inputHash: "ignored-for-this-test",
    });
    const replay = await h.restart().run(writeCall({ call: "c1" }));
    assert.equal(replay.status, "unknown");
    assert.equal(replay.status === "unknown" ? replay.receipt : "", id);
    assert.equal(h.server.requests.length, 0);
  });

  it("the same call id replayed after a lost reply stays unknown and is not sent again", async (t) => {
    const h = await harness(t, { handler: (request) => request.socket.destroy(), timeoutMs: 150 });
    assert.equal((await h.guard.run(writeCall({ call: "c1" }))).status, "unknown");
    const replay = await h.restart().run(writeCall({ call: "c1" }));
    assert.equal(replay.status, "unknown");
    assert.equal(h.server.requests.length, 1);
  });
});

describe("guard: attempt and settlement records", () => {
  it("a write whose attempt cannot be recorded is failed and sends nothing", async (t) => {
    class BrokenAttempts extends ReceiptLog {
      override async append(receipt: Receipt): Promise<void> {
        if (receipt.phase === "attempted") throw new Error("disk full");
        return super.append(receipt);
      }
    }
    const h = await harness(t, { handler: saved, receipts: (file) => new BrokenAttempts(file) });
    const result = await h.guard.run(writeCall());
    assert.equal(result.status, "failed");
    assert.equal(h.server.requests.length, 0);
  });

  it("a successful write whose settlement cannot be recorded is unknown", async (t) => {
    class BrokenSettlements extends ReceiptLog {
      override async append(receipt: Receipt): Promise<void> {
        if (receipt.phase === "settled") throw new Error("disk full");
        return super.append(receipt);
      }
    }
    const h = await harness(t, { handler: saved, receipts: (file) => new BrokenSettlements(file) });
    const result = await h.guard.run(writeCall());
    assert.equal(result.status, "unknown");
    assert.equal(h.server.requests.length, 1);
  });

  it("a write sends nothing when the receipts file is corrupt", async (t) => {
    const h = await harness(t, { handler: saved });
    await mkdir(dirname(h.receiptsFile), { recursive: true });
    await writeFile(h.receiptsFile, "not json\nmore\n");
    const result = await h.guard.run(writeCall());
    assert.equal(result.status, "failed");
    assert.equal(h.server.requests.length, 0);
  });
});

describe("guard: resolve", () => {
  it("an unknown resolved as happened no longer blocks the same input", async (t) => {
    const h = await harness(t, { handler: respondJson(500, {}) });
    const first = await h.guard.run(writeCall({ call: "c1" }));
    assert.equal(first.status, "unknown");
    await h.guard.resolve(first.status === "unknown" ? first.receipt : "", "happened", "maria");
    const again = await h.guard.decide("maria", "stock.set_price", price);
    assert.equal(again.decision, "allow");
  });

  it("an unknown resolved as did not happen lets the change be asked again", async (t) => {
    const h = await harness(t, { handler: respondJson(500, {}) });
    const first = await h.guard.run(writeCall({ call: "c1" }));
    await h.guard.resolve(first.status === "unknown" ? first.receipt : "", "did_not_happen", "maria");
    const again = await h.guard.run(writeCall({ call: "c2" }));
    assert.equal(again.status, "unknown");
    assert.equal(h.server.requests.length, 2);
  });

  it("refuses to resolve a receipt that is not an open unknown", async (t) => {
    const h = await harness(t, { handler: saved });
    await h.guard.run(writeCall({ call: "c1" }));
    await assert.rejects(h.guard.resolve(receiptId("session-1", "c1", "stock.set_price"), "happened", "maria"), /not an open unknown/);
    await assert.rejects(h.guard.resolve("0123456789abcdef", "happened", "maria"), /not an open unknown/);
  });
});

describe("guard: a redirect after a write", () => {
  it("is unknown, because many systems redirect after saving", async (t) => {
    const h = await harness(t, { handler: (_request, response) => { response.writeHead(303, { location: "/done" }).end(); } });
    const result = await h.guard.run(writeCall({ call: "c1" }));
    assert.equal(result.status, "unknown");
    assert.equal((await h.guard.run(writeCall({ call: "c2" }))).status, "denied");
    assert.equal(h.server.requests.length, 1);
  });
});
