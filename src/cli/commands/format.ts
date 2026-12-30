import type { Grant } from "../../runtime/types.ts";

/** One line per grant, the same wording in every command. */
export function describeGrant(grant: Grant): string {
  const parts = [grant.action, `scopes ${grant.scopes === "*" ? "*" : grant.scopes.join(", ")}`];
  if (grant.fields !== undefined) parts.push(`fields ${grant.fields.join(", ")}`);
  if (grant.mode !== undefined) parts.push(`mode ${grant.mode}`);
  return parts.join("  ");
}

/** The lines that show a person's grants, or say there are none. */
export function describeGrants(person: string, grants: Grant[]): string[] {
  if (grants.length === 0) return [`${person} has no grants yet.`];
  return [`${person} grants:`, ...grants.map((grant) => `  ${describeGrant(grant)}`)];
}
