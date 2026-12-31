/** Shared shapes. This folder is copied into generated apps: import only node builtins, `yaml` and `ajv`. */

export type JsonSchema = Record<string, unknown>;

export type Effect = "read" | "write";

export interface ActionParam {
  /** Input name shown to the model. Unique within the action. */
  name: string;
  /** Where the value goes in the HTTP request. `body` means a top-level JSON body property. */
  in: "path" | "query" | "header" | "body";
  required: boolean;
  schema: JsonSchema;
  description?: string;
}

/** A system action, fully resolved. Everything the guard needs to decide and call. */
export interface CompiledAction {
  /** `<system>.<action>`, for example `stock.list_counts`. */
  id: string;
  /** Tool name given to the model: `<system>_<action>`. */
  toolName: string;
  /** `code`: written by the engineer in the assistant's tools folder, not a business system's operation. */
  kind?: "code";
  /** Only the assistant's own code may use it. The model is never offered it. */
  hidden?: true;
  system: string;
  description: string;
  effect: Effect;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Path template such as `/sites/{siteId}/counts`. */
  path: string;
  baseUrl: string;
  auth: SystemAuth;
  /** The engineer has confirmed that only a private network lies between here and the system, so http is allowed. */
  privateNetwork?: boolean;
  /** For a system with its own access rules: the header that names who is asking, and which of their ids it takes. */
  person?: SystemPerson;
  params: ActionParam[];
  /** Input that carries the scope (a site, account or region). Absent: the action cannot be limited by scope. */
  scopeParam?: string;
  response: {
    /** Dot path to the array of rows. `""` means the body itself is the array. Absent: the body is one record. */
    items?: string;
    /** Field on each row, or on the record, that holds its scope. */
    scopeField?: string;
    /** Only these top-level row/record fields reach the model. Absent: all fields. */
    fields?: string[];
    /** The engineer has confirmed the business system itself limits the reply to `scopeParam`. */
    systemChecksScope?: boolean;
    /** Top-level fields of a 400 or 422 reply that explain how to correct the request. Nothing else of an error is shown. */
    explain?: string[];
    /** Largest reply accepted, in bytes. Default 1 MB. */
    maxBytes?: number;
    /** Writes only. The reply field that must hold this value before a 2xx reply counts as a confirmed change. */
    success?: { field: string; equals: string | number | boolean };
    /** Lists only. The reply field whose value proves the reply holds every row. Absent: coverage is unknown. `countsRows`: the field counts every row there is. */
    complete?: { field: string; equals: string | number | boolean | null } | { field: string; countsRows: true };
  };
}

export interface SystemPerson {
  header: string;
  /** Key into `Person.ids`. */
  id: string;
}

export type SystemAuth =
  | { type: "none" }
  | { type: "bearer"; env: string }
  | { type: "header"; header: string; env: string };

export interface CompiledAssistant {
  business: string;
  timezone: string;
  assistant: string;
  name: string;
  /** Content hash of the definition this app was generated from. */
  revision: string;
  actions: CompiledAction[];
}

export interface Grant {
  action: string;
  /** Exact scope values, or `"*"` for every scope. */
  scopes: string[] | "*";
  /** Narrows the action's own field list. Never widens it. */
  fields?: string[];
  /** Writes only. Default `confirm`. */
  mode?: "confirm" | "direct";
}

export interface Person {
  id: string;
  name: string;
  /** Telegram numeric user id, as a string. */
  telegram?: string;
  /** This person's id in each business system that needs to know who is asking. */
  ids?: Record<string, string>;
  /** Set for someone known only through the host application's sign-in. */
  signedInFrom?: string;
  grants: Grant[];
}

/** Everyone a host application has signed in, without listing them. Only for systems that check each person themselves. */
export interface SignedIn {
  /** Which id the application's token carries: the same key as `SystemPerson.id`. */
  from: string;
  grants: Grant[];
}

/** Not a string key, so no person id can ever reach it. */
export const SIGNED_IN = Symbol.for("nate.signedIn");

export type People = Record<string, Person> & { [SIGNED_IN]?: SignedIn };

export type Decision =
  | { decision: "allow" | "confirm"; scopes: string[] | "*"; fields?: string[]; actAs?: string }
  | { decision: "deny"; reason: string };

export type ActionResult =
  | { status: "ok"; data: unknown }
  | { status: "denied"; reason: string }
  | { status: "failed"; reason: string; httpStatus?: number; explain?: Record<string, unknown> }
  /** A change was sent, but its effect is not known. Never retry it automatically. */
  | { status: "unknown"; reason: string; receipt: string };

export interface Receipt {
  /** Unique per record line's subject: one call has one id across its lines. */
  id: string;
  at: string;
  phase: "denied" | "attempted" | "settled" | "resolved";
  person: string;
  assistant: string;
  revision: string;
  action: string;
  effect: Effect;
  session: string;
  call: string;
  /** Scope values asked for. Never other input values or business records. */
  scopes: string[] | "*";
  /** Hash of person-independent action + input, to recognise the same change. */
  inputHash: string;
  confirmed?: boolean;
  outcome?: "ok" | "failed" | "unknown" | "happened" | "did_not_happen";
  httpStatus?: number;
  reason?: string;
}
