/** The example website, driven over HTTP, against a real generated assistant and a fake shop. Synthetic data only. */
import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { loadProject } from "../../src/core/index.ts";
import { generateEveApp } from "../../src/eve/generate.ts";
import { startApp, type RunningApp } from "../../src/server/local.ts";
import { startWebsite } from "../../examples/website/server.ts";
import { startHarbourApi, type HarbourApi } from "../support/harbour-api.ts";
import { PEOPLE, harbourProject } from "../support/project.ts";

let api: HarbourApi, root: string, app: RunningApp, site: { url: string; close(): Promise<void> };

interface Response { status: number; text: string; body: Record<string, unknown>; cookie?: string }

async function http(method: "GET" | "POST", path: string, body?: object, cookie?: string): Promise<Response> {
  const response = await fetch(`${site.url}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(cookie === undefined ? {} : { cookie }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const setCookie = response.headers.get("set-cookie");
  return { status: response.status, text, body: text.startsWith("{") ? JSON.parse(text) as Record<string, unknown> : {}, cookie: setCookie?.split(";")[0] };
}

/** Signs a person in at the website and returns the cookie the browser would keep. */
async function signIn(person: string): Promise<string> {
  const signed = await http("POST", "/session", { person });
  assert.equal(signed.status, 200, signed.text);
  return signed.cookie!;
}

const say = (cookie: string, text: string) => http("POST", "/message", { text }, cookie);
const confirm = (cookie: string, approve: boolean) => http("POST", "/answer", { approve }, cookie);
const counts = (input: object) => `call:shop_list_counts ${JSON.stringify(input)}`;
const price = (input: object) => `call:shop_set_price ${JSON.stringify(input)}`;
const writes = () => api.requests.filter((request) => request.method !== "GET");

before(async () => {
  api = await startHarbourApi();
  root = await harbourProject(api.url);
  await writeFile(join(root, "people.yaml"), PEOPLE);
  const dir = join(root, ".nate/build/stock_checker");
  await generateEveApp(await loadProject(root), "stock_checker", dir, { linkModules: true });
  app = await startApp({ dir, root, assistant: "stock_checker", dataDir: join(root, ".nate/data/stock_checker") });
  site = await startWebsite({ assistantUrl: app.url, assistant: "stock_checker", secret: app.secret, peopleFile: join(root, "people.yaml"), managers: ["olive"] });
});

after(async () => {
  await site?.close();
  await app?.stop();
  await api?.close();
  if (root) await rm(root, { recursive: true, force: true });
});

beforeEach(async () => {
  await writeFile(join(root, "people.yaml"), PEOPLE);
  api.requests.length = 0;
});

test("the page says its picker is a stand-in for a login, and lists the people in people.yaml", async () => {
  const page = await http("GET", "/");
  assert.equal(page.status, 200);
  assert.match(page.text, /stand-in for a real login/);
  assert.doesNotMatch(page.text, /innerHTML/, "text is shown with textContent, never as HTML");
  const listed = await http("GET", "/people");
  assert.deepEqual((listed.body.people as { id: string }[]).map((p) => p.id), ["maria", "sam", "olive"]);
});

test("asking a question returns the reply for her own site, and no token reaches the browser", async () => {
  const cookie = await signIn("maria");
  const reply = await say(cookie, counts({ siteId: "north" }));
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.body.status, "completed");
  assert.match(String(reply.body.reply), /sourdough/);
  assert.doesNotMatch(reply.text, /cost|harbour/i);
  const everything = [reply.text, (await http("GET", "/people")).text].join("\n");
  assert.doesNotMatch(everything, /eyJ|nate-web|harbour-demo-token/, "no token or secret in a response");
});

test("a change waits for confirmation with its exact values, and Confirm makes it once", async () => {
  const cookie = await signIn("maria");
  const asked = await say(cookie, price({ siteId: "north", itemId: "sourdough", price: 8.5 }));
  assert.equal(asked.body.status, "awaiting-confirmation");
  assert.match(String((asked.body.confirm as string[])[0]), /north[\s\S]*sourdough[\s\S]*8\.5/);
  assert.deepEqual((asked.body.cards as { sends: unknown }[])[0]!.sends, [{ name: "siteId", value: "north" }, { name: "itemId", value: "sourdough" }, { name: "price", value: "8.5" }]);
  assert.deepEqual(writes(), [], "nothing is changed before Confirm");
  const done = await confirm(cookie, true);
  assert.equal(done.body.status, "completed");
  assert.equal(writes().length, 1);
  assert.equal(api.state.prices["north/sourdough"], 8.5);
});

test("Cancel changes nothing, and a pending confirmation blocks a new message until answered", async () => {
  const cookie = await signIn("maria");
  await say(cookie, price({ siteId: "north", itemId: "sourdough", price: 99 }));
  const blocked = await say(cookie, counts({ siteId: "north" }));
  assert.equal(blocked.status, 409);
  const cancelled = await confirm(cookie, false);
  assert.equal(cancelled.status, 200);
  assert.deepEqual(writes(), []);
  assert.equal(api.state.prices["north/sourdough"], 8.5, "the price is what it was");
  assert.equal((await confirm(cookie, true)).status, 409, "nothing is waiting any more");
});

test("someone removed from people.yaml is refused at once, and the old conversation is closed", async () => {
  const cookie = await signIn("maria");
  assert.equal((await say(cookie, counts({ siteId: "north" }))).body.status, "completed");

  await writeFile(join(root, "people.yaml"), PEOPLE.replace(/  maria:[\s\S]*?(?=  olive:)/, ""));
  const refused = await say(cookie, price({ siteId: "north", itemId: "sourdough", price: 5 }));
  assert.equal(refused.body.status, "access-changed");
  assert.match(String(refused.body.message), /Start a new conversation/);
  assert.deepEqual(writes(), [], "a removed person's change is never sent");

  const again = await http("POST", "/session", { person: "maria" });
  assert.equal(again.status, 403, "a removed person cannot sign in to the website");
});

test("signing out closes the conversation, and a message without one is refused", async () => {
  const cookie = await signIn("sam");
  assert.equal((await say(cookie, counts({ siteId: "harbour" }))).body.status, "completed");
  await http("POST", "/sign-out", {}, cookie);
  const after = await say(cookie, counts({ siteId: "harbour" }));
  assert.equal(after.status, 401);
  assert.match(String(after.body.error), /Sign in first/);
});

test("the example imports nothing from Nate's source, so a customer can copy it as it is", async () => {
  const source = await readFile(new URL("../../examples/website/server.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /from "\.\.\/\.\.\/src/, "the example imports nothing from Nate's source");
});

test("requests from another website are refused before anyone is signed in", async (t) => {
    const { startWebsite } = await import("../../examples/website/server.ts");
    const root = await harbourProject("http://127.0.0.1:1");
    const own = await startWebsite({ assistantUrl: "http://127.0.0.1:1", assistant: "stock_checker", secret: "s".repeat(32), peopleFile: join(root, "people.yaml") });
    t.after(async () => { await own.close(); await rm(root, { recursive: true, force: true }); });
    const signIn = (headers: Record<string, string>) => fetch(`${own.url}/session`, { method: "POST", headers, body: JSON.stringify({ person: "maria" }) }).then((r) => r.status);
    assert.equal(await signIn({ "content-type": "text/plain" }), 403);
    assert.equal(await signIn({ "content-type": "application/json", origin: "https://evil.example" }), 403);
    assert.equal(await signIn({ "content-type": "application/json", origin: own.url }), 200);
  });

test("a manager sees everyone's changes and settles an uncertain one; the browser cannot claim to be a manager", async () => {
  const maria = await signIn("maria"), olive = await signIn("olive");
  api.nextWrite = "apply-then-drop";
  await say(maria, price({ siteId: "north", itemId: "sourdough", price: 7 }));
  await confirm(maria, true);
  const hers = await http("GET", "/changes", undefined, maria);
  const change = (hers.body.changes as { receipt: string; outcome: string }[])[0]!;
  assert.equal(change.outcome, "unknown");
  assert.equal(hers.body.manage, false);
  assert.equal((await http("POST", "/changes", { receipt: change.receipt, outcome: "happened", manage: true }, maria)).status, 403);
  for (const receipt of ["..", "../../session", "", 7, null]) {
    const odd = await http("POST", "/changes", { receipt, outcome: "happened" }, olive);
    assert.equal(odd.status, 400);
    assert.doesNotMatch(odd.text, /eve|127\.0\.0\.1:/);
  }
  const all = await http("GET", "/changes", undefined, olive);
  assert.ok((all.body.changes as { receipt: string }[]).some((c) => c.receipt === change.receipt));
  assert.equal((await http("POST", "/changes", { receipt: change.receipt, outcome: "happened" }, olive)).status, 200);
  assert.equal((await http("GET", "/changes")).status, 401);
});
