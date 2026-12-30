import { allow } from "../../core/index.ts";
import { canonicalJson } from "../../runtime/canonical.ts";
import { UsageError, type Command } from "../command.ts";
import { describeGrants } from "./format.ts";
import { isDeployed, projectRoot } from "../project.ts";

export const allowCommand: Command = {
  summary: "Give a person access to an action, for some scopes",
  usage: "<person> <system.action> --scope <value>... | --scope '*' [--field <name>]... [--direct]",
  example: "nate allow maria shop.list_counts --scope north --field siteId --field count",
  options: {
    scope: { type: "string", multiple: true, placeholder: "<value>", description: "A scope value, such as north. Or '*' for every scope, on its own." },
    field: { type: "string", multiple: true, placeholder: "<name>", description: "A field they may see. Default: every field the action returns." },
    direct: { type: "boolean", description: "A write runs without asking for confirmation. Writes only." },
  },
  args: [{ name: "person" }, { name: "action" }],
  async run(args, ctx) {
    const person = args.arg("person");
    const action = args.arg("action");
    const values = args.strings("scope");
    if (values.length === 0) {
      throw new UsageError("--scope is required at least once.", "Give --scope north, or --scope '*' for every scope.");
    }
    if (values.includes("*") && values.length > 1) {
      throw new UsageError("--scope '*' cannot be mixed with other scopes.", "Use --scope '*' on its own, or list the scopes you mean.");
    }
    const fields = args.strings("field");
    const root = await projectRoot(args, ctx);
    const change = await allow(root, {
      person,
      action,
      scopes: values.includes("*") ? "*" : values,
      ...(fields.length === 0 ? {} : { fields }),
      ...(args.flag("direct") ? { mode: "direct" as const } : {}),
    });
    const changed = canonicalJson(change.before) !== canonicalJson(change.after);
    return {
      lines: changed
        ? [`Granted ${action} to ${person}.`, ...describeGrants(person, change.after)]
        : [`No change: ${person} already has this grant for ${action}.`],
      data: { person, action, changed, before: change.before, after: change.after },
      next: (await isDeployed(root)) ? "nate sync-access" : "nate check",
    };
  },
};
