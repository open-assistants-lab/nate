import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { commands } from "../../../src/cli/commands/index.ts";
import { cli } from "./support.ts";

describe("nate --help", () => {
  it("lists every command with a one-line summary", async () => {
    const result = await cli(["--help"]);
    assert.equal(result.code, 0);
    for (const name of Object.keys(commands)) {
      assert.match(result.stdout, new RegExp(`^\\s+${name}\\s+\\S`, "m"), `missing ${name}`);
    }
    assert.match(result.stdout, /--json/);
    assert.match(result.stdout, /--project/);
  });

  it("is also shown when no command is given", async () => {
    const result = await cli([]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /Commands:/);
  });
});

describe("nate <command> --help", () => {
  it("shows the usage, the options and exactly one example", async () => {
    const result = await cli(["connect", "--help"]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /Usage: nate connect/);
    assert.match(result.stdout, /--spec/);
    assert.match(result.stdout, /--auth/);
    assert.equal((result.stdout.match(/^Example:/gm) ?? []).length, 1);
    assert.match(result.stdout, /nate connect shop --spec/);
  });

  it("gives every command an example", () => {
    for (const [name, command] of Object.entries(commands)) {
      assert.match(command.example, new RegExp(`^nate ${name}\\b`), `${name} example must start with its command`);
    }
  });
});

describe("usage errors", () => {
  it("an unknown command exits 2 and names the command", async () => {
    const result = await cli(["frobnicate"]);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /Unknown command "frobnicate"/);
    assert.match(result.stderr, /nate --help/);
  });

  it("an unknown command with --json is one JSON error object", async () => {
    const result = await cli(["frobnicate", "--json"]);
    assert.equal(result.code, 2);
    const json = result.json();
    assert.equal(json.ok, false);
    assert.match(String((json.error as { message: string }).message), /Unknown command/);
  });

  it("an unknown option names the option and says how to get help", async () => {
    const result = await cli(["check", "--bogus", "--json"]);
    assert.equal(result.code, 2);
    const error = result.json().error as { message: string; hint: string };
    assert.match(error.message, /--bogus/);
    assert.match(error.hint, /nate check --help/);
  });

  it("a missing required option exits 2 and names it", async () => {
    const result = await cli(["connect", "shop", "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /--spec is required/);
  });

  it("a missing required argument exits 2 and names it", async () => {
    const result = await cli(["add", "--json"]);
    assert.equal(result.code, 2);
    assert.match(String((result.json().error as { message: string }).message), /assistant/);
  });

  it("prints no stack trace unless NATE_DEBUG=1", async () => {
    const result = await cli(["connect", "shop", "--json"]);
    assert.doesNotMatch(result.stderr + result.stdout, /\n\s+at /);
  });
});
