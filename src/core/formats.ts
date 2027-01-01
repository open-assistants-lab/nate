import { readFile } from "node:fs/promises";
import { isAbsolute, normalize } from "node:path";
import YAML from "yaml";
import { z } from "zod";
import { VERSION } from "../version.ts";
import { ProjectError } from "./errors.ts";

/** Ids name systems, assistants and actions. They become tool and folder names. */
export const ID_PATTERN = /^[a-z][a-z0-9_]*$/;
const ID_MESSAGE = "use lowercase letters, digits and underscores, starting with a letter";
const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ACTION_REF_PATTERN = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

const IdSchema = z.string().regex(ID_PATTERN, ID_MESSAGE);
const NonEmpty = z.string().min(1);
const EnvNameSchema = z.string().regex(ENV_NAME_PATTERN, "use an environment variable name such as STOCK_API_TOKEN");
const ActionRefSchema = z.string().regex(ACTION_REF_PATTERN, "use system.action, for example stock.list_counts");

const HttpUrlSchema = z.string().refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password && !url.search && !url.hash;
}, "must be an absolute http or https address without a login, query or fragment; put secrets in .env");

const SpecPathSchema = z.string().min(1).refine((value) => {
  const normalized = normalize(value);
  return !isAbsolute(normalized) && normalized !== ".." && !normalized.startsWith("../");
}, "must be a path inside systems/, such as stock.openapi.json");

function isIanaZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-AU", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const TimezoneSchema = NonEmpty.refine(isIanaZone, "must be an IANA time zone such as Australia/Sydney");

const ModelSchema = z.strictObject({
  provider: z.enum(["anthropic", "openai-compatible", "mock"]),
  name: NonEmpty,
  apiKeyEnv: EnvNameSchema.optional(),
  baseUrl: HttpUrlSchema.optional()
}).superRefine((model, ctx) => {
  if (model.provider === "openai-compatible" && model.baseUrl === undefined) {
    ctx.addIssue({
      code: "custom",
      message: "baseUrl is required when provider is openai-compatible",
      path: ["baseUrl"],
      params: { hint: "Add baseUrl: the address of the OpenAI-compatible API, for example https://llm.example.com/v1." }
    });
  }
  if (model.provider !== "openai-compatible" && model.baseUrl !== undefined) {
    ctx.addIssue({
      code: "custom",
      message: "baseUrl is only used when provider is openai-compatible",
      path: ["baseUrl"],
      params: { hint: "Remove baseUrl, or set provider to openai-compatible." }
    });
  }
});

/** Names the deployed compose project, so two folders with one id would share containers. */
const ProjectIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{2,40}$/, "id must be 3 to 41 lower-case letters, digits or hyphens, such as harbour-bakery-a1b2c3");

export const NateFileSchema = z.strictObject({
  nate: z.literal(1, `this version of Nate (${VERSION}) reads project format 1`),
  id: ProjectIdSchema.optional(),
  business: NonEmpty,
  timezone: TimezoneSchema,
  model: ModelSchema,
  /** An existing Docker network on the server, when the business system runs in containers there. */
  network: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/, "use the name shown by docker network ls").optional()
});

const SystemAuthSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("none") }),
  z.strictObject({ type: z.literal("bearer"), env: EnvNameSchema }),
  z.strictObject({ type: z.literal("header"), header: NonEmpty, env: EnvNameSchema })
]);

/** A name without dots (a Docker service), a private or loopback IP address, or a local domain. */
const PRIVATE_HOST = /^([a-z0-9_-]+|.+\.(internal|local|lan)|127(\.\d+){3}|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2})$/i;

const ResponseSchema = z.strictObject({
  /** Dot path to the array of rows. `""` means the body itself is the array. */
  items: z.string().optional(),
  scopeField: NonEmpty.optional(),
  systemChecksScope: z.boolean().optional(),
  fields: z.array(NonEmpty).optional(),
  explain: z.array(NonEmpty).optional(),
  maxBytes: z.int().min(1024).max(16 * 1024 * 1024).optional(),
  success: z.strictObject({ field: NonEmpty, equals: z.union([z.string(), z.number(), z.boolean()]) }).optional(),
  complete: z.union([
    z.strictObject({ field: NonEmpty, equals: z.union([z.string(), z.number(), z.boolean(), z.null()]) }),
    z.strictObject({ field: NonEmpty, countsRows: z.literal(true) })
  ]).optional()
});

const InputMapSchema = z.record(NonEmpty, NonEmpty);
const LABEL = /^[^\p{C}\p{Zl}\p{Zp}:→]{1,60}$/u;

/** Shows the person what a change does to the record, using lookups the system already has. */
const PreviewSchema = z.strictObject({
  /** A read in the same system that returns the record. */
  lookup: IdSchema,
  with: InputMapSchema.optional(),
  /** When the lookup returns a list: row field, and the change's input it must equal. */
  find: InputMapSchema.refine((find) => Object.keys(find).length > 0, "must name at least one row field").optional(),
  title: z.array(NonEmpty).optional(),
  changes: z.record(NonEmpty, z.strictObject({
    now: NonEmpty,
    after: NonEmpty.optional(),
    becomes: z.union([z.string(), z.number(), z.boolean()]).optional(),
    names: z.strictObject({ lookup: IdSchema, with: InputMapSchema.optional(), id: NonEmpty, name: NonEmpty }).optional()
  }).refine((change) => change.after === undefined || change.becomes === undefined, "use after for an input, or becomes for a fixed result, not both"))
    .refine((changes) => Object.keys(changes).length > 0, "must name at least one value")
    .refine((changes) => Object.keys(changes).every((label) => LABEL.test(label)), "each needs a short label of up to 60 characters, without a colon or an arrow")
});

export const SystemActionSchema = z.strictObject({
  operation: NonEmpty,
  effect: z.enum(["read", "write"]).optional(),
  allowReadViaPost: z.boolean().optional(),
  description: NonEmpty.optional(),
  inputs: z.array(NonEmpty).optional(),
  /** The name the model and the business's own screens see. Default: `<system>_<action>`. */
  tool: IdSchema.optional(),
  scopeParam: NonEmpty.optional(),
  preview: PreviewSchema.optional(),
  response: ResponseSchema.optional()
});

export const SystemFileSchema = z.strictObject({
  description: NonEmpty.optional(),
  spec: SpecPathSchema,
  baseUrl: HttpUrlSchema,
  auth: SystemAuthSchema,
  /** Allows http. Only for a system reached over a private network, such as a Docker network on one server. */
  privateNetwork: z.boolean().optional(),
  /** The system keeps its own access rules and must be told who is asking. */
  person: z.strictObject({ header: z.string().regex(/^[A-Za-z0-9-]+$/, "use a header name such as X-User-Id"), id: IdSchema }).optional(),
  actions: z.record(IdSchema, SystemActionSchema).default({})
}).superRefine((system, ctx) => {
  const { protocol, hostname } = new URL(system.baseUrl);
  if (system.privateNetwork === true && protocol === "http:" && !PRIVATE_HOST.test(hostname)) {
    ctx.addIssue({ code: "custom", path: ["privateNetwork"], message: `${hostname} looks like a public address, where http would expose the login`, params: { hint: "Use https, or a Docker service name, a private IP address, or a .internal or .local name." } });
  }
  const header = system.person?.header.toLowerCase();
  if (header === undefined) return;
  const login = system.auth.type === "header" ? system.auth.header.toLowerCase() : "authorization";
  if (header === login || ["accept", "content-type", "idempotency-key", "host"].includes(header)) {
    ctx.addIssue({ code: "custom", path: ["person", "header"], message: "must differ from the login header and the standard headers", params: { hint: "Use the header in which the system expects the person's id." } });
  }
});

/** The Fetch standard's blocked ports above 1023. Nothing could reach an assistant on one of these. */
const BLOCKED_PORTS = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

export const AssistantFileSchema = z.strictObject({
  name: NonEmpty,
  purpose: NonEmpty,
  actions: z.array(ActionRefSchema),
  /** The engineer's own tools: files in this assistant's tools folder, without the extension. */
  tools: z.array(IdSchema).optional(),
  /** Actions those tools may use and the model may not. */
  toolActions: z.array(ActionRefSchema).optional(),
  /** Fixed, because the business's website or proxy points at it. */
  port: z.int().min(1024).max(65535).refine((port) => !BLOCKED_PORTS.has(port), "is a port that browsers and Node refuse to call; choose another, such as 4180").optional(),
  channels: z.strictObject({
    web: z.literal(true, "web is always on; it needs a signed token. Remove this line").optional(),
    telegram: z.strictObject({
      botUsername: z.string().regex(/^[A-Za-z0-9_]{5,32}$/, "use the bot's username without the @")
    }).optional()
  }).default({})
});

const ExpectSchema = z.strictObject({
  used: z.array(ActionRefSchema).optional(),
  notUsed: z.array(ActionRefSchema).optional(),
  denied: z.boolean().optional(),
  asksToConfirm: z.boolean().optional(),
  says: z.array(NonEmpty).optional(),
  neverSays: z.array(NonEmpty).optional()
}).superRefine((expect, ctx) => {
  if (Object.values(expect).every((value) => value === undefined)) {
    ctx.addIssue({
      code: "custom",
      message: "expect has no checks",
      path: [],
      params: { hint: "Add at least one of: used, notUsed, denied, asksToConfirm, says, neverSays." }
    });
  }
});

export const TestCaseSchema = z.strictObject({
  name: NonEmpty,
  as: IdSchema,
  ask: z.union([NonEmpty, z.array(NonEmpty).min(1)]),
  expect: ExpectSchema
});

export const TestsFileSchema = z.strictObject({
  tests: z.array(TestCaseSchema)
});

export type NateFile = z.infer<typeof NateFileSchema>;
export type SystemFile = z.infer<typeof SystemFileSchema>;
export type SystemAction = z.infer<typeof SystemActionSchema>;
export type PreviewDefinition = z.infer<typeof PreviewSchema>;
export type AssistantFile = z.infer<typeof AssistantFileSchema>;
export type TestCase = z.infer<typeof TestCaseSchema>;
export type TestsFile = z.infer<typeof TestsFileSchema>;
export type ModelConfig = NateFile["model"];

/** The variable that holds the model's key: named in nate.yaml, or the provider's default. */
export function modelApiKeyEnv(model: ModelConfig): string {
  if (model.apiKeyEnv !== undefined) return model.apiKeyEnv;
  return model.provider === "anthropic" ? "ANTHROPIC_API_KEY" : "MODEL_API_KEY";
}

/** Reads a YAML file and validates it. Errors name the file, the key and what to do. */
export async function parseYamlFile<T>(file: string, schema: z.ZodType<T>): Promise<T> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (isNotFound(error)) {
      throw new ProjectError(`${file} does not exist.`, {
        file,
        hint: "Create the file, or run the command from inside the project folder."
      });
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new ProjectError(`${file} cannot be read: ${reason}`, { file });
  }
  return parseYamlText(text, file, schema);
}

export function parseYamlText<T>(text: string, file: string, schema: z.ZodType<T>): T {
  const doc = YAML.parseDocument(text);
  const syntax = doc.errors[0];
  if (syntax !== undefined) {
    const line = syntax.linePos?.[0]?.line;
    const where = line === undefined ? "" : ` at line ${line}`;
    const reason = syntax.message.split("\n")[0];
    throw new ProjectError(`${file} is not valid YAML${where}: ${reason}`, {
      file,
      hint: "Fix the YAML syntax at that line. Quote values that contain colons or start with special characters."
    });
  }
  const result = schema.safeParse(doc.toJS());
  if (result.success) return result.data;

  const problems = result.error.issues.map(describeIssue);
  const lines = problems.map((problem) => `  - ${problem.key || "(top level)"}: ${problem.problem}`);
  const hints = [...new Set(problems.map((problem) => problem.hint).filter((hint) => hint !== undefined))];
  throw new ProjectError(`${file} is not valid:\n${lines.join("\n")}`, {
    file,
    hint: hints.length > 0 ? hints.join(" ") : undefined
  });
}

interface IssueDescription {
  key: string;
  problem: string;
  hint?: string;
}

function describeIssue(issue: z.core.$ZodIssue): IssueDescription {
  const path = issue.path.map(String);
  if (issue.code === "unrecognized_keys") {
    return {
      key: [...path, ...issue.keys].join("."),
      problem: "unknown key",
      hint: "Remove it, or correct its spelling. Keys are case-sensitive."
    };
  }
  const key = path.join(".");
  if (issue.code === "custom") {
    const hint = typeof issue.params?.hint === "string" ? issue.params.hint : undefined;
    return { key, problem: issue.message, hint };
  }
  if (issue.code === "invalid_type" && issue.message.includes("received undefined")) {
    return { key, problem: "is required", hint: "Add this key to the file." };
  }
  if (issue.code === "invalid_value") {
    if (key === "nate") return { key, problem: issue.message, hint: "Do not change the number to make it load. Install the version of Nate this project was made with, or a newer one." };
    return { key, problem: issue.message, hint: `Use one of: ${issue.values.map(String).join(", ")}.` };
  }
  return { key, problem: issue.message };
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
