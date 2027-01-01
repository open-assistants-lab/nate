#!/usr/bin/env node
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import { Args, UsageError, type ArgSpec, type Command, type Context } from "./command.ts";
import { commandHelp, COMMON_OPTIONS, topHelp } from "./help.ts";
import { processIo, type CliIo } from "./io.ts";
import { emitOutcome, reportError } from "./output.ts";
import { commands } from "./commands/index.ts";
import { VERSION } from "../version.ts";

/** Runs one `nate` command. Returns the exit code. Never prints a stack trace unless NATE_DEBUG=1. */
export async function run(argv: readonly string[], io: CliIo = processIo()): Promise<number> {
  const [name, ...rest] = argv;
  if (name === undefined || name === "--help" || name === "-h") {
    io.stdout.write(topHelp(commands));
    return 0;
  }
  if (name === "--version" || name === "-v") {
    io.stdout.write(rest.includes("--json") ? `${JSON.stringify({ ok: true, version: VERSION, projectFormat: 1 })}\n` : `${VERSION}\n`);
    return 0;
  }
  const json = rest.includes("--json");
  if (!Object.hasOwn(commands, name)) {
    return reportError(new UsageError(`Unknown command "${name}".`, "Run nate --help to see the commands."), json, io);
  }
  const command = commands[name];
  if (command === undefined) return reportError(new UsageError(`Unknown command "${name}".`), json, io);

  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({ args: [...rest], options: parseOptions(command), allowPositionals: true, strict: true });
  } catch (error) {
    return reportError(new UsageError(error instanceof Error ? error.message : String(error), `Run nate ${name} --help to see its options.`), json, io);
  }
  if (parsed.values.help === true) {
    io.stdout.write(commandHelp(name, command));
    return 0;
  }

  const ctx: Context = {
    io,
    cwd: io.cwd,
    json: parsed.values.json === true,
    env: io.env,
    // Many callers read stdout and stderr together, so with --json nothing but the object is printed.
    progress: (line) => { if (!json) io.stderr.write(`${line}\n`); },
  };
  try {
    const args = new Args(name, parsed.values, bindPositionals(name, command, parsed.positionals));
    return emitOutcome(await command.run(args, ctx), ctx.json, io);
  } catch (error) {
    return reportError(error, ctx.json, io);
  }
}

function parseOptions(command: Command): ParseArgsOptionsConfig {
  const specs = { ...(command.options ?? {}), ...COMMON_OPTIONS };
  return Object.fromEntries(
    Object.entries(specs).map(([name, spec]) => [
      name,
      { type: spec.type, ...(spec.multiple === true ? { multiple: true } : {}), ...(name === "help" ? { short: "h" } : {}) },
    ]),
  );
}

/** Maps positional words to the command's named arguments, in order. A rest argument takes everything left. */
function bindPositionals(name: string, command: Command, words: string[]): Record<string, string | undefined> {
  const bound: Record<string, string | undefined> = {};
  const usage = `Usage: nate ${name} ${command.usage}`.trimEnd();
  let index = 0;
  for (const spec of command.args ?? []) {
    const [value, consumed] = take(spec, words, index);
    index += consumed;
    if (value === undefined && !spec.optional) {
      throw new UsageError(`${spec.name} is required.`, `${usage}. See nate ${name} --help.`);
    }
    bound[spec.name] = value;
  }
  if (index < words.length) {
    throw new UsageError(`Unexpected argument "${words[index]}".`, `${usage}. See nate ${name} --help.`);
  }
  return bound;
}

function take(spec: ArgSpec, words: string[], index: number): [string | undefined, number] {
  if (spec.rest === true) {
    const rest = words.slice(index);
    return [rest.length === 0 ? undefined : rest.join(" "), rest.length];
  }
  return [words[index], words[index] === undefined ? 0 : 1];
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2));
}
