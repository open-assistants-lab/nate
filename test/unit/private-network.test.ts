/** An assistant that runs beside the business system on one server, over that server's own Docker network. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import YAML from "yaml";
import { AssistantFileSchema, SystemFileSchema } from "../../src/core/formats.ts";
import { checkProject, compileAssistant, loadProject } from "../../src/core/index.ts";
import { createRelease } from "../../src/release/releases.ts";
import { buildPackage } from "../../src/release/package.ts";
import { callAction, type CompiledAction } from "../../src/runtime/index.ts";
import { harbourProject } from "../support/project.ts";

test("plain http to another host is refused unless the engineer says the network is private", async (t) => {
  const server = createServer((_q, res) => void res.writeHead(200).end("{}"));
  await new Promise<void>((ok) => server.listen(0, "0.0.0.0", ok));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address() as { port: number };
  // 0.0.0.0 reaches this machine but is not on the list of local names, like a Docker service name.
  const action: CompiledAction = { id: "a.b", toolName: "a_b", system: "a", description: "", effect: "read", method: "GET", path: "/", baseUrl: `http://0.0.0.0:${port}`, auth: { type: "none" }, params: [], response: {} };
  assert.equal((await callAction(action, {}, {})).kind, "not_sent");
  assert.equal((await callAction({ ...action, privateNetwork: true }, {}, {})).kind, "response");
});

test("a project can join the business system's network, under a name of its own, and stays closed to the outside", async (t) => {
  const root = await harbourProject("http://app:3000");
  t.after(() => rm(root, { recursive: true, force: true }));
  const system = join(root, "systems/shop.yaml"), nate = join(root, "nate.yaml");
  await writeFile(system, `${await readFile(system, "utf8")}privateNetwork: true\n`);
  await writeFile(nate, `${await readFile(nate, "utf8")}network: portal_default\n`);
  assert.equal(compileAssistant(await loadProject(root), "stock_checker").actions[0]!.privateNetwork, true);
  assert.ok((await checkProject(root, {})).findings.some((f) => f.level === "warning" && /privateNetwork/.test(f.message)));
  await createRelease(root);
  const compose = YAML.parse(await readFile(join((await buildPackage(root)).dir, "compose.yaml"), "utf8"));
  assert.deepEqual(compose.networks, { default: {}, business: { external: true, name: "portal_default" } });
  assert.deepEqual(compose.services.stock_checker.networks, { default: {}, business: { aliases: ["nate-stock-checker"] } });
  assert.equal(compose.services.stock_checker.mem_limit, "384m");
  assert.match(compose.services.stock_checker.ports[0], /^127\.0\.0\.1:/);
  assert.equal(compose.services.stock_checker.environment.NATE_SHOP_BASE_URL, "${NATE_SHOP_DEPLOYED_BASE_URL:-http://app:3000}");
});

test("a port that browsers and Node refuse to call is rejected when it is chosen", () => {
  const file = (port: number) => AssistantFileSchema.safeParse({ name: "A", purpose: "B", actions: [], port });
  assert.equal(file(4180).success, true);
  for (const port of [4190, 5060, 6667]) assert.match(JSON.stringify(file(port).error?.issues), /browsers and Node refuse/);
});

test("an assistant with only its own tools can be packaged, with their files", async (t) => {
  const root = await harbourProject("http://127.0.0.1:1");
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, "assistants/stock_checker");
  await writeFile(join(dir, "assistant.yaml"), "name: S\npurpose: P\nactions: []\ntools: [hello]\n");
  await mkdir(join(dir, "tools"));
  await writeFile(join(dir, "tools/hello.ts"), "export default { description: 'Hi', async run() { return 'hi'; } };\n");
  const before = compileAssistant(await loadProject(root), "stock_checker").revision;
  await createRelease(root);
  const built = await buildPackage(root);
  assert.match(await readFile(join(built.dir, "apps/stock_checker/agent/lib/own/hello.ts"), "utf8"), /'hi'/);
  await writeFile(join(dir, "tools/hello.ts"), "export default { description: 'Hi', async run() { return 'changed'; } };\n");
  assert.notEqual(compileAssistant(await loadProject(root), "stock_checker").revision, before, "changed code is a changed assistant");
  await rm(join(dir, "tools/hello.ts"));
  await assert.rejects(loadProject(root), /hello has no file/);
});

test("a public address cannot be called private", () => {
  const file = (baseUrl: string) => SystemFileSchema.safeParse({ spec: "a.json", baseUrl, auth: { type: "none" }, privateNetwork: true }).success;
  for (const yes of ["http://app:3000", "http://10.0.0.4", "http://192.168.1.9:80", "http://172.20.0.3", "http://hub.internal", "https://api.example.com"]) assert.equal(file(yes), true, yes);
  for (const no of ["http://api.example.com", "http://8.8.8.8", "http://172.32.0.1"]) assert.equal(file(no), false, no);
});
