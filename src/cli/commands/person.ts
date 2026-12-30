import { addPerson } from "../../core/index.ts";
import type { Command } from "../command.ts";
import { projectRoot } from "../project.ts";

export const personCommand: Command = {
  summary: "Add a person who may be given access",
  usage: "<id> --name <name> [--telegram <id>]",
  example: "nate person maria --name Maria --telegram 1001",
  options: {
    name: { type: "string", placeholder: "<name>", description: "The name the assistant uses for them." },
    telegram: { type: "string", placeholder: "<id>", description: "Their Telegram numeric user id. Each id belongs to one person." },
  },
  args: [{ name: "id" }],
  async run(args, ctx) {
    const id = args.arg("id");
    const name = args.required("name");
    const root = await projectRoot(args, ctx);
    const telegram = args.string("telegram");
    await addPerson(root, { id, name, ...(telegram === undefined ? {} : { telegram }) });
    return {
      lines: [`Added ${id} (${name}). They have no grants yet.`],
      data: { person: { id, name, ...(telegram === undefined ? {} : { telegram }), grants: [] } },
      next: `nate allow ${id} <system.action> --scope <scope>`,
    };
  },
};
