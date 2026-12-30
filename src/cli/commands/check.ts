import { checkProject, type Finding } from "../../core/index.ts";
import type { Command } from "../command.ts";
import { environmentFor, projectRoot } from "../project.ts";

function line(finding: Finding): string[] {
  const head = `${finding.level.toUpperCase()} ${finding.where}: ${finding.message}`;
  return finding.hint === undefined ? [head] : [head, `  Hint: ${finding.hint}`];
}

export const checkCommand: Command = {
  summary: "Check the whole project without changing anything",
  usage: "",
  example: "nate check --json",
  async run(args, ctx) {
    const root = await projectRoot(args, ctx);
    const result = await checkProject(root, await environmentFor(root, ctx));
    const errors = result.findings.filter((finding) => finding.level === "error");
    const warnings = result.findings.filter((finding) => finding.level === "warning");
    const summary = `${errors.length} error(s), ${warnings.length} warning(s).`;
    const first = errors[0];
    return {
      lines: [...result.findings.flatMap(line), summary],
      data: { errors: errors.length, warnings: warnings.length, findings: result.findings },
      ...(result.ok
        ? {}
        : {
            failure: {
              message: `${summary} Fix the errors, then run nate check again.`,
              ...(first?.hint === undefined ? {} : { hint: first.hint }),
            },
          }),
    };
  },
};
