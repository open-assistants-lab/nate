import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { isMap, isSeq, parseDocument, type Document } from "yaml";
import { accessFingerprint, parsePeople } from "../runtime/people.ts";
import type { Effect, Grant, People, Person } from "../runtime/types.ts";
import { ProjectError } from "./errors.ts";
import { withFileLock } from "./lock.ts";
import { writeFileAtomic } from "./files.ts";
import { ID_PATTERN, parseYamlFile, SystemFileSchema, type SystemAction } from "./formats.ts";
import type { Project } from "./project.ts";

export interface AddPersonOptions {
  id: string;
  name: string;
  telegram?: string;
  ids?: Record<string, string>;
}

export interface AllowOptions {
  person: string;
  /** `system.action`, for example `stock.list_counts`. */
  action: string;
  scopes: string[] | "*";
  fields?: string[];
  /** Writes only. Absent means confirm. */
  mode?: "confirm" | "direct";
}

export interface RevokeOptions {
  person: string;
  /** When absent, every grant of the person is removed. */
  action?: string;
}

export interface GrantChange {
  before: Grant[];
  after: Grant[];
}

export interface AccessRow {
  person: string;
  action: string;
  /** `unknown` when the action is not defined in any system file. */
  effect: Effect | "unknown";
  scopes: string[] | "*";
  /** Null when the grant does not narrow the action's fields. */
  fields: string[] | null;
  /** Null for reads. */
  mode: "confirm" | "direct" | null;
  /** Assistants whose actions list include this action. */
  assistants: string[];
}

/** Adds a person with no grants. Refuses an id that is already listed. */
export async function addPerson(root: string, opts: AddPersonOptions): Promise<void> {
  await changePeople(root, (doc) => {
    if (doc.hasIn(["people", opts.id])) {
      throw new ProjectError(`${opts.id} is already in people.yaml, so nothing was added.`, {
        file: peopleFile(root),
        hint: `To change their access, use nate allow ${opts.id} <action>. To add someone else, choose another id.`,
      });
    }
    openCollection(doc, ["people"], "map");
    const person = { name: opts.name, ...(opts.telegram === undefined ? {} : { telegram: opts.telegram }), ...(opts.ids === undefined ? {} : { ids: opts.ids }) };
    doc.setIn(["people", opts.id], doc.createNode(person));
    return true;
  });
}

/**
 * Grants an action to a person. An identical grant already listed is a no-op.
 * The action must be defined in its system's file; a write may take a mode.
 */
export async function allow(root: string, opts: AllowOptions): Promise<GrantChange> {
  const definition = await actionDefinition(root, opts.action);
  if (opts.mode !== undefined && definition.effect !== "write") {
    throw new ProjectError(`mode applies only to writes, and ${opts.action} is a read.`, {
      file: join(root, "systems", `${opts.action.split(".")[0]}.yaml`),
      hint: "Remove --direct, or use an action with effect: write.",
    });
  }
  const grant: Grant = {
    action: opts.action,
    scopes: opts.scopes,
    ...(opts.fields === undefined ? {} : { fields: opts.fields }),
    ...(opts.mode === undefined ? {} : { mode: opts.mode }),
  };
  const { before, after } = await changePeople(root, (doc, people) => {
    const person = personOrThrow(root, people, opts.person);
    if (person.grants.some((existing) => sameGrant(existing, grant))) return false;
    const path = ["people", opts.person, "grants"];
    openCollection(doc, path, "list");
    const node = doc.createNode(grant);
    if (isMap(node)) node.flow = true;
    doc.addIn(path, node);
    return true;
  });
  return { before: before[opts.person]?.grants ?? [], after: after[opts.person]?.grants ?? [] };
}

/** Removes a person's grants for one action, or for every action. Reads only people.yaml, so unrelated project errors never block it. */
export async function revoke(root: string, opts: RevokeOptions): Promise<GrantChange> {
  const { before, after } = await changePeople(root, (doc, people) => {
    personOrThrow(root, people, opts.person);
    const list = doc.getIn(["people", opts.person, "grants"], true);
    if (!isSeq(list)) return false;
    let removed = false;
    for (let index = list.items.length - 1; index >= 0; index--) {
      const item = list.items[index];
      if (opts.action === undefined || (isMap(item) && item.get("action") === opts.action)) {
        list.delete(index);
        removed = true;
      }
    }
    return removed;
  });
  return { before: before[opts.person]?.grants ?? [], after: after[opts.person]?.grants ?? [] };
}

/** Reads and validates people.yaml. Errors name the file and the key, and say what to do. */
export async function loadPeopleFile(root: string): Promise<People> {
  return validPeople(await readPeople(peopleFile(root)), peopleFile(root), "Fix the key named above, then try again.");
}

/** One row per grant, with the action's effect and the assistants that list it. */
export function accessMatrix(project: Project, people: People): AccessRow[] {
  const rows: AccessRow[] = [];
  for (const person of Object.values(people)) {
    for (const grant of person.grants) {
      const definition = systemDefinition(project, grant.action);
      const effect = definition?.effect ?? "unknown";
      rows.push({
        person: person.id,
        action: grant.action,
        effect,
        scopes: grant.scopes,
        fields: grant.fields ?? null,
        mode: effect === "write" ? (grant.mode ?? "confirm") : null,
        assistants: Object.keys(project.assistants).filter((id) => project.assistants[id]?.file.actions.includes(grant.action)),
      });
    }
  }
  return rows;
}

/** The action as its system file defines it, or undefined when the system or action is not there. */
export function systemDefinition(project: Project, actionId: string): SystemAction | undefined {
  const [system, name] = actionId.split(".");
  if (system === undefined || name === undefined) return undefined;
  return project.systems[system]?.file.actions[name];
}

function peopleFile(root: string): string {
  return join(root, "people.yaml");
}

/** Applies `change` to people.yaml through the YAML document, so comments survive. Validates before writing. `change` returns whether it changed anything. */
async function changePeople(
  root: string,
  change: (doc: Document, before: People) => boolean,
): Promise<{ before: People; after: People }> {
  const file = peopleFile(root);
  return withFileLock(join(root, ".nate", "people.lock"), async () => {
  const text = await readPeople(file);
  const before = validPeople(text, file, "Fix the key named above, then try again.");
  const doc = parseDocument(text);
  // Nothing is written when the change is a no-op, so the file keeps its exact formatting.
  if (!change(doc, before)) return { before, after: before };
  const next = doc.toString();
  const after = validPeople(next, file, "Fix the key named above. Nothing was changed.");
  await writeFileAtomic(file, next);
  return { before, after };
  });
}

async function readPeople(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ProjectError(`${file} does not exist.`, {
        file,
        hint: "Create it with people: {}, then add people with nate person.",
      });
    }
    throw error;
  }
}

function validPeople(text: string, file: string, hint: string): People {
  try {
    return parsePeople(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new ProjectError(`${file}: ${reason}`, { file, hint });
  }
}

function personOrThrow(root: string, people: People, id: string): Person {
  const person = people[id];
  if (person === undefined) {
    throw new ProjectError(`There is no person named ${id} in people.yaml.`, {
      file: peopleFile(root),
      hint: `Add them first: nate person ${id} --name <name>.`,
    });
  }
  return person;
}

/** Creates the collection if missing, and makes an empty one block style, so the first entry reads naturally. */
function openCollection(doc: Document, path: string[], kind: "map" | "list"): void {
  if (!doc.hasIn(path)) doc.setIn(path, doc.createNode(kind === "map" ? {} : []));
  const node = doc.getIn(path, true);
  if ((isMap(node) || isSeq(node)) && node.items.length === 0) node.flow = false;
}

/** Two grants are the same when they would decide the same way. Reuses the fingerprint of people.ts. */
function sameGrant(a: Grant, b: Grant): boolean {
  const single = (grant: Grant) => accessFingerprint({ id: "", name: "", grants: [grant] });
  return single(a) === single(b);
}

/** The action's definition in its system file. Reads only that file, so a broken API description does not block a grant. */
async function actionDefinition(root: string, actionId: string): Promise<SystemAction> {
  const parts = actionId.split(".");
  const [system, name] = parts;
  if (parts.length !== 2 || system === undefined || name === undefined || !ID_PATTERN.test(system) || !ID_PATTERN.test(name)) {
    throw new ProjectError(`"${actionId}" is not an action id.`, {
      hint: "Write it as system.action, for example shop.list_counts.",
    });
  }
  const file = join(root, "systems", `${system}.yaml`);
  if (!(await exists(file))) {
    throw new ProjectError(`${actionId} is not an action: systems/${system}.yaml does not exist.`, {
      file,
      hint: `Connect the API first: nate connect ${system} --spec <file>.`,
    });
  }
  const actions = (await parseYamlFile(file, SystemFileSchema)).actions;
  const definition = actions[name];
  if (definition === undefined) {
    const names = Object.keys(actions);
    throw new ProjectError(`${actionId} is not an action: systems/${system}.yaml has no action named ${name}.`, {
      file,
      hint: names.length > 0 ? `Actions in it: ${names.join(", ")}.` : "It defines no actions yet. Connect the API again with --only or --write.",
    });
  }
  return definition;
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}
