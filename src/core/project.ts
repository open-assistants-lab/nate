import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import type { ActionParam, CompiledAction, CompiledAssistant, CompiledPreview, JsonSchema } from "../runtime/types.ts";
import { ProjectError } from "./errors.ts";
import {
  AssistantFileSchema,
  type AssistantFile,
  ID_PATTERN,
  type NateFile,
  NateFileSchema,
  parseYamlFile,
  type PreviewDefinition,
  type SystemAction,
  SystemFileSchema,
  type SystemFile,
  type TestCase,
  TestsFileSchema
} from "./formats.ts";
import { listOperations, type OpenApiDoc, type Operation, parseOpenApi } from "./openapi.ts";

export interface LoadedSystem {
  file: SystemFile;
  spec: OpenApiDoc;
}

export interface LoadedAssistant {
  file: AssistantFile;
  instructions: string;
  tests: TestCase[];
  /** Name and text of every file in the tools folder, when the assistant has tools. */
  toolFiles?: Record<string, string>;
}

export interface Project {
  root: string;
  nate: NateFile;
  systems: Record<string, LoadedSystem>;
  assistants: Record<string, LoadedAssistant>;
}

/** Walks up from `from` to the nearest folder that contains nate.yaml. */
export async function findProjectRoot(from: string): Promise<string> {
  let dir = resolve(from);
  for (;;) {
    if (await isFile(join(dir, "nate.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) {
      throw new ProjectError(`No nate.yaml found in ${resolve(from)} or any folder above it.`, {
        hint: "Run this from inside a business project folder, or create a project first."
      });
    }
    dir = parent;
  }
}

/**
 * Loads and checks every file of a project. People are checked only for existence.
 * A release snapshot has no people.yaml by design, so it loads with `requirePeople: false`.
 */
export async function loadProject(root: string, options: { requirePeople?: boolean } = {}): Promise<Project> {
  const projectRoot = resolve(root);
  const nate = await parseYamlFile(join(projectRoot, "nate.yaml"), NateFileSchema);

  const peopleFile = join(projectRoot, "people.yaml");
  if (options.requirePeople !== false && !(await isFile(peopleFile))) {
    throw new ProjectError(`${peopleFile} does not exist.`, {
      file: peopleFile,
      hint: "Create it with `people: {}`, then add the people who may use each assistant."
    });
  }

  const systems: Record<string, LoadedSystem> = {};
  for (const name of await listFiles(join(projectRoot, "systems"))) {
    // A description saved as YAML is named <id>.openapi.yaml; it is read through its system file.
    if (!name.endsWith(".yaml") || name.endsWith(".openapi.yaml")) continue;
    const id = name.slice(0, -".yaml".length);
    const file = join(projectRoot, "systems", name);
    if (!ID_PATTERN.test(id)) {
      throw new ProjectError(`${file} has an invalid name. System names use lowercase letters, digits and underscores.`, {
        file,
        hint: "Rename the file using lowercase letters, digits and underscores, for example stock.yaml."
      });
    }
    const system = await parseYamlFile(file, SystemFileSchema);
    systems[id] = { file: system, spec: await loadSpec(join(projectRoot, "systems", system.spec), name) };
  }

  const assistants: Record<string, LoadedAssistant> = {};
  for (const name of await listDirectories(join(projectRoot, "assistants"))) {
    if (!ID_PATTERN.test(name)) {
      throw new ProjectError(`assistants/${name} has an invalid name. Assistant names use lowercase letters, digits and underscores.`, {
        file: join(projectRoot, "assistants", name),
        hint: "Rename the folder, for example to stock_checker."
      });
    }
    const dir = join(projectRoot, "assistants", name);
    const file = await parseYamlFile(join(dir, "assistant.yaml"), AssistantFileSchema);
    const instructions = await readRequiredText(join(dir, "instructions.md"));
    const tests = (await parseYamlFile(join(dir, "tests.yaml"), TestsFileSchema)).tests;
    const toolFiles = await readToolFiles(dir, file);
    assistants[name] = { file, instructions, tests, ...(toolFiles === undefined ? {} : { toolFiles }) };
  }

  return { root: projectRoot, nate, systems, assistants };
}

async function readToolFiles(dir: string, file: AssistantFile): Promise<Record<string, string> | undefined> {
  if (file.tools === undefined || file.tools.length === 0) return undefined;
  const folder = join(dir, "tools");
  const files: Record<string, string> = {};
  for (const entry of (await readdir(folder, { withFileTypes: true }).catch(() => [])).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.isFile() && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.ts$/.test(entry.name) && !entry.name.endsWith(".test.ts")) files[entry.name] = await readRequiredText(join(folder, entry.name));
  }
  for (const name of file.tools) {
    if (files[`${name}.ts`] === undefined) {
      throw new ProjectError(`The tool ${name} has no file.`, { file: join(folder, `${name}.ts`), hint: "Create it with: export default { description, inputs, run }. See docs/guides/own-tools.md." });
    }
  }
  return files;
}

/**
 * Resolves an assistant's actions through their system descriptions. Refuses anything the
 * guard could not decide about safely. The revision hashes everything that defines the assistant.
 */
export function compileAssistant(project: Project, id: string): CompiledAssistant {
  const assistant = project.assistants[id];
  if (assistant === undefined) {
    const known = Object.keys(project.assistants);
    throw new ProjectError(`There is no assistant named ${id}.`, {
      hint: known.length > 0 ? `Assistants in this project: ${known.join(", ")}.` : "This project has no assistants yet."
    });
  }
  const assistantFile = relative(project.root, join(project.root, "assistants", id, "assistant.yaml"));

  const actions: CompiledAction[] = [];
  const toolOwners = new Map<string, string>();
  const hidden = new Set(assistant.file.toolActions);
  for (const ref of assistant.file.actions) hidden.delete(ref);
  for (const ref of [...assistant.file.actions, ...hidden]) {
    const dot = ref.indexOf(".");
    const systemId = ref.slice(0, dot);
    const actionName = ref.slice(dot + 1);
    const system = project.systems[systemId];
    if (system === undefined) {
      throw new ProjectError(`${assistantFile}: actions: "${ref}" uses system "${systemId}", which is not in systems/.`, {
        file: join(project.root, assistantFile),
        hint: `Add systems/${systemId}.yaml, or fix the system name in actions.`
      });
    }
    const definition = system.file.actions[actionName];
    if (definition === undefined) {
      const names = Object.keys(system.file.actions);
      throw new ProjectError(`${assistantFile}: actions: "${ref}" is not an action in systems/${systemId}.yaml.`, {
        file: join(project.root, assistantFile),
        hint: names.length > 0 ? `Actions in systems/${systemId}.yaml: ${names.join(", ")}.` : `systems/${systemId}.yaml defines no actions yet.`
      });
    }

    const compiled = compileAction(project, systemId, system, actionName, definition);
    // A hidden action never becomes a tool, so the engineer's tool in front of it can have its name.
    const owner = hidden.has(ref) ? undefined : toolOwners.get(compiled.toolName);
    if (owner !== undefined) {
      throw new ProjectError(`${assistantFile}: "${ref}" and "${owner}" would both become the tool ${compiled.toolName}.`, {
        file: join(project.root, assistantFile),
        hint: "Rename one action, or one system, so the tool names differ."
      });
    }
    if (!hidden.has(ref)) toolOwners.set(compiled.toolName, ref);
    actions.push(hidden.has(ref) ? { ...compiled, hidden: true } : compiled);
  }
  // A preview's lookups come along by themselves. The model is not offered them unless the assistant lists them.
  for (const ref of new Set(actions.flatMap((action) => previewLookups(action)))) {
    if (actions.some((action) => action.id === ref)) continue;
    const [systemId = "", name = ""] = ref.split(".");
    const system = project.systems[systemId]!;
    actions.push({ ...compileAction(project, systemId, system, name, system.file.actions[name]!), hidden: true });
  }
  for (const name of assistant.file.tools ?? []) {
    if (toolOwners.has(name)) {
      throw new ProjectError(`${assistantFile}: the tool ${name} has the same name as ${toolOwners.get(name)}.`, { file: join(project.root, assistantFile), hint: "Rename one of them." });
    }
    toolOwners.set(name, `own.${name}`);
    // Its description and inputs come from the file itself when the app starts.
    actions.push({ id: `own.${name}`, toolName: name, kind: "code", system: "own", description: "", effect: "read", method: "GET", path: "", baseUrl: "", auth: { type: "none" }, params: [], response: {} });
  }

  checkWriteOwners(project, id, actions);

  const revision = createHash("sha256")
    .update(canonicalJson({
      business: project.nate.business,
      timezone: project.nate.timezone,
      model: project.nate.model,
      name: assistant.file.name,
      purpose: assistant.file.purpose,
      channels: assistant.file.channels,
      instructions: assistant.instructions,
      ...(assistant.toolFiles === undefined ? {} : { tools: assistant.toolFiles }),
      actions
    }))
    .digest("hex")
    .slice(0, 12);

  return {
    business: project.nate.business,
    timezone: project.nate.timezone,
    assistant: id,
    name: assistant.file.name,
    revision,
    actions
  };
}

/**
 * Each assistant keeps its own record of uncertain changes. If two could make the same change, one could
 * repeat what the other is unsure about. So a change belongs to one assistant, under one name.
 */
function checkWriteOwners(project: Project, id: string, actions: CompiledAction[]): void {
  const change = (action: CompiledAction) => `${action.method} ${action.baseUrl.replace(/\/+$/, "")}${action.path.replace(/\{[^}]+\}/g, "{}")}`;
  const mine = new Map<string, string>();
  for (const action of actions) {
    if (action.effect !== "write") continue;
    const twin = mine.get(change(action));
    if (twin !== undefined) throw ownerError(`${twin} and ${action.id} make the same change.`, project, id);
    mine.set(change(action), action.id);
  }
  for (const [other, assistant] of Object.entries(project.assistants)) {
    if (other === id) continue;
    for (const ref of [...assistant.file.actions, ...(assistant.file.toolActions ?? [])]) {
      const [systemId = "", name = ""] = ref.split(".");
      const system = project.systems[systemId];
      const definition = system?.file.actions[name];
      if (system === undefined || definition?.effect !== "write") continue;
      const own = mine.get(change(compileAction(project, systemId, system, name, definition)));
      if (own !== undefined) throw ownerError(`${own} can be made by ${id} and by ${other} (as ${ref}).`, project, id);
    }
  }
}

function ownerError(what: string, project: Project, id: string): ProjectError {
  return new ProjectError(`${what} A change must belong to one assistant, so an uncertain one is never repeated.`, {
    file: join(project.root, "assistants", id, "assistant.yaml"),
    hint: "Keep the action in one assistant and remove it from the other. Reads can be shared.",
  });
}

function compileAction(
  project: Project,
  systemId: string,
  system: LoadedSystem,
  actionName: string,
  definition: SystemAction
): CompiledAction {
  const systemFile = relative(project.root, join(project.root, "systems", `${systemId}.yaml`));
  const where = `${systemFile}: actions.${actionName}`;
  const fileAbs = join(project.root, systemFile);

  if (definition.effect === undefined) {
    throw new ProjectError(`${where}: effect is missing.`, {
      file: fileAbs,
      hint: "Add effect: read for a lookup, or effect: write for a change."
    });
  }

  const operation = findOperation(system.spec, definition.operation, relative(project.root, join(project.root, "systems", system.file.spec)));
  if (operation === undefined) {
    const keys = listOperations(system.spec).map((candidate) => candidate.key);
    throw new ProjectError(`${where}: operation "${definition.operation}" is not in the API description.`, {
      file: fileAbs,
      hint: `Use an operationId, or METHOD /path. Operations in the description: ${keys.join(", ") || "none"}.`
    });
  }
  if (operation.unsupported !== undefined) {
    throw new ProjectError(`${where}: operation ${operation.key} cannot be used: ${operation.unsupported}.`, {
      file: fileAbs,
      hint: "Remove this action, or change the API description, then connect it again."
    });
  }

  if (definition.effect === "read" && operation.method !== "GET") {
    if (operation.method !== "POST") {
      throw new ProjectError(`${where}: effect read on ${operation.method} ${operation.path} is refused; only GET can be read.`, {
        file: fileAbs,
        hint: "Use effect: write for this operation."
      });
    }
    if (definition.allowReadViaPost !== true) {
      throw new ProjectError(`${where}: effect read on POST ${operation.path} needs allowReadViaPost: true.`, {
        file: fileAbs,
        hint: "Set allowReadViaPost: true only if the POST searches and changes nothing. Otherwise use effect: write."
      });
    }
  }

  const params = selectInputs(operation, definition, where, fileAbs);
  const inputNames = params.map((param) => param.name);
  if (definition.scopeParam !== undefined && !inputNames.includes(definition.scopeParam)) {
    throw new ProjectError(`${where}: scopeParam "${definition.scopeParam}" is not one of the inputs.`, {
      file: fileAbs,
      hint: `Set scopeParam to one of: ${inputNames.join(", ") || "none"}, or remove it.`
    });
  }
  checkResponse(operation, definition, where, fileAbs);
  const preview = definition.preview === undefined ? undefined : compilePreview(project, systemId, system, definition, definition.preview, inputNames, where, fileAbs);

  return {
    id: `${systemId}.${actionName}`,
    toolName: definition.tool ?? `${systemId}_${actionName}`,
    system: systemId,
    description: definition.description ?? (operation.summary || `${operation.method} ${operation.path}`),
    effect: definition.effect,
    method: operation.method,
    path: operation.path,
    baseUrl: system.file.baseUrl,
    auth: system.file.auth,
    ...(system.file.privateNetwork === true ? { privateNetwork: true } : {}),
    ...(system.file.person === undefined ? {} : { person: system.file.person }),
    params,
    ...(definition.scopeParam === undefined ? {} : { scopeParam: definition.scopeParam }),
    ...(preview === undefined ? {} : { preview }),
    response: definition.response ?? {}
  };
}

/** Every read a change's preview makes. */
export function previewLookups(action: CompiledAction): string[] {
  const { preview } = action;
  return preview === undefined ? [] : [...new Set([preview.lookup, ...preview.changes.flatMap((change) => change.names?.lookup ?? [])])];
}

/** Checked here, so a mistake is found by `nate check` and not by the first person asked to confirm. */
function compilePreview(
  project: Project, systemId: string, system: LoadedSystem, definition: SystemAction, preview: PreviewDefinition, inputs: string[], where: string, file: string
): CompiledPreview {
  const stop = (message: string, hint: string): never => { throw new ProjectError(`${where}: preview ${message}`, { file, hint }); };
  if (definition.effect !== "write") stop("is only for a change.", "Remove it from this read.");
  const fromInput = (name: string) => inputs.includes(name) || stop(`uses "${name}", which is not one of this change's inputs.`, `Its inputs are: ${inputs.join(", ") || "none"}.`);

  const lookUp = (name: string, mapping: Record<string, string>, isList: boolean, fields: string[]): string => {
    const read = system.file.actions[name];
    if (read === undefined) return stop(`uses ${name}, which is not an action in systems/${systemId}.yaml.`, "Add the lookup as an action with effect: read.");
    if (read.effect !== "read") return stop(`uses ${name}, which is not a read.`, "A preview may only look. Use an action with effect: read.");
    const compiled = compileAction(project, systemId, system, name, read);
    for (const from of Object.values(mapping)) fromInput(from);
    const takes = compiled.params.map((param) => param.name);
    for (const to of Object.keys(mapping)) if (!takes.includes(to)) stop(`gives ${name} "${to}", which it does not take.`, `Its inputs are: ${takes.join(", ") || "none"}.`);
    for (const param of compiled.params) if (param.required && !(param.name in mapping)) stop(`does not give ${name} its required input "${param.name}".`, `Add with: { ${param.name}: <an input of this change> }.`);
    if (isList && compiled.response.items === undefined) stop(`needs a list from ${name}, which returns one record.`, "Set response.items on that lookup, or remove find.");
    if (!isList && compiled.response.items !== undefined) stop(`needs one record, but ${name} returns a list.`, "Add find: { <row field>: <an input of this change> }.");
    const operation = findOperation(system.spec, read.operation, file);
    const properties = operation?.responseSchema === undefined ? undefined : rowSchema(operation.responseSchema, compiled.response.items)?.properties;
    const known = compiled.response.fields ?? (isObject(properties) ? Object.keys(properties) : undefined);
    for (const field of fields) if (known !== undefined && !known.includes(field)) stop(`uses the field "${field}", which ${name} does not return.`, `It returns: ${known.join(", ") || "nothing"}.`);
    return compiled.id;
  };

  const changes = Object.entries(preview.changes).map(([label, { names, ...change }]) => {
    if (change.after !== undefined) fromInput(change.after);
    return { label, ...change, ...(names === undefined ? {} : { names: { ...names, with: names.with ?? {}, lookup: lookUp(names.lookup, names.with ?? {}, true, [names.id, names.name]) } }) };
  });
  for (const from of Object.values(preview.find ?? {})) fromInput(from);
  const title = preview.title ?? [];
  const mapping = preview.with ?? {};
  const fields = [...title, ...Object.keys(preview.find ?? {}), ...changes.map((change) => change.now)];
  return { lookup: lookUp(preview.lookup, mapping, preview.find !== undefined, fields), with: mapping, ...(preview.find === undefined ? {} : { find: preview.find }), title, changes };
}

function selectInputs(operation: Operation, definition: SystemAction, where: string, file: string): ActionParam[] {
  if (definition.inputs === undefined) return operation.params;
  const available = operation.params.map((param) => param.name);
  for (const name of definition.inputs) {
    if (!available.includes(name)) {
      throw new ProjectError(`${where}: inputs names "${name}", which operation ${operation.key} does not have.`, {
        file,
        hint: `Its inputs are: ${available.join(", ") || "none"}.`
      });
    }
  }
  for (const param of operation.params) {
    if (param.required && !definition.inputs.includes(param.name)) {
      throw new ProjectError(`${where}: inputs leaves out the required input "${param.name}".`, {
        file,
        hint: `Add ${param.name} to inputs, or remove the action.`
      });
    }
  }
  return operation.params.filter((param) => definition.inputs?.includes(param.name));
}

function checkResponse(operation: Operation, definition: SystemAction, where: string, file: string): void {
  const response = definition.response;
  if (response === undefined || operation.responseSchema === undefined) return;
  const row = rowSchema(operation.responseSchema, response.items);
  if (row === undefined) {
    throw new ProjectError(`${where}: response.items "${response.items}" is not an array in the response of ${operation.key}.`, {
      file,
      hint: "Set items to the path of the array of rows, or leave it out when the response is one record."
    });
  }
  const properties = row.properties;
  if (!isObject(properties)) return;
  const named = [...(response.fields ?? []), ...(response.scopeField === undefined ? [] : [response.scopeField])];
  for (const name of named) {
    if (!Object.hasOwn(properties, name)) {
      throw new ProjectError(`${where}: response names "${name}", which is not a field of each row in ${operation.key}.`, {
        file,
        hint: `The row fields are: ${Object.keys(properties).join(", ") || "none"}.`
      });
    }
  }
}

/** The schema of one row, or of the whole response when `items` is absent. Undefined when `items` does not name an array. */
function rowSchema(schema: JsonSchema, items: string | undefined): JsonSchema | undefined {
  if (items === undefined) return schema;
  let node: JsonSchema = schema;
  if (items !== "") {
    for (const segment of items.split(".")) {
      const properties = node.properties;
      const next = isObject(properties) ? properties[segment] : undefined;
      if (!isObject(next)) return undefined;
      node = next;
    }
  }
  if (Object.keys(node).length === 0) return {};
  const types = Array.isArray(node.type) ? node.type : [node.type];
  if (!types.includes("array")) return undefined;
  return isObject(node.items) ? node.items : {};
}

function findOperation(spec: OpenApiDoc, reference: string, specFile: string): Operation | undefined {
  const operations = withFile(() => listOperations(spec), specFile);
  return operations.find((operation) => operation.key === reference || `${operation.method} ${operation.path}` === reference);
}

async function loadSpec(file: string, systemFile: string): Promise<OpenApiDoc> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (isNotFound(error)) {
      throw new ProjectError(`${file} does not exist.`, {
        file,
        hint: `Check the spec: setting in systems/${systemFile}, or connect the API again to save a new copy.`
      });
    }
    throw error;
  }
  return withFile(() => parseOpenApi(text), file);
}

function withFile<T>(work: () => T, file: string): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof ProjectError && error.file === undefined) {
      throw new ProjectError(`${file}: ${error.message}`, { file, hint: error.hint });
    }
    throw error;
  }
}

async function readRequiredText(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (isNotFound(error)) {
      throw new ProjectError(`${file} does not exist.`, {
        file,
        hint: "Every assistant folder needs assistant.yaml, instructions.md and tests.yaml."
      });
    }
    throw error;
  }
}

async function listFiles(dir: string): Promise<string[]> {
  return listEntries(dir, (entry) => entry.isFile());
}

async function listDirectories(dir: string): Promise<string[]> {
  return listEntries(dir, (entry) => entry.isDirectory());
}

async function listEntries(dir: string, keep: (entry: { isFile(): boolean; isDirectory(): boolean }) => boolean): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter((entry) => !entry.name.startsWith(".") && keep(entry)).map((entry) => entry.name).sort();
  } catch (error) {
    if (isNotFound(error)) return [];
    throw error;
  }
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (isObject(value)) {
    return Object.fromEntries(
      Object.keys(value).sort().flatMap((key) => (value[key] === undefined ? [] : [[key, sortKeys(value[key])]]))
    );
  }
  return value;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
