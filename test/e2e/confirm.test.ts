/** Only the person's own press confirms a change. Words in the chat never do. */
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "eve/client";
import { loadProject } from "../../src/core/index.ts";
import { generateEveApp } from "../../src/eve/generate.ts";
import { mintWebToken } from "../../src/runtime/web-token.ts";
import { startApp, type RunningApp } from "../../src/server/local.ts";
import { startHarbourApi, type HarbourApi } from "../support/harbour-api.ts";
import { harbourProject } from "../support/project.ts";

let api: HarbourApi, root: string, app: RunningApp;
before(async () => {
  api = await startHarbourApi();
  root = await harbourProject(api.url);
  const dir = join(root, ".nate/build/stock_checker");
  await generateEveApp(await loadProject(root), "stock_checker", dir, { linkModules: true });
  app = await startApp({ dir, root, assistant: "stock_checker", dataDir: join(root, ".nate/data/stock_checker") });
});
after(async () => { await app?.stop(); await api?.close(); if (root) await rm(root, { recursive: true, force: true }); });

const sent = () => api.requests.filter((r) => r.method !== "GET").length;
async function ask(person = "maria") {
  api.requests.length = 0;
  const client = new Client({ baseUrl: app.url, headers: () => ({ authorization: `Bearer ${mintWebToken({ person, assistant: app.assistant, secret: app.secret })}` }) });
  const { session, delivery } = await client.sessions.create({ message: 'call:shop_set_price {"siteId":"north","itemId":"sourdough","price":9}' });
  const result = await delivery.result();
  assert.equal(result.status, "awaiting-input");
  return { session, id: (result.interactions[0] as { interactionId: string }).interactionId };
}

for (const words of ["approve", "Approve", " APPROVE ", "yes", "ok do it"]) {
  test(`typing ${JSON.stringify(words)} sends nothing`, async () => {
    const { session } = await ask();
    const reply = await session.send(words).then((d) => d.result({ signal: AbortSignal.timeout(10_000) }), (error: Error) => error.message);
    assert.equal(sent(), 0);
    if (/approve/i.test(words)) assert.match(String(reply), /press its button/, "the person is told what to do");
  });
}

test("after typing, the button still works if the question is open, and works once", async () => {
  const { session, id } = await ask();
  await assert.rejects(session.send("approve"), /press its button/);
  const press = async () => (await session.respond([{ interactionId: id, optionId: "approve" }])).result({ signal: AbortSignal.timeout(10_000) });
  await press();
  await press().catch(() => undefined);
  assert.equal(sent(), 1);
});

test("typing deny, or pressing it, sends nothing", async () => {
  const typed = await ask();
  await (await typed.session.send("deny")).result({ signal: AbortSignal.timeout(10_000) });
  assert.equal(sent(), 0);
  const pressed = await ask();
  await (await pressed.session.respond([{ interactionId: pressed.id, optionId: "deny" }])).result();
  assert.equal(sent(), 0);
});
