/** An assistant inside a business's own app: its users, its tool names, and the engineer's own code. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { loadProject } from "../../src/core/index.ts";
import { Conversation, startApp } from "../../src/server/local.ts";
import { harbourProject } from "../support/project.ts";

const { generateEveApp } = await import(new URL("../../dist/eve/generate.js", import.meta.url).href) as typeof import("../../src/eve/generate.ts");

test("people signed in by the app get its data under their own id, through the engineer's tool", async (t) => {
  const seen: (string | undefined)[] = [];
  const hub = createServer((req, res) => {
    seen.push(req.headers["x-user-id"] as string);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ items: [{ siteId: "north", item: `for ${req.headers["x-user-id"]}`, count: 1 }], picture: "SECRET-BYTES" }));
  });
  await new Promise<void>((ok) => hub.listen(0, "127.0.0.1", ok));
  const root = await harbourProject(`http://127.0.0.1:${(hub.address() as { port: number }).port}`);
  let app: Awaited<ReturnType<typeof startApp>> | undefined;
  t.after(async () => { await app?.stop(); hub.closeAllConnections(); hub.close(); await rm(root, { recursive: true, force: true }); });

  const system = join(root, "systems/shop.yaml");
  await writeFile(system, `${(await readFile(system, "utf8")).replace("    effect: read\n    scopeParam: siteId\n    response: { items: items, scopeField: siteId, fields: [siteId, siteName, item, count, submittedAt] }", "    effect: read\n    tool: list_counts")}person: { header: X-User-Id, id: hub }\n`);
  const dir = join(root, "assistants/stock_checker");
  await writeFile(join(dir, "assistant.yaml"), "name: S\npurpose: P\nactions: []\ntools: [first_count, open_page]\ntoolActions: [shop.list_counts]\n");
  await mkdir(join(dir, "tools"));
  await writeFile(join(dir, "tools/pages.ts"), "export const PAGES: Record<string, string> = { stock: '/stock' };\n");
  await writeFile(join(dir, "tools/open_page.ts"), "import { PAGES } from './pages.ts';\nexport default { description: 'Link', inputs: { properties: { page: { type: 'string', enum: Object.keys(PAGES) } }, required: ['page'] }, async run({ page }: { page: string }) { return { kind: 'navigation', href: PAGES[page] }; } };\n");
  await writeFile(join(dir, "tools/first_count.ts"), "export default { description: 'First count', async run(_input: unknown, ctx: any) { const r = await ctx.call('shop.list_counts', {}); return r.status === 'ok' ? { first: r.data.items[0].item } : r; } };\n");
  await writeFile(join(root, "people.yaml"), "signedIn:\n  from: hub\n  grants:\n    - { action: own.first_count, scopes: '*' }\n    - { action: own.open_page, scopes: '*' }\n    - { action: shop.list_counts, scopes: '*' }\npeople: {}\n");

  const out = join(root, ".nate/build/stock_checker");
  await generateEveApp(await loadProject(root), "stock_checker", out, { linkModules: true });
  app = await startApp({ dir: out, root, assistant: "stock_checker", dataDir: join(root, ".nate/data/stock_checker") });

  const say = async (who: string, message: string) => (await new Conversation(app!, who).say(message)).text;
  assert.match(await say("hub:u7", "call:first_count {}"), /for u7/);
  assert.match(await say("hub:u8", "call:first_count {}"), /for u8/);
  assert.deepEqual(seen, ["u7", "u8"]);
  assert.doesNotMatch(await say("hub:u7", "call:first_count {}"), /SECRET-BYTES/);
  assert.match(await say("hub:u7", 'call:open_page {"page":"stock"}'), /"href":"\/stock"/);
  assert.match(await say("hub:u7", 'call:open_page {"page":"admin"}'), /denied|Invalid/);
  // The action behind the tool is not offered to the model.
  await assert.doesNotReject(readFile(join(out, "agent/tools/first_count.js")));
  await assert.rejects(readFile(join(out, "agent/tools/list_counts.js")));
  // Someone the app has not signed in, and a listed-style name, get nothing.
  await assert.rejects(new Conversation(app, "u7").say("hi"));
  await assert.rejects(new Conversation(app, "shop:u7").say("hi"));
  const talk = new Conversation(app, "hub:u7");
  await talk.say("hi");
  await writeFile(join(root, "people.yaml"), "people: {}\n");
  await assert.rejects(talk.say("hi"));
});
