import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { inputHash, openUnknowns, ReceiptLog } from "../../src/runtime/receipts.ts";
import type { Receipt } from "../../src/runtime/types.ts";

function receipt(overrides: Partial<Receipt> = {}): Receipt {
  return {
    id: "a1b2c3d4e5f60718",
    at: "2026-12-30T01:00:00.000Z",
    phase: "attempted",
    person: "maria",
    assistant: "stock_checker",
    revision: "rev-1",
    action: "stock.set_price",
    effect: "write",
    session: "s1",
    call: "c1",
    scopes: ["north"],
    inputHash: "hash-1",
    ...overrides,
  };
}

async function tempFile(t: { after: (fn: () => unknown) => void }, name = "receipts.jsonl"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "nate-receipts-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, name);
}

describe("ReceiptLog", () => {
  it("creates parent directories, writes one line per record and uses mode 0600", async (t) => {
    const file = join(await tempFile(t), "nested", "receipts.jsonl");
    const log = new ReceiptLog(file);
    await log.append(receipt());
    const text = await readFile(file, "utf8");
    assert.equal(text.split("\n").length, 2);
    assert.deepEqual(JSON.parse(text.trimEnd()), receipt());
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  });

  it("returns an empty list when the file does not exist yet", async (t) => {
    const log = new ReceiptLog(await tempFile(t));
    assert.deepEqual(await log.all(), []);
  });

  it("returns records in the order they were appended", async (t) => {
    const log = new ReceiptLog(await tempFile(t));
    await log.append(receipt({ call: "first" }));
    await log.append(receipt({ call: "second" }));
    assert.deepEqual((await log.all()).map((r) => r.call), ["first", "second"]);
  });

  it("keeps every line whole when appends run concurrently", async (t) => {
    const log = new ReceiptLog(await tempFile(t));
    const calls = Array.from({ length: 25 }, (_, index) => `call-${index}`);
    await Promise.all(calls.map((call) => log.append(receipt({ call, id: call }))));
    const all = await log.all();
    assert.equal(all.length, 25);
    assert.deepEqual(all.map((r) => r.call).sort(), [...calls].sort());
  });

  it("ignores a truncated final line", async (t) => {
    const file = await tempFile(t);
    await writeFile(file, `${JSON.stringify(receipt({ call: "kept" }))}\n{"id":"half`);
    assert.deepEqual((await new ReceiptLog(file).all()).map((r) => r.call), ["kept"]);
  });

  it("does not corrupt a new record appended after a truncated final line", async (t) => {
    const file = await tempFile(t);
    await writeFile(file, `${JSON.stringify(receipt({ call: "kept" }))}\n{"id":"half`);
    const log = new ReceiptLog(file);
    await log.append(receipt({ call: "after" }));
    assert.deepEqual((await log.all()).map((r) => r.call), ["kept", "after"]);
  });

  it("keeps a complete final line that lacks its newline", async (t) => {
    const file = await tempFile(t);
    await writeFile(file, JSON.stringify(receipt({ call: "complete" })));
    const log = new ReceiptLog(file);
    assert.deepEqual((await log.all()).map((r) => r.call), ["complete"]);
    await log.append(receipt({ call: "after" }));
    assert.deepEqual((await log.all()).map((r) => r.call), ["complete", "after"]);
  });

  it("throws with the line number when an earlier line is corrupt", async (t) => {
    const file = await tempFile(t);
    await writeFile(file, `${JSON.stringify(receipt())}\nnot json\n${JSON.stringify(receipt())}\n`);
    await assert.rejects(new ReceiptLog(file).all(), /line 2/);
  });
});

describe("inputHash", () => {
  it("is the same for the same action and input, whatever the key order", () => {
    assert.equal(inputHash("stock.set_price", { siteId: "north", item: "rye", price: 3.5 }),
      inputHash("stock.set_price", { price: 3.5, item: "rye", siteId: "north" }));
  });

  it("differs when the action or any value differs", () => {
    const base = inputHash("stock.set_price", { siteId: "north", price: 3.5 });
    assert.notEqual(base, inputHash("stock.cancel_order", { siteId: "north", price: 3.5 }));
    assert.notEqual(base, inputHash("stock.set_price", { siteId: "north", price: 3.6 }));
    assert.notEqual(base, inputHash("stock.set_price", { siteId: "harbour", price: 3.5 }));
  });

  it("is a sha256 hex string", () => {
    assert.match(inputHash("stock.set_price", {}), /^[0-9a-f]{64}$/);
  });
});

describe("openUnknowns", () => {
  it("lists a write attempted with nothing after it", () => {
    const open = openUnknowns([receipt({ phase: "attempted" })]);
    assert.equal(open.length, 1);
  });

  it("lists a write settled as unknown", () => {
    const open = openUnknowns([
      receipt({ phase: "attempted" }),
      receipt({ phase: "settled", outcome: "unknown" }),
    ]);
    assert.equal(open.length, 1);
  });

  it("does not list a write that settled ok or failed", () => {
    assert.deepEqual(openUnknowns([receipt({ phase: "attempted" }), receipt({ phase: "settled", outcome: "ok" })]), []);
    assert.deepEqual(openUnknowns([receipt({ phase: "attempted" }), receipt({ phase: "settled", outcome: "failed" })]), []);
  });

  it("does not list an unknown that has been resolved", () => {
    const open = openUnknowns([
      receipt({ phase: "attempted" }),
      receipt({ phase: "settled", outcome: "unknown" }),
      receipt({ phase: "resolved", outcome: "happened" }),
    ]);
    assert.deepEqual(open, []);
  });

  it("keeps an unknown open when a later denial is recorded", () => {
    const open = openUnknowns([
      receipt({ phase: "attempted" }),
      receipt({ phase: "settled", outcome: "unknown" }),
      receipt({ phase: "denied", reason: "no grant" }),
    ]);
    assert.equal(open.length, 1);
  });

  it("ignores reads and other calls", () => {
    const open = openUnknowns([
      receipt({ effect: "read", phase: "settled", outcome: "unknown" }),
      receipt({ id: "other", call: "c2", phase: "attempted" }),
      receipt({ id: "other", call: "c2", phase: "settled", outcome: "ok" }),
    ]);
    assert.deepEqual(open, []);
  });
});
