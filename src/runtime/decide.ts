import { Ajv, type ErrorObject, type ValidateFunction } from "ajv";
import type { CompiledAction, Decision, Grant, JsonSchema, Person } from "./types.ts";

/** No coercion: "3" is not a number, and an unknown key is an error. */
const ajv = new Ajv({ strict: false, coerceTypes: false, allErrors: false, ownProperties: true });
const validators = new WeakMap<CompiledAction, ValidateFunction>();

/** Decides whether a person may run an action with this input. Pure: no I/O. */
export function decide(person: Person | undefined, action: CompiledAction | undefined, input: unknown): Decision {
  if (person === undefined) return deny("Unknown person: not listed in people.yaml, so no action is allowed.");
  if (action === undefined) return deny("Unknown action. Use one of the actions this assistant lists.");

  const grants = person.grants.filter((grant) => grant.action === action.id);
  if (grants.length === 0) return deny(`${person.id} has no grant for ${action.id}.`);

  // Their access here is the same for everyone, so the system itself must be the one that tells them apart.
  if (person.signedInFrom !== undefined && action.kind !== "code" && action.person?.id !== person.signedInFrom) {
    return deny(`${action.system} does not check who is asking, so ${action.id} is only for people listed in people.yaml.`);
  }

  if (!isPlainObject(input)) return deny(`Input for ${action.id} must be an object of named values.`);
  const validate = validatorFor(action);
  if (!validate(input)) return deny(describeInputErrors(action, validate.errors ?? []));
  const shapeProblem = unsendableProblem(action, input);
  if (shapeProblem !== undefined) return deny(shapeProblem);
  const pathProblem = pathValueProblem(action, input);
  if (pathProblem !== undefined) return deny(pathProblem);

  const scope = readScopeValues(action, input);
  if (scope.error !== undefined) return deny(scope.error);

  const covering = coveringGrants(person, action, grants, scope.values);
  if ("reason" in covering) return deny(covering.reason);

  const fields = effectiveFields(action, covering.grants);
  if (fields === "empty") return deny(`None of the fields you may see for ${action.id} are returned by this action.`);

  let actAs: string | undefined;
  if (action.person !== undefined) {
    actAs = person.ids !== undefined && Object.hasOwn(person.ids, action.person.id) ? person.ids[action.person.id] : undefined;
    if (actAs === undefined) return deny(`${person.id} has no ${action.person.id} id in people.yaml, so ${action.system} cannot tell who is asking.`);
  }

  const result = { ...(actAs === undefined ? {} : { actAs }), scopes: covering.scopes, ...(fields === undefined ? {} : { fields }) };
  const direct = covering.grants.some((grant) => grant.mode === "direct");
  return action.effect === "read" || direct ? { decision: "allow", ...result } : { decision: "confirm", ...result };
}

/** The scope values a request asks for. Empty when the action has no scope parameter or none was given. */
export function requestedScopes(action: CompiledAction, input: unknown): string[] {
  if (!isPlainObject(input)) return [];
  return readScopeValues(action, input).values ?? [];
}

type Covering =
  | { grants: Grant[]; scopes: string[] | "*" }
  | { reason: string };

function coveringGrants(person: Person, action: CompiledAction, grants: Grant[], requested: string[] | undefined): Covering {
  const listed = uniqueScopes(grants);
  if (action.scopeParam !== undefined) {
    if (requested === undefined) {
      const all = grants.filter((grant) => grant.scopes === "*");
      if (all.length === 0) {
        return { reason: `Give ${action.scopeParam} for ${action.id}. You may use: ${listed.join(", ")}.` };
      }
      return { grants: all, scopes: "*" };
    }
    if (requested.length === 0) return { reason: `${action.scopeParam} for ${action.id} must name at least one value.` };
    const single = grants.filter((grant) => covers(grant, requested));
    if (single.length === 0) {
      return { reason: `${action.id} needs every requested ${action.scopeParam} covered by one grant. You may use: ${listed.join(", ")}.` };
    }
    return { grants: single, scopes: requested };
  }

  if (action.response.scopeField === undefined) {
    const all = grants.filter((grant) => grant.scopes === "*");
    if (all.length === 0) {
      return { reason: `${action.id} has no scope setting, so a scope list cannot be enforced for ${person.id}. Grant scopes: "*", or give the action a scope setting.` };
    }
    return { grants: all, scopes: "*" };
  }

  // Rows are filtered by scope after the call, so a read needs one grant's scopes to filter with.
  if (action.effect === "write") {
    return { reason: `${action.id} is a change with no scope setting, so it cannot be limited to scopes and is denied.` };
  }
  const all = grants.filter((grant) => grant.scopes === "*");
  if (all.length > 0) return { grants: all, scopes: "*" };
  if (grants.length === 1 && grants[0] !== undefined && Array.isArray(grants[0].scopes)) {
    return { grants, scopes: grants[0].scopes };
  }
  return { reason: `${person.id} has several scope grants for ${action.id}, and they cannot be combined. Ask for one scope at a time.` };
}

function covers(grant: Grant, requested: string[]): boolean {
  return grant.scopes === "*" || requested.every((value) => (grant.scopes as string[]).includes(value));
}

/** Fields of the covering grants, unioned. Undefined when a grant does not narrow fields. */
function effectiveFields(action: CompiledAction, covering: Grant[]): string[] | undefined | "empty" {
  let grantFields: string[] | undefined;
  if (covering.every((grant) => grant.fields !== undefined)) {
    grantFields = [...new Set(covering.flatMap((grant) => grant.fields ?? []))];
  }
  const actionFields = action.response.fields;
  if (actionFields === undefined) return grantFields;
  if (grantFields === undefined) return actionFields;
  const allowed = actionFields.filter((field) => grantFields.includes(field));
  return allowed.length === 0 ? "empty" : allowed;
}

function uniqueScopes(grants: Grant[]): string[] {
  const values = grants.flatMap((grant) => (grant.scopes === "*" ? [] : grant.scopes));
  return [...new Set(values)].sort();
}

function readScopeValues(action: CompiledAction, input: Record<string, unknown>): { values?: string[]; error?: string } {
  if (action.scopeParam === undefined || input[action.scopeParam] === undefined) return {};
  const raw = input[action.scopeParam];
  const list = Array.isArray(raw) ? raw : [raw];
  const values: string[] = [];
  for (const item of list) {
    if (typeof item !== "string" && typeof item !== "number") {
      return { error: `${action.scopeParam} for ${action.id} must be text or a number, or a list of them.` };
    }
    values.push(String(item));
  }
  return { values };
}

/** An address or header holds text. A record there would arrive as something the person never confirmed. */
function unsendableProblem(action: CompiledAction, input: Record<string, unknown>): string | undefined {
  for (const { name, in: where } of action.params) {
    const value = Object.hasOwn(input, name) ? input[name] : undefined;
    if (where === "body" || value === undefined || value === null) continue;
    if ((Array.isArray(value) ? value : [value]).some((item) => typeof item === "object")) {
      return `${name} for ${action.id} must be text, a number, true or false, or a list of those.`;
    }
  }
  return undefined;
}

function pathValueProblem(action: CompiledAction, input: Record<string, unknown>): string | undefined {
  for (const param of action.params) {
    if (param.in !== "path" || input[param.name] === undefined) continue;
    const value = String(input[param.name]);
    if (value === "" || value === "." || value === "..") {
      return `${param.name} for ${action.id} cannot be empty, "." or "..".`;
    }
  }
  return undefined;
}

function validatorFor(action: CompiledAction): ValidateFunction {
  let validate = validators.get(action);
  if (validate === undefined) {
    validate = ajv.compile(inputSchema(action));
    validators.set(action, validate);
  }
  return validate;
}

function inputSchema(action: CompiledAction): JsonSchema {
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const param of action.params) {
    properties[param.name] = param.schema;
    if (param.required) required.push(param.name);
  }
  return { type: "object", properties, required, additionalProperties: false };
}

function describeInputErrors(action: CompiledAction, errors: ErrorObject[]): string {
  const first = errors[0];
  const allowed = action.params.map((param) => param.name).join(", ") || "none";
  let problem = "is not valid";
  if (first?.keyword === "additionalProperties") problem = `has unknown input "${String(first.params.additionalProperty)}"`;
  else if (first?.keyword === "required") problem = `is missing required input "${String(first.params.missingProperty)}"`;
  else if (first !== undefined) problem = `${first.instancePath || "input"} ${first.message ?? "is not valid"}`;
  return `Input for ${action.id} ${problem}. Allowed inputs: ${allowed}.`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function deny(reason: string): Decision {
  return { decision: "deny", reason };
}
