import { releaseCommands } from "../../release/commands.ts";
import type { ArgSpec, Command, OptionSpec } from "../command.ts";
import { UsageError } from "../command.ts";
import { projectRoot } from "../project.ts";

interface Shape { example: string; options?: Record<string, OptionSpec>; args?: ArgSpec[]; next?: string }

const shapes: Record<string, Shape> = {
  release: { example: 'nate release --note "Later cutoff"', options: { note: { type: "string", placeholder: "<text>", description: "Why this release exists." } }, next: "nate deploy" },
  releases: { example: "nate releases" },
  rollback: { example: "nate rollback 2", args: [{ name: "number", optional: true }], next: "nate deploy" },
  deploy: { example: "nate deploy", options: { up: { type: "boolean", description: "Also build and start the containers on this machine." } }, next: "nate status" },
  "sync-access": { example: "nate sync-access" },
  status: { example: "nate status" },
};

function adapt(name: string, shape: Shape): Command {
  const inner = releaseCommands[name]!;
  return {
    summary: inner.summary,
    usage: inner.usage.replace(`nate ${name}`, "").trim(),
    example: shape.example,
    ...(shape.options ? { options: shape.options } : {}),
    ...(shape.args ? { args: shape.args } : {}),
    async run(args, ctx) {
      const words: string[] = [];
      for (const [option, spec] of Object.entries(shape.options ?? {})) {
        const value = args.string(option);
        if (spec.type === "string" && value !== undefined) words.push(`--${option}`, value);
        if (spec.type === "boolean" && args.flag(option)) words.push(`--${option}`);
      }
      for (const { name: arg } of shape.args ?? []) {
        const value = args.optionalArg(arg);
        if (value !== undefined) words.push(value);
      }
      const lines: string[] = [];
      const { code, data } = await inner.run(words, { root: await projectRoot(args, ctx), json: false, out: (text) => lines.push(text), err: () => undefined });
      if (code !== 0) {
        const { error, hint } = data as { error: string; hint?: string };
        if (code === 2) throw new UsageError(error, hint);
        return { failure: { message: error, ...(hint ? { hint } : {}) } };
      }
      return { lines, data: Array.isArray(data) ? { [name]: data } : { ...(data as object) }, ...(shape.next ? { next: shape.next } : {}) };
    },
  };
}

export const releaseCliCommands: Record<string, Command> = Object.fromEntries(Object.entries(shapes).map(([name, shape]) => [name, adapt(name, shape)]));
