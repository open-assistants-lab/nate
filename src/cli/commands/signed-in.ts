import { EVERYONE, addSignedIn } from "../../core/index.ts";
import type { Command } from "../command.ts";
import { projectRoot } from "../project.ts";

export const signedInCommand: Command = {
  summary: "Let everyone the business's own app has signed in use what you then allow",
  usage: "<id name>",
  example: "nate signed-in hub",
  args: [{ name: "from" }],
  async run(args, ctx) {
    const from = args.arg("from");
    await addSignedIn(await projectRoot(args, ctx), from);
    return {
      lines: [`Anyone the app signs in with a ${from} id can now be given access.`, "They can only use systems that are told who is asking (nate connect --person) and check it themselves."],
      data: { from },
      next: `nate allow ${EVERYONE} <system.action> --scope '*'`,
    };
  },
};
