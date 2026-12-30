import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { cli } from "../cli/support.ts";
import { harbourProject } from "../../support/project.ts";
import { fakeDocker, type FakeDocker } from "./support.ts";

const OPEN_RECEIPT = {
  id: "0123456789abcdef", at: "2026-12-30T08:00:00.000Z", phase: "attempted", person: "maria", assistant: "stock_checker",
  revision: "rev-1", action: "shop.set_price", effect: "write", session: "s1", call: "c1", scopes: ["north"], inputHash: "hash-1", confirmed: true,
};

const COMPOSE = "name: nate-harbour\nservices:\n  stock_checker:\n    build: ./apps/stock_checker\n";
const PREFIX = ["compose", "--env-file", "../../.env"];

let root: string;
let docker: FakeDocker;

const calls = () => docker.calls();
const fakeFile = (name: string, text: string) => docker.file(name, text);

beforeEach(async () => {
  root = await harbourProject("https://shop.example.test/api");
  await mkdir(join(root, ".nate/deploy"), { recursive: true });
  await writeFile(join(root, ".nate/deploy/compose.yaml"), COMPOSE);
  docker = await fakeDocker({ "ps.out": "stock_checker\n" });
});

afterEach(async () => {
  await docker.restore();
  await rm(root, { recursive: true, force: true });
});

describe("receipts --deployed", () => {
  it("runs the admin script in the running container with an argument list, and lists what it prints", async () => {
    await fakeFile("receipts.out", JSON.stringify({ receipts: [OPEN_RECEIPT] }));
    const result = await cli(["receipts", "--deployed", "--open", "--project", root, "--json"]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.json().receipts, [OPEN_RECEIPT]);

    const dir = await realpath(join(root, ".nate/deploy"));
    assert.deepEqual(await calls(), [
      { cwd: dir, args: [...PREFIX, "ps", "--services", "--status", "running"] },
      { cwd: dir, args: [...PREFIX, "exec", "-T", "stock_checker", "node", "/app/agent/admin.ts", "receipts", "--open"] },
    ]);
  });

  it("says when nothing is open", async () => {
    const result = await cli(["receipts", "--deployed", "--open", "--project", root]);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /No open unknown changes/);
  });

  it("refuses when nothing is deployed, and calls no docker", async () => {
    await rm(join(root, ".nate/deploy"), { recursive: true, force: true });
    const result = await cli(["receipts", "--deployed", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    const error = result.json().error as { message: string; hint: string };
    assert.match(error.message, /Nothing is deployed yet/);
    assert.match(error.hint, /nate deploy --up/);
    assert.deepEqual(await calls(), []);
  });

  it("names the assistant that is not running, and reads nothing from it", async () => {
    await fakeFile("ps.out", "");
    const result = await cli(["receipts", "--deployed", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    const error = result.json().error as { message: string; hint: string };
    assert.match(error.message, /stock_checker is not running/);
    assert.match(error.hint, /nate deploy --up/);
    assert.equal((await calls()).length, 1, "only the running check was made");
  });

  it("says Docker is missing when it is not on PATH", async (t) => {
    const empty = await mkdtemp(join(tmpdir(), "nate-no-docker-"));
    t.after(() => rm(empty, { recursive: true, force: true }));
    process.env.PATH = empty;
    const result = await cli(["receipts", "--deployed", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    const error = result.json().error as { message: string; hint: string };
    assert.match(error.message, /Docker is not installed, or not on PATH/);
    assert.match(error.hint, /Install Docker/);
  });

  it("passes the container's own error message through when the admin script fails", async () => {
    await fakeFile("exec.err", "Line 3 of receipts.jsonl is corrupt.\n");
    await fakeFile("exec-fail", "");
    const result = await cli(["receipts", "--deployed", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /receipts\.jsonl is corrupt/);
  });
});

describe("resolve --deployed", () => {
  it("finds the open change in its assistant, and resolves it there with an argument list", async () => {
    await fakeFile("receipts.out", JSON.stringify({ receipts: [OPEN_RECEIPT] }));
    await fakeFile("resolve.out", JSON.stringify({ receipt: OPEN_RECEIPT.id, outcome: "did_not_happen", by: "maria" }));
    const result = await cli(["resolve", OPEN_RECEIPT.id, "did-not-happen", "--by", "maria", "--deployed", "--project", root, "--json"]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.json().assistant, "stock_checker");

    const dir = await realpath(join(root, ".nate/deploy"));
    assert.deepEqual((await calls()).slice(1), [
      { cwd: dir, args: [...PREFIX, "exec", "-T", "stock_checker", "node", "/app/agent/admin.ts", "receipts", "--open"] },
      { cwd: dir, args: [...PREFIX, "exec", "-T", "stock_checker", "node", "/app/agent/admin.ts", "resolve", OPEN_RECEIPT.id, "did_not_happen", "maria"] },
    ]);
  });

  it("refuses a receipt that is not open anywhere, and resolves nothing", async () => {
    const result = await cli(["resolve", "abc123", "happened", "--by", "maria", "--deployed", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /No open unknown change has receipt abc123/);
    assert.ok((await calls()).every((call) => !call.args.includes("resolve")));
  });

  it("applies the same rule for --by as the local command: the person must be in people.yaml", async () => {
    const result = await cli(["resolve", OPEN_RECEIPT.id, "happened", "--by", "nobody", "--deployed", "--project", root, "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /no person named nobody/);
    assert.deepEqual(await calls(), []);
  });
});
