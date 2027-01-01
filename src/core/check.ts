import { stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { decide } from "../runtime/decide.ts";
import { loadPeople, personFor, signedInId } from "../runtime/people.ts";
import { SIGNED_IN, type CompiledAction, type Grant, type JsonSchema, type People, type Person } from "../runtime/types.ts";
import { systemDefinition } from "./access.ts";
import { ProjectError } from "./errors.ts";
import { modelApiKeyEnv } from "./formats.ts";
import { compileAssistant, loadProject, previewLookups, type Project } from "./project.ts";

export interface Finding {
  level: "error" | "warning";
  /** The file, and the key within it, that the finding is about. Relative to the project. */
  where: string;
  message: string;
  hint?: string;
}

export interface CheckResult {
  /** True when there are no errors. Warnings never make a project fail. */
  ok: boolean;
  findings: Finding[];
}

/** Checks a whole project without changing it. Problems become findings; nothing is thrown for a bad project. */
export async function checkProject(root: string, env: Record<string, string | undefined>): Promise<CheckResult> {
  const findings: Finding[] = [];
  const people = await readPeopleFile(root, findings);

  let project: Project | undefined;
  try {
    project = await loadProject(root);
  } catch (error) {
    findings.push(errorFinding(root, error, "nate.yaml"));
  }

  if (project !== undefined) {
    const compiled = compileAssistants(root, project, findings);
    checkSecrets(project, env, findings);
    checkActions(project, people, compiled, findings);
    if (people !== undefined) {
      checkPeople(project, people, compiled, findings);
      checkSignedIn(project, people, compiled, findings);
    }
  }
  return { ok: !findings.some((finding) => finding.level === "error"), findings };
}

async function readPeopleFile(root: string, findings: Finding[]): Promise<People | undefined> {
  const file = join(root, "people.yaml");
  if (!(await exists(file))) {
    findings.push({
      level: "error",
      where: "people.yaml",
      message: "people.yaml does not exist.",
      hint: "Create it with people: {}, then add people with nate person.",
    });
    return undefined;
  }
  try {
    return await loadPeople(file);
  } catch (error) {
    findings.push({ level: "error", where: "people.yaml", message: messageOf(error), hint: "Fix the key named above, then check again." });
    return undefined;
  }
}

/** Compiles every assistant. Returns the first compiled copy of each action, by id. */
function compileAssistants(root: string, project: Project, findings: Finding[]): Map<string, CompiledAction> {
  const compiled = new Map<string, CompiledAction>();
  for (const [id, assistant] of Object.entries(project.assistants)) {
    const where = `assistants/${id}/assistant.yaml`;
    if (assistant.file.actions.length === 0 && (assistant.file.tools ?? []).length === 0) {
      findings.push({
        level: "error",
        where,
        message: `assistant ${id} has no actions, so it cannot do anything.`,
        hint: "List at least one system.action under actions, or add one with nate add.",
      });
    }
    if (assistant.tests.length === 0) {
      findings.push({
        level: "warning",
        where: `assistants/${id}/tests.yaml`,
        message: `assistant ${id} has no tests.`,
        hint: `Add cases to tests.yaml, then run nate test ${id}.`,
      });
    }
    try {
      for (const action of compileAssistant(project, id).actions) {
        if (!compiled.has(action.id)) compiled.set(action.id, action);
      }
    } catch (error) {
      findings.push(errorFinding(root, error, where));
    }
  }
  return compiled;
}

function checkSecrets(project: Project, env: Record<string, string | undefined>, findings: Finding[]): void {
  for (const [id, system] of Object.entries(project.systems)) {
    const auth = system.file.auth;
    if (auth.type !== "none") warnIfUnset(auth.env, `systems/${id}.yaml`, `the calls to ${id}`, env, findings);
  }
  if (project.nate.model.provider !== "mock") {
    const name = modelApiKeyEnv(project.nate.model);
    warnIfUnset(name, "nate.yaml", "the model", env, findings);
  }
}

function warnIfUnset(name: string, where: string, needed: string, env: Record<string, string | undefined>, findings: Finding[]): void {
  if (env[name] !== undefined && env[name] !== "") return;
  findings.push({
    level: "warning",
    where,
    message: `${name} is not set, so ${needed} will fail.`,
    hint: `Add ${name} to .env, or set it in the environment. Its value is never shown.`,
  });
}

/** Actions defined in systems/ that nobody may use, and reads that would show more than they need to. */
function checkActions(project: Project, people: People | undefined, compiled: Map<string, CompiledAction>, findings: Finding[]): void {
  const offered = new Set(Object.values(project.assistants).flatMap((assistant) => assistant.file.actions));
  const granted = new Set<string>();
  for (const person of Object.values(people ?? {})) {
    for (const grant of person.grants) granted.add(grant.action);
  }
  for (const grant of people?.[SIGNED_IN]?.grants ?? []) granted.add(grant.action);
  for (const [systemId, system] of Object.entries(project.systems)) {
    if (system.file.privateNetwork === true) {
      findings.push({
        level: "warning",
        where: `systems/${systemId}.yaml`,
        message: `${systemId} is marked privateNetwork, so logins and data may travel without encryption.`,
        hint: "Keep it only if both run on one server or a network nobody else can reach.",
      });
    }
    for (const [name, definition] of Object.entries(system.file.actions)) {
      const id = `${systemId}.${name}`;
      const where = `systems/${systemId}.yaml: actions.${name}`;
      if (people !== undefined && !granted.has(id)) {
        findings.push({
          level: "warning",
          where,
          message: `nobody may use ${id}, because no grant in people.yaml names it.`,
          hint: `Grant it: nate allow <person> ${id} --scope <scope>. Or remove the action.`,
        });
      }
      // A lookup only Nate or the engineer's own tool uses is never shown to the model.
      if (definition.effect === "read" && definition.response?.fields === undefined && (offered.has(id) || !compiled.has(id))) {
        findings.push({
          level: "warning",
          where,
          message: `${id} is a read with no fields, so every field of each record reaches the model.`,
          hint: "Add response.fields with the fields the assistant needs.",
        });
      }
      if (definition.effect === "write" && definition.response?.success === undefined) {
        findings.push({
          level: "warning",
          where,
          message: `${id} is a change with no response.success, so Nate cannot tell a refused change from one that was made.`,
          hint: "Set response.success to the reply field that confirms the change, for example: response: { success: { field: saved, equals: true } }.",
        });
      }
      if (definition.effect === "read" && definition.response?.items !== undefined && definition.response?.complete === undefined) {
        findings.push({
          level: "warning",
          where,
          message: `${id} is a list with no response.complete, so Nate cannot tell whether the reply holds every row.`,
          hint: "Set response.complete to the reply field that proves it, for example: response: { complete: { field: hasMore, equals: false } }.",
        });
      }
      if (definition.effect === "read" && definition.scopeParam !== undefined && definition.response?.scopeField === undefined && definition.response?.systemChecksScope !== true) {
        findings.push({
          level: "warning",
          where,
          message: `${id} is a scoped read with no scopeField, so people limited to a scope get nothing from it.`,
          hint: `Set response.scopeField to the row field that holds ${definition.scopeParam}, so Nate can check each row. If the business system limits the reply itself, set response.systemChecksScope: true.`,
        });
      }
    }
  }
}

function checkPeople(project: Project, people: People, compiled: Map<string, CompiledAction>, findings: Finding[]): void {
  for (const [personId, person] of Object.entries(people)) {
    if (person.grants.length === 0) {
      findings.push({
        level: "warning",
        where: `people.yaml: people.${personId}`,
        message: `${personId} has no grants, so they cannot use any assistant.`,
        hint: `Grant access: nate allow ${personId} <action> --scope <scope>.`,
      });
    }
    person.grants.forEach((grant, index) => {
      checkGrant(project, person, grant, `people.yaml: people.${personId}.grants[${index}]`, compiled, findings);
    });
  }
}

/** The same checks for everyone the host application signs in, tried as one made-up person. */
function checkSignedIn(project: Project, people: People, compiled: Map<string, CompiledAction>, findings: Finding[]): void {
  const everyone = people[SIGNED_IN];
  if (everyone === undefined) return;
  const sample = personFor(people, signedInId(everyone.from, "sample-person"))!;
  findings.push({
    level: "warning",
    where: "people.yaml: signedIn",
    message: `anyone the host application signs in as ${everyone.from} may use ${everyone.grants.length} action(s) here.`,
    hint: "Keep this only if that application checks each person itself on every request.",
  });
  for (const person of Object.values(people)) {
    if (person.ids !== undefined && Object.hasOwn(person.ids, everyone.from)) continue;
    findings.push({
      level: "warning",
      where: `people.yaml: people.${person.id}`,
      message: `${person.id} has no ${everyone.from} id, so signing in through the app gives them everyone's access instead of their own.`,
      hint: `Add ids: { ${everyone.from}: "<their id>" }.`,
    });
  }
  everyone.grants.forEach((grant, index) => checkGrant(project, { ...sample, id: "signed-in" }, grant, `people.yaml: signedIn.grants[${index}]`, compiled, findings));
}

function checkGrant(
  project: Project,
  person: Person,
  grant: Grant,
  where: string,
  compiled: Map<string, CompiledAction>,
  findings: Finding[],
): void {
  const definition = systemDefinition(project, grant.action);
  if (definition === undefined) {
    findings.push({
      level: "error",
      where,
      message: `${person.id} is granted ${grant.action}, which is not an action in any system.`,
      hint: "Check the spelling as system.action, or remove the grant.",
    });
    return;
  }
  if (grant.mode === "direct") {
    findings.push({
      level: "warning",
      where,
      message: `${person.id} may change ${grant.action} without confirmation (mode: direct).`,
      hint: "Remove mode: direct to make each change ask for confirmation.",
    });
  }
  const action = compiled.get(grant.action);
  if (action === undefined) {
    findings.push({
      level: "warning",
      where,
      message: `${grant.action} is granted to ${person.id}, but no assistant lists it, so the grant cannot be used.`,
      hint: "Add the action to an assistant's actions, or remove the grant.",
    });
    return;
  }

  // Whoever confirms a change must be able to see what it changes, or they can never be asked.
  for (const lookup of grant.mode === "direct" ? [] : previewLookups(action)) {
    const reads = person.grants.filter((other) => other.action === lookup);
    if (reads.length > 0) {
      const missing = missingScopes(action, compiled.get(lookup), grant, reads);
      const everywhere = action.scopeParam === undefined || grant.scopes === "*";
      const limited = compiled.get(lookup)?.scopeParam !== undefined && !reads.some((read) => read.scopes === "*");
      if (everywhere && limited) {
        findings.push({
          level: "warning",
          where,
          message: `${person.id} may change ${grant.action} everywhere, but read ${lookup} only for ${reads.flatMap((read) => read.scopes).join(", ")}. So they can confirm it only there.`,
          hint: `Grant ${lookup} for '*' too, or limit the change to the same scopes.`,
        });
      } else if (missing.length > 0) {
        findings.push({
          level: "error",
          where,
          message: `${person.id} may change ${grant.action} for ${missing.join(", ")}, but not read ${lookup} there, which shows what would change. So they can never confirm it there.`,
          hint: `Grant ${lookup} for the same scopes.`,
        });
      }
      continue;
    }
    findings.push({
      level: "error",
      where,
      message: `${person.id} may change ${grant.action}, but not read ${lookup}, which shows what would change. So they can never confirm it.`,
      hint: `Grant ${lookup} for the same scopes. The assistant cannot use it unless its actions list it.`,
    });
  }

  // The same rule the guard applies at run time: ask decide() about this grant alone, with a sample input.
  const scope = Array.isArray(grant.scopes) ? grant.scopes[0] : undefined;
  const decision = decide({ ...person, grants: [grant] }, action, sampleInput(action, scope));
  if (decision.decision !== "deny") return;
  if (decision.reason.startsWith("Input for ")) {
    findings.push({
      level: "warning",
      where,
      message: `${grant.action} could not be checked with a sample input: ${decision.reason}`,
      hint: "Check the action's inputs in its system file.",
    });
    return;
  }
  findings.push({
    level: "error",
    where,
    message: decision.reason,
    hint: "Fix the grant in people.yaml, or the action's scopeParam or response.scopeField in its system file.",
  });
}

/** Scopes a person may change but not look at, when both are limited by the same input. */
function missingScopes(action: CompiledAction, lookup: CompiledAction | undefined, grant: Grant, reads: Grant[]): string[] {
  const { preview, scopeParam } = action;
  if (preview === undefined || scopeParam === undefined || lookup?.scopeParam === undefined) return [];
  const mappings = [...(preview.lookup === lookup.id ? [preview.with] : []), ...preview.changes.flatMap((change) => (change.names?.lookup === lookup.id ? [change.names.with] : []))];
  if (!mappings.some((mapping) => mapping[lookup.scopeParam!] === scopeParam) || reads.some((read) => read.scopes === "*")) return [];
  const readable = new Set(reads.flatMap((read) => read.scopes));
  return grant.scopes === "*" ? [] : grant.scopes.filter((scope) => !readable.has(scope));
}

/** Required inputs filled with plausible values, and the scope input set to `scope` when given. */
function sampleInput(action: CompiledAction, scope: string | undefined): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const param of action.params) {
    const isScope = param.name === action.scopeParam && scope !== undefined;
    if (param.required || isScope) input[param.name] = sampleValue(param.schema, isScope ? scope : undefined);
  }
  return input;
}

function sampleValue(schema: JsonSchema, scope: string | undefined): unknown {
  const types = typeList(schema.type);
  const value = scalarSample(schema, types, scope);
  const onlyList = types.length > 0 && types.every((type) => type === "array");
  return onlyList ? [value] : value;
}

function scalarSample(schema: JsonSchema, types: string[], scope: string | undefined): unknown {
  const numeric = types.includes("number") || types.includes("integer");
  const textual = types.length === 0 || types.includes("string");
  if (scope !== undefined) return numeric && !textual && /^-?\d+(\.\d+)?$/.test(scope) ? Number(scope) : scope;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  if (numeric && !textual) return 1;
  if (types.includes("boolean") && !textual && !numeric) return true;
  if (types.includes("object") && !textual) return {};
  return "sample";
}

function typeList(type: unknown): string[] {
  if (typeof type === "string") return [type];
  return Array.isArray(type) ? type.filter((item): item is string => typeof item === "string") : [];
}

function errorFinding(root: string, error: unknown, fallback: string): Finding {
  const file = error instanceof ProjectError ? error.file : undefined;
  const hint = error instanceof ProjectError ? error.hint : undefined;
  return {
    level: "error",
    where: file === undefined ? fallback : relative(root, file) || fallback,
    message: messageOf(error),
    ...(hint === undefined ? {} : { hint }),
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}
