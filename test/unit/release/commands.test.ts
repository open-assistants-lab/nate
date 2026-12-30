import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { releaseCommands } from "../../../src/release/commands.ts";
import { fakeAssistant, releaseProject, removeProject, servePort } from "./support.ts";

function context(root: string, json = false) {
  const out: string[] = [];
  const err: string[] = [];
  return { ctx: { root, json, out: (text: string) => out.push(text), err: (text: string) => err.push(text) }, out, err };
}

describe("releaseCommands", () => {
  it("exposes each command with a summary and usage", () => {
    assert.deepEqual(Object.keys(releaseCommands).sort(), ["deploy", "release", "releases", "rollback", "status", "sync-access"]);
    for (const command of Object.values(releaseCommands)) {
      assert.ok(command.summary.length > 0);
      assert.ok(command.usage.length > 0);
    }
  });

  it("release creates a release with its note, and says nothing changed the second time", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    const first = context(root);
    const made = await releaseCommands.release!.run(["--note", "First cut"], first.ctx);
    assert.equal(made.code, 0);
    assert.equal((made.data as { number: number }).number, 1);
    assert.match(first.out.join("\n"), /Release 1 \(First cut\) created/);

    const second = context(root);
    const again = await releaseCommands.release!.run([], second.ctx);
    assert.equal(again.code, 0);
    assert.match(second.out.join("\n"), /No changes since release 1/);
  });

  it("releases lists the releases and marks the current one", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    await releaseCommands.release!.run([], context(root).ctx);
    await writeFile(join(root, "assistants/stock_checker/instructions.md"), "Shorter answers.\n");
    await releaseCommands.release!.run([], context(root).ctx);
    const list = context(root);
    const result = await releaseCommands.releases!.run([], list.ctx);
    assert.deepEqual((result.data as { number: number; current: boolean }[]).map((r) => [r.number, r.current]), [[1, false], [2, true]]);
    assert.match(list.out.join("\n"), /^\* 2 /m);
  });

  it("rollback points back one release and prints the notice", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    await releaseCommands.release!.run([], context(root).ctx);
    await writeFile(join(root, "assistants/stock_checker/instructions.md"), "Shorter answers.\n");
    await releaseCommands.release!.run([], context(root).ctx);
    const rolled = context(root);
    const result = await releaseCommands.rollback!.run([], rolled.ctx);
    assert.equal(result.code, 0);
    assert.equal((result.data as { release: { number: number } }).release.number, 1);
    assert.match(rolled.out.join("\n"), /not rolled back/);
  });

  it("deploy keeps a rollback until the files are edited or released again", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    const instructions = join(root, "assistants/stock_checker/instructions.md");
    const deployed = async () => {
      const result = await releaseCommands.deploy!.run([], context(root).ctx);
      return [(result.data as { release: { number: number } }).release.number, await readFile(join(root, ".nate/deploy/apps/stock_checker/agent/instructions.md"), "utf8")] as const;
    };
    await releaseCommands.release!.run([], context(root).ctx);
    await writeFile(instructions, "A bad idea.\n");
    await releaseCommands.release!.run([], context(root).ctx);
    await releaseCommands.rollback!.run([], context(root).ctx);
    const [kept, text] = await deployed();
    assert.equal(kept, 1);
    assert.doesNotMatch(text, /A bad idea/);
    await writeFile(instructions, "A better idea.\n");
    const [next, better] = await deployed();
    assert.equal(next, 3);
    assert.match(better, /A better idea/);
  });

  it("rejects a rollback number that is not a whole number, and an unknown option", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    const bad = context(root);
    assert.equal((await releaseCommands.rollback!.run(["one"], bad.ctx)).code, 2);
    assert.match(bad.err.join("\n"), /whole number/);
    const unknown = context(root);
    assert.equal((await releaseCommands.release!.run(["--yes"], unknown.ctx)).code, 2);
    assert.match(unknown.err.join("\n"), /--yes/);
  });

  it("deploy releases changes, writes the package and prints the access that will apply", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    const deployed = context(root);
    const result = await releaseCommands.deploy!.run([], deployed.ctx);
    assert.equal(result.code, 0);
    const data = result.data as { release: { number: number }; services: { assistant: string; port: number }[]; access: { person: string; action: string; scopes: string }[] };
    assert.equal(data.release.number, 1);
    assert.deepEqual(data.services, [{ assistant: "stock_checker", port: 4100, publicUrlEnv: "STOCK_CHECKER_PUBLIC_URL" }]);
    assert.ok(data.access.some((row) => row.person === "maria" && row.action === "shop.list_counts" && row.scopes === "north"));
    const text = deployed.out.join("\n");
    assert.match(text, /maria\s+shop\.list_counts\s+north/);
    assert.match(text, /alex\s+shop\.set_price\s+north\s+direct/);
    assert.match(await readFile(join(root, ".nate/deploy/compose.yaml"), "utf8"), /127\.0\.0\.1:4100:3000/);
  });

  it("sync-access refuses before anything is deployed, and says what to run", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    const attempt = context(root);
    assert.equal((await releaseCommands["sync-access"]!.run([], attempt.ctx)).code, 1);
    assert.match(attempt.err.join("\n"), /nate deploy/);
  });

  it("status reports the current release and a health answer for each assistant port", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    const none = context(root);
    assert.equal((await releaseCommands.status!.run([], none.ctx)).code, 0);
    assert.match(none.out.join("\n"), /No release yet/);

    await releaseCommands.release!.run([], context(root).ctx);
    const status = context(root, true);
    const result = await releaseCommands.status!.run([], status.ctx);
    const data = result.data as { release: { number: number }; services: { assistant: string; port: number; health: string }[] };
    assert.equal(data.release.number, 1);
    assert.equal(data.services[0]!.port, 4100);
    assert.ok(["ok", "unverified", "not ours", "unhealthy", "unreachable"].includes(data.services[0]!.health));
  });

  it("status says ok only when the port answers as this assistant", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    const ours = await fakeAssistant();
    t.after(() => ours.close());
    await servePort(root, ours.port);
    await releaseCommands.release!.run([], context(root).ctx);
    const status = context(root, true);
    const result = await releaseCommands.status!.run([], status.ctx);
    const data = result.data as { services: { health: string }[] };
    assert.equal(data.services[0]!.health, "ok");
    assert.doesNotMatch(status.out.join("\n"), /Warning/);
  });

  it("status says not ours, with a hint about port:, when another program answers the port", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    const other = await fakeAssistant({ refuseAll: true });
    t.after(() => other.close());
    await servePort(root, other.port);
    await releaseCommands.release!.run([], context(root).ctx);
    const status = context(root);
    const result = await releaseCommands.status!.run([], status.ctx);
    assert.equal(result.code, 0);
    assert.match(status.out.join("\n"), new RegExp(`127\\.0\\.0\\.1:${other.port}  not ours`));
    assert.match(status.out.join("\n"), /Warning: .*answers, but not as stock_checker.*port: in assistants\/stock_checker\/assistant\.yaml/);
  });
});
