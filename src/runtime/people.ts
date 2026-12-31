import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { canonicalJson } from "./canonical.ts";
import { SIGNED_IN, type Grant, type People, type Person, type SignedIn } from "./types.ts";

const PERSON_ID = /^[a-z][a-z0-9_-]*$/;
const PERSON_KEYS = ["name", "telegram", "ids", "grants"];
const GRANT_KEYS = ["action", "scopes", "fields", "mode"];

export function parsePeople(text: string): People {
  const root = parse(text) as unknown;
  if (!isMap(root)) throw new Error("people.yaml must be a mapping with a top-level people key.");
  rejectUnknownKeys(root, ["people", "signedIn"], "people.yaml");
  if (!isMap(root.people)) throw new Error("people.yaml: people must be a mapping of person ids to people.");

  // Null prototype, so an id such as "constructor" never finds an inherited property.
  const people: People = Object.create(null);
  const telegramOwners = new Map<string, string>();
  const idOwners = new Map<string, string>();
  for (const [id, raw] of Object.entries(root.people)) {
    if (id === "signed-in") throw new Error("people.signed-in: this name stands for everyone the app has signed in. Choose another id.");
    if (!PERSON_ID.test(id)) {
      throw new Error(`people.${id}: person ids must match ${PERSON_ID.source} (lower-case letters, digits, _ and -).`);
    }
    const person = parsePerson(id, raw);
    if (person.telegram !== undefined) {
      const owner = telegramOwners.get(person.telegram);
      if (owner !== undefined) {
        throw new Error(`people.${id}.telegram: "${person.telegram}" is already used by people.${owner}. Each telegram id may belong to one person.`);
      }
      telegramOwners.set(person.telegram, id);
    }
    for (const [system, value] of Object.entries(person.ids ?? {})) {
      const key = canonicalJson([system, value]);
      const owner = idOwners.get(key);
      if (owner !== undefined) throw new Error(`people.${id}.ids.${system}: already used by people.${owner}. Each id may belong to one person.`);
      idOwners.set(key, id);
    }
    people[id] = person;
  }
  if (root.signedIn !== undefined) people[SIGNED_IN] = parseSignedIn(root.signedIn);
  return people;
}

function parseSignedIn(raw: unknown): SignedIn {
  if (!isMap(raw)) throw new Error("signedIn: must be a mapping with from and grants.");
  rejectUnknownKeys(raw, ["from", "grants"], "signedIn");
  if (typeof raw.from !== "string" || !/^[a-z][a-z0-9_]*$/.test(raw.from)) throw new Error("signedIn.from: must name the id the application sends, such as hub.");
  if (raw.grants !== undefined && !Array.isArray(raw.grants)) throw new Error("signedIn.grants: must be a list.");
  return { from: raw.from, grants: (raw.grants ?? []).map((grant: unknown, index: number) => parseGrant(`signedIn.grants[${index}]`, grant)) };
}

/** How a person known only to the host application is named here and in receipts. No listed id can contain a colon. */
export function signedInId(from: string, user: string): string {
  return `${from}:${user}`;
}

/**
 * Finds a person by id. `hub:123` is whoever the host application calls 123: the listed person with that id if
 * there is one, so a listing always wins, and otherwise someone with the grants everyone signed in there has.
 */
export function personFor(people: People, id: string | undefined): Person | undefined {
  if (id === undefined) return undefined;
  if (Object.hasOwn(people, id)) return people[id];
  const everyone = people[SIGNED_IN];
  const colon = id.indexOf(":");
  if (everyone === undefined || colon < 1 || id.slice(0, colon) !== everyone.from) return undefined;
  const user = id.slice(colon + 1);
  if (!/^[\x21-\x7e]{1,200}$/.test(user)) return undefined;
  const listed = Object.values(people).find((person) => person.ids !== undefined && Object.hasOwn(person.ids, everyone.from) && person.ids[everyone.from] === user);
  return listed ?? { id, name: "a signed-in member of staff", ids: { [everyone.from]: user }, signedInFrom: everyone.from, grants: everyone.grants };
}

export async function loadPeople(file: string): Promise<People> {
  return parsePeople(await readFile(file, "utf8"));
}

/** Changes when access changes; ignores the name. Grants are sorted so their order does not matter. */
export function accessFingerprint(person: Person): string {
  const grants = person.grants.map((grant) => canonicalJson({
    action: grant.action,
    scopes: grant.scopes === "*" ? "*" : [...new Set(grant.scopes)].sort(),
    fields: grant.fields === undefined ? null : [...new Set(grant.fields)].sort(),
    mode: grant.mode ?? "confirm",
  })).sort();
  // Whoever the business system sees is part of the access. Without ids the value is what it always was.
  const access = person.ids === undefined ? grants : { grants, ids: person.ids };
  return createHash("sha256").update(canonicalJson(access)).digest("hex").slice(0, 16);
}

function parsePerson(id: string, raw: unknown): Person {
  const where = `people.${id}`;
  if (!isMap(raw)) throw new Error(`${where}: must be a mapping with name and grants.`);
  rejectUnknownKeys(raw, PERSON_KEYS, where);
  if (typeof raw.name !== "string" || raw.name.trim() === "") {
    throw new Error(`${where}.name: required, and must be a non-empty string.`);
  }
  const person: Person = { id, name: raw.name, grants: [] };
  if (raw.telegram !== undefined) {
    if (typeof raw.telegram !== "string" || raw.telegram === "") {
      throw new Error(`${where}.telegram: must be a quoted string of digits, for example "1001".`);
    }
    person.telegram = raw.telegram;
  }
  if (raw.ids !== undefined) {
    if (!isMap(raw.ids)) throw new Error(`${where}.ids: must be a mapping such as { hub: "123" }.`);
    const ids: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const [system, value] of Object.entries(raw.ids)) {
      // It is sent as a header, so only plain visible characters.
      if (typeof value !== "string" || !/^[\x21-\x7e]+$/.test(value)) throw new Error(`${where}.ids.${system}: must be quoted text without spaces or line breaks.`);
      ids[system] = value;
    }
    person.ids = ids;
  }
  if (raw.grants !== undefined) {
    if (!Array.isArray(raw.grants)) throw new Error(`${where}.grants: must be a list.`);
    person.grants = raw.grants.map((grant, index) => parseGrant(`${where}.grants[${index}]`, grant));
  }
  return person;
}

function parseGrant(where: string, raw: unknown): Grant {
  if (!isMap(raw)) throw new Error(`${where}: must be a mapping with action and scopes.`);
  rejectUnknownKeys(raw, GRANT_KEYS, where);
  if (typeof raw.action !== "string" || raw.action === "") {
    throw new Error(`${where}.action: required, and must be an action id such as stock.list_counts.`);
  }
  const grant: Grant = { action: raw.action, scopes: parseScopes(`${where}.scopes`, raw.scopes) };
  if (raw.fields !== undefined) {
    if (!isStringList(raw.fields)) throw new Error(`${where}.fields: must be a non-empty list of field names.`);
    grant.fields = raw.fields;
  }
  if (raw.mode !== undefined) {
    if (raw.mode !== "confirm" && raw.mode !== "direct") {
      throw new Error(`${where}.mode: must be "confirm" or "direct".`);
    }
    grant.mode = raw.mode;
  }
  return grant;
}

function parseScopes(where: string, raw: unknown): string[] | "*" {
  if (raw === "*") return "*";
  if (!isStringList(raw)) {
    throw new Error(`${where}: must be "*" or a non-empty list of quoted scope values.`);
  }
  return raw;
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string" && item !== "");
}

function isMap(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function rejectUnknownKeys(value: Record<string, unknown>, allowed: string[], where: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new Error(`${where}: unknown key "${key}". Allowed keys: ${allowed.join(", ")}.`);
    }
  }
}
