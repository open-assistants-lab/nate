import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { run } from "../../../src/cli/main.ts";

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
  /** The one JSON object printed on stdout. Fails the test when stdout is not exactly one object. */
  json(): Record<string, unknown>;
}

export interface CliOptions {
  cwd?: string;
  stdin?: string;
  env?: Record<string, string | undefined>;
}

/** Runs the CLI in-process with captured streams. Nothing is read from the real terminal. */
export async function cli(argv: string[], opts: CliOptions = {}): Promise<CliResult> {
  let stdout = "";
  let stderr = "";
  const code = await run(argv, {
    stdout: { write: (text: string) => { stdout += text; return true; } },
    stderr: { write: (text: string) => { stderr += text; return true; } },
    stdin: Readable.from(opts.stdin === undefined ? [] : [opts.stdin]),
    cwd: opts.cwd ?? process.cwd(),
    env: opts.env ?? {},
  });
  return {
    code,
    stdout,
    stderr,
    json() {
      const lines = stdout.trim().split("\n");
      if (lines.length !== 1) throw new Error(`stdout should hold exactly one JSON object, got:\n${stdout}`);
      return JSON.parse(lines[0] ?? "") as Record<string, unknown>;
    },
  };
}

/** An empty folder that is removed after the test. */
export async function scratch(t: { after(fn: () => unknown): void }): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "nate-cli-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A project folder that does not exist yet, inside a scratch folder. */
export async function tempProject(t: { after(fn: () => unknown): void }): Promise<string> {
  return join(await scratch(t), "harbour");
}

/** A project with one business and an empty people file. Built with the real `new` command. */
export async function newProject(t: { after(fn: () => unknown): void }): Promise<string> {
  const root = await tempProject(t);
  const made = await cli(["new", root, "--business", "Harbour Bakery", "--timezone", "Australia/Sydney", "--json"]);
  if (made.code !== 0) throw new Error(made.stdout + made.stderr);
  return root;
}

export async function writeText(file: string, text: string): Promise<void> {
  await writeFile(file, text, "utf8");
}
