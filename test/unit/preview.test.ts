/** Look before you change. Three unrelated systems, and nothing about any of them in Nate's code. */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { ReceiptLog, createGuard, usedActions, type CompiledAction, type Guard, type Person } from "../../src/runtime/index.ts";

const records: Record<string, unknown> = {};
const writes: { path: string; body: unknown }[] = [];
let failReads = false;
let lose: "no" | "after" | "before" = "no";
const server = createServer(async (req, res) => {
  const send = (status: number, value: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
  if (req.method === "GET") return failReads ? send(500, { error: "secret detail" }) : send(req.url! in records ? 200 : 404, records[req.url!] ?? {});
  let text = "";
  for await (const chunk of req) text += chunk;
  writes.push({ path: req.url!, body: JSON.parse(text || "{}") });
  if (lose !== "no") {
    if (lose === "after") Object.assign(records[req.url!] as object, JSON.parse(text || "{}"));
    return void req.socket.destroy();
  }
  send(200, { saved: true });
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const dir = await mkdtemp(join(tmpdir(), "nate-preview-"));
after(async () => { server.close(); await rm(dir, { recursive: true, force: true }); });

const text = { type: "string" };
const param = (name: string, where: "path" | "body", schema: Record<string, unknown> = text, required = true) => ({ name, in: where, required, schema });
const base = { baseUrl, auth: { type: "none" as const }, response: {} };
const action = (id: string, rest: Partial<CompiledAction>): CompiledAction => ({ ...base, id, toolName: id.replace(".", "_"), system: id.split(".")[0]!, description: id, effect: "read", method: "GET", path: "/", params: [], ...rest });

const actions: CompiledAction[] = [
  action("shop.get_price", { path: "/prices/{itemId}", params: [param("itemId", "path")], response: { fields: ["itemName", "price"] }, hidden: true }),
  action("shop.set_price", {
    description: "Change a price", effect: "write", method: "PUT", path: "/prices/{itemId}", params: [param("itemId", "path"), param("price", "body", { type: "number" }), param("note", "body", text, false)],
    preview: { lookup: "shop.get_price", with: { itemId: "itemId" }, title: ["itemName"], changes: [{ label: "Price", now: "price", after: "price" }] },
  }),
  action("salon.list_bookings", { path: "/bookings", response: { items: "rows" }, hidden: true }),
  action("salon.move_booking", {
    description: "Move a booking", effect: "write", method: "PATCH", path: "/bookings/{ref}", params: [param("ref", "path"), param("startsAt", "body")],
    preview: { lookup: "salon.list_bookings", with: {}, find: { ref: "ref" }, title: ["customer", "service"], changes: [{ label: "Starts", now: "startsAt", after: "startsAt" }] },
  }),
  action("salon.cancel_booking", {
    description: "Cancel a booking", effect: "write", method: "DELETE", path: "/bookings/{ref}", params: [param("ref", "path")],
    preview: { lookup: "salon.list_bookings", with: {}, find: { ref: "ref" }, title: ["customer"], changes: [{ label: "Status", now: "status", becomes: "cancelled" }] },
  }),
  action("hub.get_login", { path: "/logins/{loginId}", params: [param("loginId", "path")], hidden: true }),
  action("hub.list_shops", { path: "/shops", response: { items: "" }, hidden: true }),
  action("hub.set_shops", {
    description: "Change shop access", effect: "write", method: "PUT", path: "/logins/{loginId}", params: [param("loginId", "path"), param("shopIds", "body", { type: "array", items: text })],
    preview: { lookup: "hub.get_login", with: { loginId: "loginId" }, title: ["name", "email"], changes: [{ label: "Shops", now: "shopIds", after: "shopIds", names: { lookup: "hub.list_shops", with: {}, id: "id", name: "name" } }] },
  }),
];
const everything = (): Person => ({ id: "ana", name: "Ana", grants: actions.map((a) => ({ action: a.id, scopes: "*" as const })) });

let person: Person, guard: Guard, file: string, n = 0;
const open = () => createGuard({ config: { business: "b", timezone: "UTC", assistant: "a", name: "A", revision: "r", actions }, loadPeople: async () => ({ ana: person }), receipts: new ReceiptLog(file), env: {} });
beforeEach(() => {
  person = everything();
  file = join(dir, `${++n}.jsonl`);
  failReads = false;
  lose = "no";
  writes.length = 0;
  for (const key of Object.keys(records)) delete records[key];
  records["/prices/sour"] = { itemName: "Sourdough", price: 8, cost: 3.1 };
  records["/bookings"] = { rows: [{ ref: "B1", customer: "Priya", service: "Cut", startsAt: "10:00", status: "booked" }, { ref: "B2", customer: "Tom", service: "Colour", startsAt: "11:00", status: "booked" }] };
  records["/logins/7f3a"] = { name: "Maria Lopez", email: "maria@harbour.example", shopIds: [] };
  records["/shops"] = [{ id: "c41e", name: "North" }, { id: "9be0", name: "East" }];
  guard = open();
});

const ask = (actionId: string, input: unknown, call = "c1") => guard.preview({ personId: "ana", actionId, input, session: "s", call });
const confirm = (actionId: string, input: unknown, call = "c1") => guard.run({ personId: "ana", actionId, input, session: "s", call, confirmed: true });
async function shown(actionId: string, input: unknown): Promise<string> {
  const preview = await ask(actionId, input);
  assert.equal(preview.status, "ready", JSON.stringify(preview));
  return (preview as { text: string }).text;
}
async function refused(actionId: string, input: unknown): Promise<string> {
  const preview = await ask(actionId, input);
  assert.equal(preview.status, "refused", JSON.stringify(preview));
  return (preview as { reason: string }).reason;
}

test("a price: the record's own name, and now → after", async () => {
  assert.equal(await shown("shop.set_price", { itemId: "sour", price: 9 }), "Change a price (shop.set_price)\nSourdough\nPrice: 8 → 9\nitemId: sour");
  assert.equal((await confirm("shop.set_price", { itemId: "sour", price: 9 })).status, "ok");
  assert.deepEqual(writes, [{ path: "/prices/sour", body: { price: 9 } }]);
});

test("a booking: the one row that matches", async () => {
  assert.equal(await shown("salon.move_booking", { ref: "B2", startsAt: "14:30" }), "Move a booking (salon.move_booking)\nTom, Colour\nStarts: 11:00 → 14:30\nref: B2");
});

test("a change whose result is fixed, such as cancelling", async () => {
  assert.match(await shown("salon.cancel_booking", { ref: "B1" }), /^Status: booked → cancelled$/m);
});

test("access: ids are shown by the names the system gives them", async () => {
  assert.equal(await shown("hub.set_shops", { loginId: "7f3a", shopIds: ["c41e", "9be0"] }), "Change shop access (hub.set_shops)\nMaria Lopez, maria@harbour.example\nShops: (none) → North, East\nloginId: 7f3a");
  records["/logins/7f3a"] = { name: "Maria Lopez", email: "m", shopIds: ["gone"] };
  assert.match((await ask("hub.set_shops", { loginId: "7f3a", shopIds: ["c41e"] }, "c2") as { text: string }).text, /^Shops: gone → North$/m);
});

test("two things with one name are told apart by their ids, and an id that does not exist is refused", async () => {
  records["/shops"] = [{ id: "c41e", name: "North" }, { id: "9be0", name: "North" }];
  assert.match(await shown("hub.set_shops", { loginId: "7f3a", shopIds: ["c41e"] }), /→ North \[c41e\]$/m);
  assert.match(await refused("hub.set_shops", { loginId: "7f3a", shopIds: ["zzz"] }), /Shops/);
});

test("every value that will be sent is shown, even one the definition does not mention", async () => {
  assert.match(await shown("shop.set_price", { itemId: "sour", price: 9, note: "and tell everyone" }), /^note: and tell everyone$/m);
});

test("a value cannot pass for another line, an arrow or nothing at all", async () => {
  records["/prices/sour"] = { itemName: "Sourdough\nPrice: 1 → 1", price: "(none)" };
  const text = await shown("shop.set_price", { itemId: "sour", price: 9, note: "5 → 6" });
  assert.equal(text.split("\n").length, 5);
  assert.match(text, /^Price: "\(none\)" → 9$/m);
  assert.match(text, /^note: "5 → 6"$/m);
});

test("a record's name cannot pass for a value", async () => {
  records["/prices/sour"] = { itemName: "Price: 1", price: 8 };
  assert.equal((await shown("shop.set_price", { itemId: "sour", price: 9 })).split("\n")[1], '"Price: 1"');
});

test("a record named by a list reads as one", async () => {
  records["/prices/sour"] = { itemName: ["Rye", "Small, sliced"], price: 8 };
  assert.equal((await shown("shop.set_price", { itemId: "sour", price: 9 })).split("\n")[1], 'Rye, "Small, sliced"');
});

test("a value that stays the same says so", async () => {
  assert.match(await shown("shop.set_price", { itemId: "sour", price: 8 }), /^Price: 8 \(no change\)$/m);
});

test("if the record changed after it was shown, nothing is sent, and asking again shows the new values", async () => {
  await shown("shop.set_price", { itemId: "sour", price: 9 });
  records["/prices/sour"] = { itemName: "Sourdough", price: 12 };
  const result = await confirm("shop.set_price", { itemId: "sour", price: 9 });
  assert.equal(result.status, "failed");
  assert.match((result as { reason: string }).reason, /changed after it was shown/);
  assert.doesNotMatch(JSON.stringify(result), /12|Sourdough/);
  assert.deepEqual(writes, []);
  const again = (await ask("shop.set_price", { itemId: "sour", price: 9 }, "c2") as { text: string }).text.split("\n");
  assert.match(again[1]!, /^Note: this changed after you were last asked/);
  assert.equal(again[3], "Price: 12 → 9");
  assert.doesNotMatch((await ask("shop.set_price", { itemId: "sour", price: 9 }, "c3") as { text: string }).text, /Note:/, "they have read it since");
  assert.equal((await confirm("shop.set_price", { itemId: "sour", price: 9 }, "c2")).status, "ok");
});

test("a change to something that was not shown does not get in the way", async () => {
  await shown("shop.set_price", { itemId: "sour", price: 9 });
  records["/prices/sour"] = { itemName: "Sourdough", price: 8, cost: 99 };
  assert.equal((await confirm("shop.set_price", { itemId: "sour", price: 9 })).status, "ok");
});

test("text and a number that look alike are not the same record", async () => {
  await shown("shop.set_price", { itemId: "sour", price: 9 });
  records["/prices/sour"] = { itemName: "Sourdough", price: "8" };
  assert.equal((await confirm("shop.set_price", { itemId: "sour", price: 9 })).status, "failed");
});

test("a yes counts only for the input that was shown, and only if something was shown", async () => {
  assert.equal((await confirm("shop.set_price", { itemId: "sour", price: 9 })).status, "failed");
  await shown("shop.set_price", { itemId: "sour", price: 9 });
  assert.equal((await confirm("shop.set_price", { itemId: "sour", price: 90 })).status, "failed");
  assert.deepEqual(writes, []);
});

test("it still holds after a restart", async () => {
  await shown("shop.set_price", { itemId: "sour", price: 9 });
  guard = open();
  assert.equal((await confirm("shop.set_price", { itemId: "sour", price: 9 })).status, "ok");
  await shown("salon.cancel_booking", { ref: "B1" });
  (records["/bookings"] as { rows: { status: string }[] }).rows[0]!.status = "done";
  guard = open();
  assert.equal((await confirm("salon.cancel_booking", { ref: "B1" })).status, "failed");
});

test("asking about the same call again never replaces what was shown", async () => {
  await shown("shop.set_price", { itemId: "sour", price: 9 });
  records["/prices/sour"] = { itemName: "Sourdough", price: 12 };
  assert.match(await refused("shop.set_price", { itemId: "sour", price: 9 }), /changed after it was shown/);
});

test("a call already sent is not sent again, whatever the record says now", async () => {
  await shown("shop.set_price", { itemId: "sour", price: 9 });
  await confirm("shop.set_price", { itemId: "sour", price: 9 });
  records["/prices/sour"] = { itemName: "Sourdough", price: 9 };
  assert.equal((await confirm("shop.set_price", { itemId: "sour", price: 9 })).status, "ok");
  assert.equal(writes.length, 1);
});

test("nobody is asked when the record cannot be shown, and the reason holds nothing from the system", async () => {
  assert.match(await refused("salon.move_booking", { ref: "B9", startsAt: "1" }), /no record/i);
  (records["/bookings"] as { rows: unknown[] }).rows.push({ ref: "B2", customer: "Zoe" });
  assert.match(await refused("salon.move_booking", { ref: "B2", startsAt: "1" }), /more than one/i);
  records["/prices/sour"] = { itemName: "Sourdough" };
  assert.match(await refused("shop.set_price", { itemId: "sour", price: 9 }), /price/);
  failReads = true;
  assert.doesNotMatch(await refused("shop.set_price", { itemId: "sour", price: 9 }), /secret detail/);
  assert.deepEqual(writes, []);
});

test("the lookup runs with the person's own access", async () => {
  person.grants = person.grants.filter((grant) => grant.action !== "shop.get_price");
  assert.match(await refused("shop.set_price", { itemId: "sour", price: 9 }), /no grant for shop\.get_price/);
  person = everything();
  await shown("shop.set_price", { itemId: "sour", price: 9 });
  person.grants = person.grants.filter((grant) => grant.action !== "shop.get_price");
  assert.equal((await confirm("shop.set_price", { itemId: "sour", price: 9 })).status, "failed");
  assert.deepEqual(writes, []);
});

test("receipts keep a fingerprint of what was shown, never the values", async () => {
  await shown("hub.set_shops", { loginId: "7f3a", shopIds: ["c41e"] });
  await confirm("hub.set_shops", { loginId: "7f3a", shopIds: ["c41e"] });
  const log = await readFile(file, "utf8");
  assert.match(log, /"phase":"asked".*"shown":"[0-9a-f]{64}"/);
  assert.doesNotMatch(log, /Maria|harbour|North|c41e|7f3a"/);
});

test("someone trusted to change it directly is not slowed by a lookup", async () => {
  person.grants = [{ action: "shop.set_price", scopes: "*", mode: "direct" }];
  assert.equal((await guard.run({ personId: "ana", actionId: "shop.set_price", input: { itemId: "sour", price: 9 }, session: "s", call: "c1", confirmed: false })).status, "ok");
});

test("a name the person may not see stops the question, instead of showing nothing", async () => {
  person.grants = person.grants.map((grant) => (grant.action === "shop.get_price" ? { ...grant, fields: ["price"] } : grant));
  assert.match(await refused("shop.set_price", { itemId: "sour", price: 9 }), /no itemName that this person may see/);
});

test("a question that was asked is checked again even if access became direct meanwhile", async () => {
  await shown("shop.set_price", { itemId: "sour", price: 9 });
  records["/prices/sour"] = { itemName: "Sourdough", price: 12 };
  person.grants = person.grants.map((grant) => (grant.action === "shop.set_price" ? { ...grant, mode: "direct" as const } : grant));
  assert.equal((await confirm("shop.set_price", { itemId: "sour", price: 9 })).status, "failed");
  assert.deepEqual(writes, []);
});

test("nobody sees a preview of a change they may not make", async () => {
  person.grants = person.grants.filter((grant) => grant.action !== "shop.set_price");
  assert.match(await refused("shop.set_price", { itemId: "sour", price: 9 }), /no grant for shop\.set_price/);
});

test("what one person was shown is not a yes from another", async () => {
  await shown("shop.set_price", { itemId: "sour", price: 9 });
  const both = createGuard({ config: { business: "b", timezone: "UTC", assistant: "a", name: "A", revision: "r", actions }, loadPeople: async () => ({ ana: person, bo: { ...everything(), id: "bo" } }), receipts: new ReceiptLog(file), env: {} });
  const result = await both.run({ personId: "bo", actionId: "shop.set_price", input: { itemId: "sour", price: 9 }, session: "s", call: "c1", confirmed: true });
  assert.equal(result.status, "failed");
  assert.deepEqual(writes, []);
});

test("names every object has are not mistaken for values", async () => {
  const odd = action("shop.odd", { effect: "write", method: "PUT", path: "/prices/{itemId}", params: [param("itemId", "path"), param("constructor", "body", text, false)],
    preview: { lookup: "shop.get_price", with: { itemId: "itemId" }, title: [], changes: [{ label: "Price", now: "price", after: "constructor" }] } });
  const own = createGuard({ config: { business: "b", timezone: "UTC", assistant: "a", name: "A", revision: "r", actions: [...actions, odd] }, loadPeople: async () => ({ ana: { ...person, grants: [...person.grants, { action: "shop.odd", scopes: "*" as const }] } }), receipts: new ReceiptLog(file), env: {} });
  const preview = await own.preview({ personId: "ana", actionId: "shop.odd", input: { itemId: "sour" }, session: "s", call: "c9" });
  assert.match((preview as { text: string }).text, /^Price: 8$/m);
});

test("looking at the record does not count as the assistant using an action", async () => {
  await shown("shop.set_price", { itemId: "sour", price: 9 });
  assert.deepEqual(usedActions(await new ReceiptLog(file).all()), []);
  await confirm("shop.set_price", { itemId: "sour", price: 9 });
  assert.deepEqual(usedActions(await new ReceiptLog(file).all()), ["shop.set_price"]);
});

test("when the reply is lost, the person hears what the record shows now, and it still waits for someone", async () => {
  await shown("shop.set_price", { itemId: "sour", price: 9 });
  lose = "after";
  const made = await confirm("shop.set_price", { itemId: "sour", price: 9 });
  assert.equal(made.status, "unknown");
  assert.match((made as { reason: string }).reason, /The record now shows the new values/);
  assert.match((await refused("shop.set_price", { itemId: "sour", price: 9 })), /unresolved/);
  assert.match(await readFile(file, "utf8"), /"outcome":"unknown".*now shows the new values/);

  records["/prices/sour"] = { itemName: "Sourdough", price: 8 };
  lose = "before";
  await ask("shop.set_price", { itemId: "sour", price: 7 }, "c2");
  const not = await confirm("shop.set_price", { itemId: "sour", price: 7 }, "c2");
  assert.equal(not.status, "unknown");
  assert.match((not as { reason: string }).reason, /The record does not show the new values/);
  assert.doesNotMatch(JSON.stringify(not), /Sourdough/);
});

test("nothing is concluded when the record already had those values, or cannot be read", async () => {
  lose = "after";
  await shown("shop.set_price", { itemId: "sour", price: 8 });
  assert.doesNotMatch(JSON.stringify(await confirm("shop.set_price", { itemId: "sour", price: 8 })), /The record/);
});

test("the same question comes as data: nothing is null, text is not quoted, and every value is there", async () => {
  const card = async (id: string, input: unknown, call: string) => (await ask(id, input, call) as { card: unknown }).card;
  assert.deepEqual(await card("hub.set_shops", { loginId: "7f3a", shopIds: ["c41e", "9be0"] }, "d1"), {
    action: "hub.set_shops", title: "Change shop access", record: "Maria Lopez, maria@harbour.example", changedSinceAsked: false,
    changes: [{ label: "Shops", now: null, after: "North, East" }], sends: [{ name: "loginId", value: "7f3a" }],
  });
  records["/prices/sour"] = { itemName: 'The "big" one → 2', price: "(none)" };
  assert.deepEqual(await card("shop.set_price", { itemId: "sour", price: 9, note: "a\u202eb" }, "d2"), {
    action: "shop.set_price", title: "Change a price", record: 'The "big" one → 2', changedSinceAsked: false,
    changes: [{ label: "Price", now: "(none)", after: "9" }], sends: [{ name: "itemId", value: "sour" }, { name: "note", value: "a\\u{202e}b" }],
  });
  records["/logins/7f3a"] = { name: "Lopez, Maria", email: "m@x.example", shopIds: [] };
  assert.equal((await card("hub.set_shops", { loginId: "7f3a", shopIds: ["c41e"] }, "d4") as { record: string }).record, '"Lopez, Maria", m@x.example');
  assert.deepEqual((await card("shop.set_price", { itemId: "sour", price: 9, note: "" }, "d5") as { sends: unknown[] }).sends[1], { name: "note", value: '""' }, "sending empty text is not sending nothing");
  assert.deepEqual((await card("salon.cancel_booking", { ref: "B1" }, "d3") as { changes: unknown }).changes, [{ label: "Status", now: "booked", after: "cancelled" }]);
});

test("the data says when the record changed since they were asked", async () => {
  await shown("shop.set_price", { itemId: "sour", price: 9 });
  records["/prices/sour"] = { itemName: "Sourdough", price: 12 };
  await confirm("shop.set_price", { itemId: "sour", price: 9 });
  assert.equal((await ask("shop.set_price", { itemId: "sour", price: 9 }, "c2") as { card: { changedSinceAsked: boolean } }).card.changedSinceAsked, true);
});
