import { addPerson } from "../../core/index.ts";
import { UsageError, type Command } from "../command.ts";
import { projectRoot } from "../project.ts";

export const personCommand: Command = {
  summary: "Add a person who may be given access",
  usage: "<person> --name <name> [--telegram <id>] [--id <system>=<id>]...",
  example: "nate person maria --name Maria --telegram 1001",
  options: {
    name: { type: "string", placeholder: "<name>", description: "The name the assistant uses for them." },
    telegram: { type: "string", placeholder: "<id>", description: "Their Telegram numeric user id. Each id belongs to one person." },
    id: { type: "string", multiple: true, placeholder: "<system>=<id>", description: "Their id in a system that keeps its own access rules, such as hub=1234." },
  },
  args: [{ name: "person" }],
  async run(args, ctx) {
    const id = args.arg("person");
    const name = args.required("name");
    const root = await projectRoot(args, ctx);
    const telegram = args.string("telegram");
    const pairs = args.strings("id").map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1), pair.includes("=")] as const);
    if (pairs.some(([system, value, ok]) => !ok || system === "" || value === "")) throw new UsageError("--id must be <system>=<id>, such as hub=1234.");
    const ids = pairs.length === 0 ? undefined : Object.fromEntries(pairs);
    await addPerson(root, { id, name, ...(telegram === undefined ? {} : { telegram }), ...(ids === undefined ? {} : { ids }) });
    return {
      lines: [`Added ${id} (${name}). They have no grants yet.`],
      data: { person: { id, name, ...(telegram === undefined ? {} : { telegram }), grants: [] } },
      next: `nate allow ${id} <system.action> --scope <scope>`,
    };
  },
};
