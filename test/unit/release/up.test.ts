import assert from "node:assert/strict";
import { appendFile, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { releaseCommands } from "../../../src/release/commands.ts";
import { fakeAssistant, fakeDocker, releaseProject, servePort, type FakeAssistant, type FakeDocker } from "./support.ts";

let root: string;
let docker: FakeDocker;
let servers: FakeAssistant[] = [];

function context(json = false) {
  const out: string[] = [];
  const err: string[] = [];
  return { ctx: { root, json, out: (text: string) => out.push(text), err: (text: string) => err.push(text) }, out, err };
}

async function serve(opts: Parameters<typeof fakeAssistant>[0] = {}): Promise<FakeAssistant> {
  const server = await fakeAssistant(opts);
  servers.push(server);
  return server;
}

beforeEach(async () => {
  root = await releaseProject();
  docker = await fakeDocker();
  servers = [];
});

afterEach(async () => {
  await Promise.all(servers.map((server) => server.close()));
  await docker.restore();
  await rm(root, { recursive: true, force: true });
});

describe("deploy --up", () => {
  it("starts the package in its folder, and succeeds once the assistant answers as itself", async () => {
    const ours = await serve();
    await servePort(root, ours.port);
    const run = context();
    const result = await releaseCommands.deploy!.run(["--up"], run.ctx);
    assert.equal(result.code, 0, run.err.join("\n"));
    assert.equal((result.data as { started: boolean }).started, true);
    assert.match(run.out.join("\n"), /every assistant is healthy/);
    const up = (await docker.calls()).find((call) => call.args.includes("up"));
    assert.equal(up?.cwd, await realpath(join(root, ".nate/deploy")));
    assert.deepEqual(up?.args, ["compose", "--env-file", join(root, ".env"), "up", "-d", "--build"]);
  });

  it("fails at once, with a hint about port:, when another program answers the port", { timeout: 20_000 }, async () => {
    const other = await serve({ refuseAll: true });
    await servePort(root, other.port);
    const run = context();
    const result = await releaseCommands.deploy!.run(["--up"], run.ctx);
    assert.equal(result.code, 1);
    const failure = result.data as { error: string; hint: string };
    assert.match(failure.error, new RegExp(`Port ${other.port} answers, but not as stock_checker`));
    assert.match(failure.hint, /port: in assistants\/stock_checker\/assistant\.yaml/);
  });

  it("names the port and the assistant when Docker says the port is already allocated", async () => {
    await appendFile(join(root, "assistants/stock_checker/assistant.yaml"), "port: 4555\n");
    await docker.file("up-fail", "");
    await docker.file("up.err", "Error response from daemon: driver failed programming external connectivity: Bind for 127.0.0.1:4555 failed: port is already allocated\n");
    const run = context();
    const result = await releaseCommands.deploy!.run(["--up"], run.ctx);
    assert.equal(result.code, 1);
    const failure = result.data as { error: string; hint: string };
    assert.match(failure.error, /Port 4555 is already in use on this machine, so stock_checker cannot start/);
    assert.match(failure.hint, /port: in assistants\/stock_checker\/assistant\.yaml/);
  });

  it("says what could not be verified, and still starts, when the secret or people do not allow a check", async () => {
    const ours = await serve();
    await appendFile(join(root, "assistants/stock_checker/assistant.yaml"), `port: ${ours.port}\n`);
    const run = context();
    const result = await releaseCommands.deploy!.run(["--up"], run.ctx);
    assert.equal(result.code, 0, run.err.join("\n"));
    assert.match(run.out.join("\n"), /could not be verified as their own assistant: stock_checker/);
    const data = result.data as { health: { assistant: string; health: string }[] };
    assert.deepEqual(data.health.map((s) => [s.assistant, s.health]), [["stock_checker", "unverified"]]);
  });

  it("refuses before starting when another folder already runs this compose project, and names it", async () => {
    await docker.file("ps-all.out", "/Users/someone/elsewhere/harbour\n");
    const run = context();
    const result = await releaseCommands.deploy!.run(["--up"], run.ctx);
    assert.equal(result.code, 1);
    const failure = result.data as { error: string; hint: string };
    assert.match(failure.error, /nate-harbour-bakery-a1b2c3 is already used by another folder, \/Users\/someone\/elsewhere\/harbour/);
    assert.match(failure.hint, /Change the id in .*nate\.yaml/);
    assert.ok(!(await docker.calls()).some((call) => call.args.includes("up")), "nothing was started");
  });

  it("starts when the only container of this compose project came from this folder", async () => {
    const ours = await serve();
    await servePort(root, ours.port);
    await releaseCommands.deploy!.run([], context().ctx);
    await docker.file("ps-all.out", `${await realpath(join(root, ".nate/deploy"))}\n`);
    const result = await releaseCommands.deploy!.run(["--up"], context().ctx);
    assert.equal(result.code, 0, JSON.stringify(result.data));
  });

  it("without --up, starts nothing and calls no docker", async () => {
    const result = await releaseCommands.deploy!.run([], context().ctx);
    assert.equal(result.code, 0);
    assert.deepEqual(await docker.calls(), []);
  });
});
