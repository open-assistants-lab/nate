import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { connectSystem, ProjectError, type ConnectResult } from "../../core/index.ts";
import type { SystemAuth } from "../../runtime/types.ts";
import { UsageError, type Command } from "../command.ts";
import { projectRoot } from "../project.ts";

const SPEC_TIMEOUT_MS = 20_000;

/** `none`, `bearer:ENV`, or `header:Name:ENV`. Only the variable name is stored, never a value. */
export function parseAuth(raw: string): SystemAuth {
  if (raw === "none") return { type: "none" };
  const parts = raw.split(":");
  if (parts[0] === "bearer" && parts.length === 2 && parts[1]) return { type: "bearer", env: parts[1] };
  if (parts[0] === "header" && parts.length === 3 && parts[1] && parts[2]) return { type: "header", header: parts[1], env: parts[2] };
  throw new UsageError(`--auth must be none, bearer:ENV or header:Name:ENV. Got "${raw}".`, "ENV is the name of a variable in .env, such as SHOP_TOKEN.");
}

/** The API description, from a file or from an https address. */
async function readSpec(spec: string, cwd: string): Promise<string> {
  if (spec.startsWith("http://")) {
    throw new UsageError("--spec must be a file or an https address. Plain http is not read.", "Download the description and pass the file, or use https.");
  }
  if (spec.startsWith("https://")) {
    const response = await fetch(spec, { signal: AbortSignal.timeout(SPEC_TIMEOUT_MS) });
    if (!response.ok) {
      throw new ProjectError(`The API description at ${spec} could not be fetched: HTTP ${response.status}.`, {
        hint: "Check the address, or download the description and pass the file with --spec.",
      });
    }
    return response.text();
  }
  const file = resolve(cwd, spec);
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ProjectError(`${file} does not exist.`, { file, hint: "Check the --spec path. It is relative to the folder you run nate from." });
    }
    throw error;
  }
}

export const connectCommand: Command = {
  summary: "Connect an API description as a system",
  usage: "<system> --spec <file or https url> --auth none|bearer:ENV|header:Name:ENV [options]",
  example: "nate connect shop --spec shop.openapi.json --auth bearer:SHOP_TOKEN --scope siteId",
  options: {
    spec: { type: "string", placeholder: "<file or https url>", description: "The OpenAPI description. It is saved unchanged in systems/." },
    "base-url": { type: "string", placeholder: "<url>", description: "Where the API is. Default: the first server in the description." },
    auth: { type: "string", placeholder: "<auth>", description: "none, bearer:ENV or header:Name:ENV. ENV names a variable in .env." },
    scope: { type: "string", placeholder: "<input>", description: "The input that carries the scope, such as siteId." },
    write: { type: "string", multiple: true, placeholder: "<operation>", description: "A write to include, by operationId or METHOD /path. Writes are off unless named." },
    read: { type: "string", multiple: true, placeholder: "<operation>", description: "A POST that only searches, to connect as a read. Check that it changes nothing." },
    person: { type: "string", placeholder: "<header:id>", description: "For a system with its own access rules: the header that says who is asking, and a name for that id, such as X-User-Id:hub." },
    only: { type: "string", multiple: true, placeholder: "<operation>", description: "Connect only these reads. Default: every GET." },
  },
  args: [{ name: "system" }],
  async run(args, ctx) {
    const id = args.arg("system");
    const spec = args.required("spec");
    const auth = parseAuth(args.required("auth"));
    const only = args.strings("only");
    const who = args.string("person")?.split(":");
    if (who !== undefined && (who.length !== 2 || !who[0] || !who[1])) throw new UsageError("--person must be Header:id, such as X-User-Id:hub.", "Then give each person theirs: nate person maria --name Maria --id hub=<their id>.");
    const root = await projectRoot(args, ctx);
    const result: ConnectResult = await connectSystem(root, {
      id,
      specText: await readSpec(spec, ctx.cwd),
      auth,
      ...(args.string("base-url") === undefined ? {} : { baseUrl: args.string("base-url") }),
      ...(args.string("scope") === undefined ? {} : { scopeParam: args.string("scope") }),
      writes: args.strings("write"),
      reads: args.strings("read"),
      ...(who === undefined ? {} : { person: { header: who[0]!, id: who[1]! } }),
      ...(only.length === 0 ? {} : { operations: only }),
    });
    const reads = result.added.filter((item) => item.effect === "read").map((item) => item.action);
    const writes = result.added.filter((item) => item.effect === "write").map((item) => item.action);
    const first = result.added[0]?.action ?? "<action>";
    return {
      lines: [
        `Connected ${id} as ${result.file}`,
        `  reads: ${reads.join(", ") || "none"}`,
        `  writes: ${writes.join(", ") || "none"}`,
        `  skipped: ${result.skipped.length}`,
        ...result.skipped.map((item) => `    ${item.operation}: ${item.reason}`),
        ...result.warnings.map((warning) => `  warning: ${warning}`),
        ...(result.lookups === undefined ? [] : [
          `  suggestion: for the previews below, add this under actions in ${result.file}, and grant it to everyone who may make the change.`,
          ...result.lookups.split("\n").map((line) => `    ${line}`),
        ]),
        ...result.suggestions.flatMap((item) => [
          `  suggestion: show people what ${item.action} will change. Check this, then add it to ${result.file} under actions.${item.action}. ${item.note}`,
          ...item.yaml.split("\n").map((line) => `    ${line}`),
        ]),
      ],
      data: { file: result.file, added: result.added, skipped: result.skipped, warnings: result.warnings, suggestions: result.suggestions, lookups: result.lookups },
      next: `nate add <assistant> --name <name> --purpose <purpose> --action ${first.includes(".") ? first : `${id}.${first}`}`,
    };
  },
};
