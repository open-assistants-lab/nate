import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { ProjectError } from "../core/errors.ts";
import { loadProject } from "../core/project.ts";
import { loadPeople } from "../runtime/index.ts";
import { buildPackage, DEFAULT_PACKAGE_DIR, planServices, syncAccess, type BuiltPackage, type PackageService } from "./package.ts";
import { createRelease, releaseForDeploy, currentRelease, listReleases, releaseProjectDir, rollback, type Release } from "./releases.ts";

export interface CommandContext {
  root: string;
  json: boolean;
  out(text: string): void;
  err(text: string): void;
}

export interface CommandResult {
  code: number;
  data?: unknown;
}

export interface ReleaseCommand {
  summary: string;
  usage: string;
  run(args: string[], ctx: CommandContext): Promise<CommandResult>;
}

const HEALTH_TIMEOUT_MS = 120_000;
const HEALTH_POLL_MS = 500;

/** A mistake in the command line, not in the project. Exit code 2. */
class UsageError extends Error {}

interface Done {
  text: string;
  data: unknown;
}

/**
 * Runs one command and prints its result: the text, or the data as JSON with --json.
 * Failures print the message and the hint, and return exit code 1 (2 for a usage mistake).
 */
async function guarded(ctx: CommandContext, work: () => Promise<Done>): Promise<CommandResult> {
  try {
    const done = await work();
    ctx.out(ctx.json ? JSON.stringify(done.data, null, 2) : done.text);
    return { code: 0, data: done.data };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const hint = error instanceof ProjectError ? error.hint : undefined;
    const code = error instanceof UsageError ? 2 : 1;
    const data = { error: message, ...(hint === undefined ? {} : { hint }) };
    if (ctx.json) ctx.out(JSON.stringify(data, null, 2));
    else ctx.err(hint === undefined ? message : `${message}\n${hint}`);
    return { code, data };
  }
}

/** Splits flags, options with one value, and positional words. Anything else is a usage error. */
function parseArgs(args: string[], flags: string[], values: string[]): { positional: string[]; flags: Set<string>; values: Map<string, string> } {
  const parsed = { positional: [] as string[], flags: new Set<string>(), values: new Map<string, string>() };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (flags.includes(arg)) {
      parsed.flags.add(arg);
    } else if (values.includes(arg)) {
      const value = args[++i];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${arg} needs a value.`);
      parsed.values.set(arg, value);
    } else if (arg.startsWith("--")) {
      throw new UsageError(`Unknown option ${arg}.`);
    } else {
      parsed.positional.push(arg);
    }
  }
  return parsed;
}

const packageDir = (root: string) => join(root, DEFAULT_PACKAGE_DIR);

async function health(port: number): Promise<"ok" | "unhealthy" | "unreachable"> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/eve/v1/health`, { signal: AbortSignal.timeout(2000) });
    return response.ok ? "ok" : "unhealthy";
  } catch {
    return "unreachable";
  }
}

/**
 * `docker compose up -d --build` in the package folder. The project's .env is passed with
 * --env-file, so the values never get written into the package.
 */
async function composeUp(root: string, dir: string): Promise<void> {
  const envFile = join(root, ".env");
  const hasEnv = await stat(envFile).then(() => true, () => false);
  const args = ["compose", ...(hasEnv ? ["--env-file", envFile] : []), "up", "-d", "--build"];
  await new Promise<void>((resolve, reject) => {
    const child = spawn("docker", args, { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const keep = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-4000); };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", () => reject(new ProjectError("Docker is not installed, or not on PATH.", {
      hint: "Install Docker, start it, then run nate deploy --up again."
    })));
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new ProjectError(`docker compose up failed with exit code ${code}.\n${output}`, {
        hint: `Read the message above. The same command can be run in ${dir}.`
      }));
    });
  });
}

/** Waits until every assistant answers its health check, or says which ones did not. */
async function waitHealthy(root: string, dir: string, services: PackageService[]): Promise<void> {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  for (;;) {
    const answers = await Promise.all(services.map(async (service) => [service, await health(service.port)] as const));
    const stuck = answers.filter(([, answer]) => answer !== "ok").map(([service, answer]) => `${service.assistant} (${answer})`);
    if (stuck.length === 0) return;
    if (Date.now() > deadline) {
      throw new ProjectError(`Not healthy after ${HEALTH_TIMEOUT_MS / 1000} seconds: ${stuck.join(", ")}.`, {
        hint: `Run docker compose --env-file ${relative(dir, join(root, ".env"))} logs in ${dir} to see why.`
      });
    }
    await new Promise((resolve) => setTimeout(resolve, HEALTH_POLL_MS));
  }
}

/** The grants that will apply, one row per person and grant. */
async function accessRows(root: string): Promise<{ person: string; action: string; scopes: string; fields: string; mode: string }[]> {
  const people = await loadPeople(join(root, "people.yaml"));
  return Object.values(people).sort((a, b) => (a.id < b.id ? -1 : 1)).flatMap((person) => person.grants.map((grant) => ({
    person: person.id,
    action: grant.action,
    scopes: grant.scopes === "*" ? "*" : grant.scopes.join(", "),
    fields: grant.fields?.join(", ") ?? "all the action returns",
    mode: grant.mode ?? "confirm",
  })));
}

function releaseLine(release: Release): string {
  return `Release ${release.number}${release.note === undefined ? "" : ` (${release.note})`}`;
}

export const releaseCommands: Record<string, ReleaseCommand> = {
  release: {
    summary: "Record the current definitions as a new release",
    usage: "nate release [--note <text>]",
    run: (args, ctx) => guarded(ctx, async () => {
      const note = parseArgs(args, [], ["--note"]).values.get("--note");
      const release = await createRelease(ctx.root, note === undefined ? {} : { note });
      const text = release.unchanged === true
        ? `No changes since release ${release.number}. Nothing new was made.`
        : `${releaseLine(release)} created.`;
      return { text, data: release };
    }),
  },
  releases: {
    summary: "List the releases, and mark the current one",
    usage: "nate releases",
    run: (args, ctx) => guarded(ctx, async () => {
      parseArgs(args, [], []);
      const current = await currentRelease(ctx.root);
      const releases = (await listReleases(ctx.root)).map((release) => ({ ...release, current: release.number === current?.number }));
      const text = releases.length === 0
        ? "No releases yet. Run nate release."
        : releases.map((r) => `${r.current ? "*" : " "} ${r.number}  ${r.at}  ${r.note ?? ""}`.trimEnd()).join("\n");
      return { text, data: releases };
    }),
  },
  rollback: {
    summary: "Point current at an earlier release, without changing people's access",
    usage: "nate rollback [number]",
    run: (args, ctx) => guarded(ctx, async () => {
      const { positional } = parseArgs(args, [], []);
      if (positional.length > 1) throw new UsageError("Rollback takes one release number at most.");
      const word = positional[0];
      const number = word === undefined ? undefined : Number(word);
      if (word !== undefined && !/^\d+$/.test(word)) throw new UsageError(`Rollback takes a release number, a whole number such as 2. Got "${word}".`);
      const result = await rollback(ctx.root, number);
      return { text: result.notice, data: result };
    }),
  },
  deploy: {
    summary: "Release any changes, write the package, and optionally start it",
    usage: "nate deploy [--up]",
    run: (args, ctx) => guarded(ctx, async () => {
      const { flags } = parseArgs(args, ["--up"], []);
      const release = await releaseForDeploy(ctx.root);
      const built: BuiltPackage = await buildPackage(ctx.root);
      const access = await accessRows(ctx.root);
      if (flags.has("--up")) {
        await composeUp(ctx.root, built.dir);
        await waitHealthy(ctx.root, built.dir, built.services);
      }
      const lines = [
        release.rolledBackFrom !== undefined ? `Using release ${release.number}, because release ${release.rolledBackFrom} was rolled back. To go forward again, run nate release.`
          : release.unchanged === true ? `No changes since release ${release.number}; using it.` : `${releaseLine(release)} created.`,
        `Package written to ${built.dir}.`,
        ...built.services.map((s) => `  ${s.assistant}  127.0.0.1:${s.port}`),
        ...built.warnings.map((w) => `Warning: ${w}`),
        "Access that will apply (person, action, scopes, mode):",
        ...access.map((row) => `  ${row.person}  ${row.action}  ${row.scopes}  ${row.mode}`),
        flags.has("--up") ? "Started, and every assistant is healthy." : "Not started. Run nate deploy --up to start it.",
      ];
      return {
        text: lines.join("\n"),
        data: { release, dir: built.dir, services: built.services, requiredEnv: built.requiredEnv, warnings: built.warnings, access, started: flags.has("--up") },
      };
    }),
  },
  "sync-access": {
    summary: "Copy people.yaml into the package, so removed access stops at once",
    usage: "nate sync-access",
    run: (args, ctx) => guarded(ctx, async () => {
      parseArgs(args, [], []);
      const dir = packageDir(ctx.root);
      const built = await stat(join(dir, "compose.yaml")).then(() => true, () => false);
      if (!built) {
        throw new ProjectError(`There is no package in ${dir} yet.`, {
          hint: "Run nate deploy first. sync-access only updates an existing package."
        });
      }
      const file = await syncAccess(ctx.root, dir);
      return { text: `Access copied to ${file}. Running assistants read it on their next request.`, data: { file } };
    }),
  },
  status: {
    summary: "Show the current release and whether each assistant answers its health check",
    usage: "nate status",
    run: (args, ctx) => guarded(ctx, async () => {
      parseArgs(args, [], []);
      const release = (await currentRelease(ctx.root)) ?? null;
      const services = await Promise.all((release === null ? [] : planServices(await loadProject(releaseProjectDir(ctx.root, release.number), { requirePeople: false }))).map(async (service) => ({
        ...service,
        health: await health(service.port),
      })));
      const lines = [
        release === null ? "No release yet. Run nate release." : `Current: ${releaseLine(release)}, made ${release.at}.`,
        ...services.map((s) => `  ${s.assistant}  127.0.0.1:${s.port}  ${s.health}`),
      ];
      return { text: lines.join("\n"), data: { release, services } };
    }),
  },
};
