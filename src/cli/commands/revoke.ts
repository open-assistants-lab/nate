import { join } from "node:path";
import { EVERYONE, revoke } from "../../core/index.ts";
import { SIGNED_IN } from "../../runtime/types.ts";
import { canonicalJson } from "../../runtime/canonical.ts";
import { loadPeople } from "../../runtime/people.ts";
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
    const wanted = { person, ...(action === undefined ? {} : { action }) };
    // Already gone here must not stop it being taken away from the deployed copy.
    const gone = person === EVERYONE && (await loadPeople(join(root, "people.yaml")))[SIGNED_IN] === undefined;
    const change = gone ? { before: [], after: [] } : await revoke(root, wanted);
    // Taking access away must not wait for a second command. Only this removal is applied to the deployed copy.
    const deployed = await isDeployed(root);
    const copy = join(root, ".nate/deploy/access");
    if (deployed) {
      const live = await loadPeople(join(copy, "people.yaml"));
      if (person === EVERYONE ? live[SIGNED_IN] !== undefined : Object.hasOwn(live, person)) await revoke(copy, wanted);
    }
    const changed = canonicalJson(change.before) !== canonicalJson(change.after);
    const scope = action === undefined ? "all their grants" : `their grant for ${action}`;
    return {
      lines: changed
        ? [`Removed ${scope} from ${person}${deployed ? ", here and in the deployed copy" : ""}.`, ...describeGrants(person, change.after)]
        : [`No change: ${person} had no ${action === undefined ? "grants" : `grant for ${action}`} to remove.`],
      data: { person, action: action ?? null, changed, deployed, before: change.before, after: change.after },
      next: "nate access",
    };
  },
};
