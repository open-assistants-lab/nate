import { revoke } from "../../core/index.ts";
import { canonicalJson } from "../../runtime/canonical.ts";
import type { Command } from "../command.ts";
import { describeGrants } from "./format.ts";
import { isDeployed, projectRoot } from "../project.ts";

export const revokeCommand: Command = {
  summary: "Take away a person's grants for one action, or for all actions",
  usage: "<person> [system.action]",
  example: "nate revoke sam shop.set_price",
  args: [{ name: "person" }, { name: "action", optional: true }],
  async run(args, ctx) {
    const person = args.arg("person");
    const action = args.optionalArg("action");
    const root = await projectRoot(args, ctx);
    const change = await revoke(root, { person, ...(action === undefined ? {} : { action }) });
    const changed = canonicalJson(change.before) !== canonicalJson(change.after);
    const scope = action === undefined ? "all their grants" : `their grant for ${action}`;
    return {
      lines: changed
        ? [`Removed ${scope} from ${person}.`, ...describeGrants(person, change.after)]
        : [`No change: ${person} had no ${action === undefined ? "grants" : `grant for ${action}`} to remove.`],
      data: { person, action: action ?? null, changed, before: change.before, after: change.after },
      next: (await isDeployed(root)) ? "nate sync-access" : "nate access",
    };
  },
};
