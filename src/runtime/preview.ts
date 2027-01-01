import { createHash } from "node:crypto";
import { canonicalJson } from "./canonical.ts";
import type { CompiledAction, CompiledPreview, Confirmation, PreviewNames } from "./types.ts";

type Row = Record<string, unknown>;

/** What the person is shown, a fingerprint of it that changes when the record does, and whether the record already holds the new values. */
export type Preview = { ok: true; text: string; card: Confirmation; shown: string; done?: boolean } | { ok: false; reason: string };

/** Reads through the guard, as the same person. Gives the record, or the rows of a list. */
export type LookUp = (actionId: string, input: Row) => Promise<{ ok: true; data: unknown } | { ok: false; reason: string }>;

const NOTHING = "(none)";
const SAME = "(no change)";

/** Text that could pass for another line, a list, an arrow or Nate's own words is quoted and escaped. */
export function visible(value: unknown): string {
  const plain = typeof value === "string" && value !== "" && value.trim() === value
    && !/[\p{C}\p{Zl}\p{Zp}"→]/u.test(value) && value !== NOTHING && !value.endsWith(SAME);
  if (plain) return value;
  return escaped(JSON.stringify(value));
}

const escaped = (text: string): string => text.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);

/** A value on its own, where nothing beside it could be mistaken for it, so it needs no quotes. */
const asData = (value: unknown, names?: Names): string | null => {
  const { text } = list(value, names);
  return text === NOTHING && isNothing(value) ? null : names === undefined && typeof value === "string" ? escaped(value) : text;
};

/** The inputs as they are, for a change with no preview. */
export function inputsCard(action: CompiledAction, input: unknown, leaveOut: ReadonlySet<string> = new Set()): Confirmation {
  const sends = Object.entries((input ?? {}) as Row).filter(([name]) => !leaveOut.has(name)).map(([name, value]) => ({ name, value: value === "" || (Array.isArray(value) && value.length === 0) ? JSON.stringify(value) : asData(value) }));
  return { action: action.id, title: action.description, record: null, changedSinceAsked: false, changes: [], sends };
}

/** Every value that will be sent, so the person confirms the change and not a summary of it. */
export function describeChange(action: CompiledAction, input: unknown, leaveOut: ReadonlySet<string> = new Set()): string[] {
  return Object.entries((input ?? {}) as Row).filter(([key]) => !leaveOut.has(key)).map(([key, value]) => `${key}: ${visible(value)}`);
}

export const headline = (action: CompiledAction): string => `${action.description} (${action.id})`;

/** Looks up the record a change is about and says what will be different. Knows nothing about the system. */
export async function buildPreview(action: CompiledAction, preview: CompiledPreview, input: Row, lookUp: LookUp): Promise<Preview> {
  const found = await lookUp(preview.lookup, inputsFor(preview.with, input));
  if (!found.ok) return found;
  const record = oneRecord(found.data, preview.find, input);
  if (typeof record === "string") return { ok: false, reason: record };

  const unseen = [...preview.title, ...preview.changes.map((change) => change.now)].find((field) => !Object.hasOwn(record, field));
  if (unseen !== undefined) return { ok: false, reason: `The record has no ${unseen} that this person may see.` };

  const title = preview.title.map((field) => record[field]);
  const lines: string[] = [];
  const now: unknown[] = [];
  const reached: boolean[] = [];
  const cards: Confirmation["changes"] = [];
  for (const change of preview.changes) {
    now.push(record[change.now]);
    let names: Names | undefined;
    if (change.names !== undefined) {
      const loaded = await loadNames(change.names, input, lookUp);
      if ("reason" in loaded) return { ok: false, reason: loaded.reason };
      names = loaded.names;
    }
    const before = list(record[change.now], names);
    const changes = change.becomes !== undefined || (change.after !== undefined && given(input, change.after) !== undefined);
    if (!changes) {
      lines.push(`${change.label}: ${before.text}`);
      cards.push({ label: change.label, now: asData(record[change.now], names) });
      continue;
    }
    reached.push(sameValue(record[change.now], change.becomes ?? given(input, change.after!)));
    const next = list(change.becomes ?? given(input, change.after!), names);
    if (next.unnamed) return { ok: false, reason: `${change.label} names something ${action.system} does not list.` };
    cards.push({ label: change.label, now: asData(record[change.now], names), after: asData(change.becomes ?? given(input, change.after!), names) });
    lines.push(before.text === next.text ? `${change.label}: ${before.text} ${SAME}` : `${change.label}: ${before.text} → ${next.text}`);
  }

  const covered = new Set(preview.changes.flatMap((change) => change.after ?? []));
  const text = [
    headline(action),
    ...(title.length === 0 ? [] : [title.map((value) => (typeof value === "string" && value.includes(": ") ? JSON.stringify(visible(value)) : list(Array.isArray(value) ? value : [value].filter((item) => item !== null && item !== "")).text)).join(", ")]),
    ...lines,
    ...describeChange(action, input, covered),
  ].join("\n");
  const named = title.map((value) => asData(value)).filter((value) => value !== null);
  const card: Confirmation = { ...inputsCard(action, input, covered), record: named.length === 0 ? null : named.length === 1 ? named[0]! : title.filter((value) => !isNothing(value)).map((value) => (typeof value === "string" && value.includes(",") ? JSON.stringify(asData(value)) : asData(value))).join(", "), changes: cards };
  // The values as they came too: "8" and 8 read the same but are not the same record.
  return { ok: true, text, card, shown: createHash("sha256").update(canonicalJson({ text, title, now })).digest("hex"), ...(reached.length === 0 ? {} : { done: reached.every(Boolean) }) };
}

/** A list of ids is the same in any order. */
function sameValue(a: unknown, b: unknown): boolean {
  const plain = (value: unknown) => canonicalJson(Array.isArray(value) ? value.map((item) => canonicalJson(item)).sort() : value);
  return sameId(a, b) || plain(a) === plain(b);
}

/** Only what was sent: an input called `constructor` must not find the one every object has. */
const given = (values: Row, name: string): unknown => (Object.hasOwn(values, name) ? values[name] : undefined);

function inputsFor(mapping: Record<string, string>, input: Row): Row {
  return Object.fromEntries(Object.entries(mapping).map(([to, from]) => [to, given(input, from)]).filter(([, value]) => value !== undefined));
}

function oneRecord(data: unknown, find: Record<string, string> | undefined, input: Row): Row | string {
  if (find === undefined) return isRow(data) ? data : "The lookup did not return one record.";
  const matches = rowsOf(data).filter((row) => Object.entries(find).every(([field, from]) => sameId(given(row, field), given(input, from))));
  if (matches.length > 1) return "More than one record matches, so it is not clear which one would change.";
  return matches[0] ?? "No record matches, or this person may not see it.";
}

const rowsOf = (data: unknown): Row[] => (isRow(data) && Array.isArray(data.items) ? data.items.filter(isRow) : []);

/** An address holds text, so a system that counts in numbers still matches. */
function sameId(a: unknown, b: unknown): boolean {
  const scalar = (value: unknown) => typeof value === "string" || typeof value === "number";
  return scalar(a) && scalar(b) && String(a) === String(b);
}

type Names = Map<string, string>;

async function loadNames(source: PreviewNames, input: Row, lookUp: LookUp): Promise<{ names: Names } | { reason: string }> {
  const found = await lookUp(source.lookup, inputsFor(source.with, input));
  if (!found.ok) return { reason: found.reason };
  const names: Names = new Map();
  const ids = new Map<string, Set<string>>();
  for (const row of rowsOf(found.data)) {
    const id = row[source.id];
    const name = row[source.name];
    if ((typeof id !== "string" && typeof id !== "number") || typeof name !== "string" || name === "") continue;
    if (names.has(String(id)) && names.get(String(id)) !== name) return { reason: `${source.lookup} gives one ${source.id} two names.` };
    names.set(String(id), name);
    ids.set(name, (ids.get(name) ?? new Set()).add(String(id)));
  }
  for (const [id, name] of names) names.set(id, ids.get(name)!.size > 1 ? `${visibleItem(name)} [${visible(id)}]` : visibleItem(name));
  return { names };
}

/** One value or a list of them. With `names`, ids become names; `unnamed` says one had none. */
function list(value: unknown, names?: Names): { text: string; unnamed: boolean } {
  let unnamed = false;
  const one = (item: unknown, many: boolean): string => {
    const name = typeof item === "string" || typeof item === "number" ? names?.get(String(item)) : undefined;
    if (names !== undefined && name === undefined) unnamed = true;
    return name ?? (many ? visibleItem(item) : visible(item));
  };
  if (isNothing(value)) return { text: NOTHING, unnamed };
  const text = Array.isArray(value) ? value.map((item) => one(item, true)).join(", ") : one(value, false);
  return { text, unnamed };
}

const isNothing = (value: unknown): boolean => value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);

/** Inside a list, a comma would look like two items. */
const visibleItem = (value: unknown): string => (typeof value === "string" && value.includes(",") ? JSON.stringify(visible(value)) : visible(value));

function isRow(value: unknown): value is Row {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
