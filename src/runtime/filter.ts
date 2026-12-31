import type { CompiledAction } from "./types.ts";

export const NOT_FOUND = "not found or not permitted";

export type FilterResult = { ok: true; data: unknown } | { ok: false; reason: string };

const ONLY_VISIBLE = "only what this person may see";

type Coverage = "complete" | "incomplete" | "unknown";

/**
 * Keeps only the rows or record the caller may see, and only the allowed fields.
 * Any shape problem withholds the whole response: nothing about it reaches the caller.
 */
export function filterResponse(
  action: CompiledAction,
  body: unknown,
  scopes: string[] | "*",
  fields?: string[],
): FilterResult {
  const allowed = allowedFields(action, fields);
  const scopeField = action.response.scopeField;
  const itemsPath = action.response.items;
  if (scopes !== "*" && scopeField === undefined && action.response.systemChecksScope !== true) {
    return withhold(`The reply to ${action.id} does not say which scope it belongs to, so it cannot be checked. Set response.scopeField, or response.systemChecksScope if the business system limits it.`);
  }
  if (itemsPath === undefined) return filterRecord(body, scopes, scopeField, allowed);

  const rows = itemsPath === "" ? body : valueAt(body, itemsPath);
  if (!Array.isArray(rows)) {
    return withhold(`The response has no list at "${itemsPath}". Nothing was returned.`);
  }
  const kept: unknown[] = [];
  for (const row of rows) {
    if (!isObject(row)) return withhold(`A row in "${itemsPath}" is not an object. Nothing was returned.`);
    if (scopes !== "*" && scopeField !== undefined) {
      const scope = scopeValue(row, scopeField);
      if (scope === undefined) return withhold(`A row in "${itemsPath}" has no ${scopeField} value. Nothing was returned.`);
      if (!scopes.includes(scope)) continue;
    }
    kept.push(pick(row, allowed));
  }
  // Rows outside the person's access are left out without a trace, by us or by the system. The reader must know
  // that can happen, or an absent row would be read as "there is none". Said every time, so it reveals nothing.
  const cut = action.person !== undefined || (scopes !== "*" && action.scopeParam === undefined);
  return { ok: true, data: { items: kept, coverage: coverageOf(body, scopes === "*" ? rows.length : undefined, action.response.complete), ...(cut ? { shows: ONLY_VISIBLE } : {}) } };
}

/**
 * Whether the reply says it holds every row. Only that answer leaves the filter: never the field,
 * its value, a cursor or a total, since those can show what other scopes hold.
 */
function coverageOf(body: unknown, received: number | undefined, complete: CompiledAction["response"]["complete"]): Coverage {
  if (complete === undefined) return "unknown";
  const value = valueAt(body, complete.field);
  if (value === undefined) return "unknown";
  if ("countsRows" in complete) return typeof value !== "number" || received === undefined ? "unknown" : value === received ? "complete" : "incomplete";
  return value === complete.equals ? "complete" : "incomplete";
}

function filterRecord(
  body: unknown,
  scopes: string[] | "*",
  scopeField: string | undefined,
  allowed: string[] | undefined,
): FilterResult {
  if (!isObject(body)) {
    if (scopes === "*" && allowed === undefined) return { ok: true, data: body };
    return withhold("The response is not an object. Nothing was returned.");
  }
  if (scopes !== "*" && scopeField !== undefined) {
    const scope = scopeValue(body, scopeField);
    if (scope === undefined) return withhold(`The response has no ${scopeField} value. Nothing was returned.`);
    if (!scopes.includes(scope)) return { ok: false, reason: NOT_FOUND };
  }
  return { ok: true, data: pick(body, allowed) };
}

/** The action's own fields, narrowed by the caller's fields. Never widened. */
function allowedFields(action: CompiledAction, fields: string[] | undefined): string[] | undefined {
  const own = action.response.fields;
  if (fields === undefined) return own;
  if (own === undefined) return fields;
  return own.filter((field) => fields.includes(field));
}

function pick(value: Record<string, unknown>, allowed: string[] | undefined): Record<string, unknown> {
  if (allowed === undefined) return value;
  const out: Record<string, unknown> = {};
  for (const field of allowed) {
    if (Object.hasOwn(value, field)) out[field] = value[field];
  }
  return out;
}

function scopeValue(row: Record<string, unknown>, field: string): string | undefined {
  if (!Object.hasOwn(row, field)) return undefined;
  const value = row[field];
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return undefined;
}

export function valueAt(body: unknown, path: string): unknown {
  let current: unknown = body;
  for (const key of path.split(".")) {
    if (!isObject(current) || !Object.hasOwn(current, key)) return undefined;
    current = current[key];
  }
  return current;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function withhold(reason: string): FilterResult {
  return { ok: false, reason };
}
