import { accessMatrix, loadPeopleFile, loadProject, type AccessRow } from "../../core/index.ts";
import type { Command } from "../command.ts";
import { projectRoot } from "../project.ts";

function line(row: AccessRow): string {
  const parts = [`${row.person}: ${row.action} (${row.effect})`, `scopes ${row.scopes === "*" ? "*" : row.scopes.join(", ")}`];
  if (row.fields !== null) parts.push(`fields ${row.fields.join(", ")}`);
  if (row.mode !== null) parts.push(`mode ${row.mode}`);
  parts.push(`used by ${row.assistants.join(", ") || "no assistant"}`);
  return parts.join("  ");
}

export const accessCommand: Command = {
  summary: "Show who may use which action, and for which scopes",
  usage: "",
  example: "nate access --json",
  async run(args, ctx) {
    const root = await projectRoot(args, ctx);
    const project = await loadProject(root);
    const rows = accessMatrix(project, await loadPeopleFile(root));
    return {
      lines: rows.length === 0
        ? ["No one has any grants yet. Grant one with nate allow <person> <system.action> --scope <scope>."]
        : rows.map(line),
      data: { rows },
    };
  },
};
