import YAML from "yaml";
import type { ActionParam, CompiledAction, JsonSchema } from "../runtime/types.ts";
import { ProjectError } from "./errors.ts";

export type HttpMethod = CompiledAction["method"];

/** A parsed description. `root` is kept so local `$ref`s can be resolved. */
export interface OpenApiDoc {
  version: "3.0" | "3.1";
  /** Server URLs in the order the description lists them. */
  servers: string[];
  root: Record<string, unknown>;
}

export interface Operation {
  /** The operationId, or `METHOD /path` when there is none. */
  key: string;
  method: HttpMethod;
  path: string;
  summary: string;
  params: ActionParam[];
  /** The success response's JSON schema, with every local `$ref` inlined. */
  responseSchema?: JsonSchema;
  warnings: string[];
  /** Why this operation cannot be called by Nate. Absent when it can. */
  unsupported?: string;
}

const LISTED_METHODS = ["get", "put", "post", "patch", "delete"] as const;
const IGNORED_HEADERS = new Set(["authorization", "accept", "content-type", "idempotency-key"]);

export function parseOpenApi(text: string): OpenApiDoc {
  const root = parseDescriptionText(text);
  if ("swagger" in root) {
    throw new ProjectError("This is a Swagger 2 description. Nate reads OpenAPI 3.0 or 3.1.", {
      hint: "Convert it to OpenAPI 3.0 or 3.1 first, then connect the converted file."
    });
  }
  const openapi = root.openapi === undefined ? undefined : String(root.openapi);
  const match = openapi === undefined ? null : /^3\.([01])(\.|$)/.exec(openapi);
  if (match === null) {
    throw new ProjectError(`The OpenAPI version ${openapi ?? "(missing)"} is not supported. Nate reads OpenAPI 3.0 or 3.1.`, {
      hint: "Use an OpenAPI 3.0 or 3.1 description of the API."
    });
  }
  const servers = Array.isArray(root.servers)
    ? root.servers.flatMap((server) => (isObject(server) && typeof server.url === "string" ? [server.url] : []))
    : [];
  return { version: match[1] === "0" ? "3.0" : "3.1", servers, root };
}

function parseDescriptionText(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    if (isObject(parsed)) return parsed;
  } catch {
    // Not JSON. Try YAML below.
  }
  const doc = YAML.parseDocument(text);
  if (doc.errors.length > 0) {
    const reason = doc.errors[0]?.message.split("\n")[0] ?? "unknown error";
    throw new ProjectError(`The API description is not valid JSON or YAML: ${reason}`, {
      hint: "Check the file is the OpenAPI description itself, not a page or an error message."
    });
  }
  const value = doc.toJS();
  if (!isObject(value)) {
    throw new ProjectError("The API description is not a mapping of keys to values.", {
      hint: "Check the file is an OpenAPI description, with openapi, paths and components at the top level."
    });
  }
  return value;
}

/** Lists every GET, PUT, POST, PATCH and DELETE operation. HEAD, OPTIONS and TRACE are not listed. */
export function listOperations(doc: OpenApiDoc): Operation[] {
  const paths = doc.root.paths;
  if (paths === undefined) return [];
  if (!isObject(paths)) {
    throw new ProjectError("The API description's paths is not a mapping.", {
      hint: "Check the paths section of the OpenAPI description."
    });
  }
  const operations: Operation[] = [];
  const keys = new Set<string>();
  for (const [path, rawItem] of Object.entries(paths)) {
    const item = deref(rawItem, doc);
    if (!isObject(item)) continue;
    for (const method of LISTED_METHODS) {
      const rawOperation = item[method];
      if (!isObject(rawOperation)) continue;
      const operationId = typeof rawOperation.operationId === "string" && rawOperation.operationId !== ""
        ? rawOperation.operationId
        : undefined;
      const key = operationId ?? `${method.toUpperCase()} ${path}`;
      if (keys.has(key)) {
        throw new ProjectError(`The API description has two operations named "${key}".`, {
          hint: "Give each operation a unique operationId."
        });
      }
      keys.add(key);
      operations.push(buildOperation(doc, key, method.toUpperCase() as HttpMethod, path, item, rawOperation));
    }
  }
  return operations;
}

interface Walk {
  doc: OpenApiDoc;
  warnings: string[];
  /** Schema refs being inlined right now. A ref that appears again is a cycle. */
  refStack: string[];
}

function buildOperation(
  doc: OpenApiDoc,
  key: string,
  method: HttpMethod,
  path: string,
  pathItem: Record<string, unknown>,
  operation: Record<string, unknown>
): Operation {
  const walk: Walk = { doc, warnings: [], refStack: [] };
  let unsupported: string | undefined;
  const markUnsupported = (reason: string): void => {
    unsupported ??= reason;
    walk.warnings.push(reason);
  };

  const params = collectParams(walk, pathItem, operation, markUnsupported);
  const body = bodyParams(walk, operation, markUnsupported);
  params.push(...body);
  const seenLocations = new Map<string, string>();
  for (const param of params) {
    const firstLocation = seenLocations.get(param.name);
    if (firstLocation !== undefined && firstLocation !== param.in) {
      markUnsupported(`input "${param.name}" is used in both ${firstLocation} and ${param.in}; Nate needs one name per input`);
    }
    seenLocations.set(param.name, param.in);
  }

  const responseSchema = successSchema(walk, operation.responses);
  const summary = typeof operation.summary === "string" ? operation.summary : "";
  return {
    key,
    method,
    path,
    summary,
    params,
    ...(responseSchema === undefined ? {} : { responseSchema }),
    warnings: [...new Set(walk.warnings)],
    ...(unsupported === undefined ? {} : { unsupported })
  };
}

/** Path-level parameters, overridden by operation-level parameters with the same name and location. */
function collectParams(
  walk: Walk,
  pathItem: Record<string, unknown>,
  operation: Record<string, unknown>,
  markUnsupported: (reason: string) => void
): ActionParam[] {
  const merged = new Map<string, Record<string, unknown>>();
  for (const list of [pathItem.parameters, operation.parameters]) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const param = deref(raw, walk.doc);
      if (!isObject(param) || typeof param.name !== "string" || typeof param.in !== "string") continue;
      merged.set(`${param.in} ${param.name}`, param);
    }
  }

  const params: ActionParam[] = [];
  for (const param of merged.values()) {
    const name = String(param.name);
    const location = String(param.in);
    if (location === "cookie") {
      if (param.required === true) {
        markUnsupported(`required cookie parameter "${name}" is not supported; Nate cannot send cookies`);
      } else {
        walk.warnings.push(`optional cookie parameter "${name}" is dropped; Nate cannot send cookies`);
      }
      continue;
    }
    if (location === "header" && IGNORED_HEADERS.has(name.toLowerCase())) {
      walk.warnings.push(`header parameter "${name}" is ignored; Nate sets that header itself`);
      continue;
    }
    if (location !== "path" && location !== "query" && location !== "header") {
      markUnsupported(`parameter "${name}" in ${location} is not supported`);
      continue;
    }
    params.push(withDescription({
      name,
      in: location,
      required: location === "path" ? true : param.required === true,
      schema: inlineSchema(param.schema ?? {}, walk)
    }, param.description));
  }
  return params;
}

function bodyParams(walk: Walk, operation: Record<string, unknown>, markUnsupported: (reason: string) => void): ActionParam[] {
  const requestBody = deref(operation.requestBody, walk.doc);
  if (!isObject(requestBody) || !isObject(requestBody.content)) return [];
  const content = requestBody.content;
  const jsonType = jsonMediaType(content);
  if (jsonType === undefined) {
    const types = Object.keys(content).join(", ") || "no content type";
    markUnsupported(`request body is ${types}, not JSON; Nate can only send JSON bodies`);
    return [];
  }
  const media = content[jsonType];
  const schema = inlineSchema(isObject(media) ? media.schema ?? {} : {}, walk);
  const shape = objectShape(schema);
  if (shape === undefined) {
    markUnsupported("request body is not a JSON object; Nate can only send objects with named properties");
    return [];
  }
  return Object.entries(shape.properties).map(([name, propertySchema]) =>
    withDescription({
      name,
      in: "body",
      required: shape.required.includes(name),
      schema: propertySchema
    }, propertySchema.description)
  );
}

function successSchema(walk: Walk, responses: unknown): JsonSchema | undefined {
  if (!isObject(responses)) return undefined;
  const codes = Object.keys(responses).filter((code) => /^2\d\d$/.test(code)).sort();
  for (const code of codes) {
    const response = deref(responses[code], walk.doc);
    if (!isObject(response) || !isObject(response.content)) continue;
    const jsonType = jsonMediaType(response.content);
    if (jsonType === undefined) continue;
    const media = response.content[jsonType];
    return inlineSchema(isObject(media) ? media.schema ?? {} : {}, walk);
  }
  return undefined;
}

function jsonMediaType(content: Record<string, unknown>): string | undefined {
  return Object.keys(content).find((type) => /^application\/json(\s*;|$)/i.test(type));
}

interface ObjectShape {
  properties: Record<string, JsonSchema>;
  required: string[];
}

/** The named properties of an object schema, with allOf members merged in. Undefined when it is not an object. */
function objectShape(schema: JsonSchema): ObjectShape | undefined {
  const types = typeList(schema.type);
  if (types !== undefined && !types.includes("object")) return undefined;
  const members = Array.isArray(schema.allOf) ? schema.allOf : [];
  const hasObjectShape = types !== undefined || schema.properties !== undefined || members.length > 0;
  if (!hasObjectShape) return undefined;

  const shape: ObjectShape = {
    properties: isObject(schema.properties) ? { ...(schema.properties as Record<string, JsonSchema>) } : {},
    required: stringList(schema.required)
  };
  for (const member of members) {
    if (!isObject(member)) return undefined;
    const part = objectShape(member);
    if (part === undefined) return undefined;
    Object.assign(shape.properties, part.properties);
    shape.required.push(...part.required);
  }
  return shape;
}

function typeList(type: unknown): string[] | undefined {
  if (typeof type === "string") return [type];
  if (Array.isArray(type)) return type.filter((item): item is string => typeof item === "string");
  return undefined;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function withDescription<T extends ActionParam>(param: T, description: unknown): T {
  return typeof description === "string" ? { ...param, description } : param;
}

/** Follows local `$ref`s until a node is not a reference. */
function deref(node: unknown, doc: OpenApiDoc): unknown {
  let current = node;
  const seen: string[] = [];
  while (isObject(current) && typeof current.$ref === "string") {
    const ref = current.$ref;
    if (seen.includes(ref)) {
      throw new ProjectError(`The API description has a $ref cycle through "${ref}" that is not a schema.`, {
        hint: "Remove the cycle from the parameters, request bodies or responses."
      });
    }
    seen.push(ref);
    current = resolveRef(ref, doc);
  }
  return current;
}

function resolveRef(ref: string, doc: OpenApiDoc): unknown {
  if (ref !== "#" && !ref.startsWith("#/")) {
    throw new ProjectError(`The API description uses an external $ref "${ref}". Nate reads one file.`, {
      hint: "Copy the referenced part into the description, or bundle the description into one file."
    });
  }
  let node: unknown = doc.root;
  if (ref === "#") return node;
  for (const segment of ref.slice(2).split("/").map(decodePointerSegment)) {
    if (Array.isArray(node)) {
      node = node[Number(segment)];
    } else if (isObject(node) && Object.hasOwn(node, segment)) {
      node = node[segment];
    } else {
      node = undefined;
    }
    if (node === undefined) {
      throw new ProjectError(`The API description has a $ref "${ref}" that points to nothing.`, {
        hint: "Check the path after # matches a key in the description."
      });
    }
  }
  return node;
}

function decodePointerSegment(segment: string): string {
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // Keep the raw segment; the lookup fails with a clear message if it is wrong.
  }
  return decoded.replaceAll("~1", "/").replaceAll("~0", "~");
}

/**
 * Copies a schema with every local `$ref` inlined. A cycle is cut with `{}` and a warning.
 * OpenAPI 3.0 `nullable` and boolean `exclusiveMinimum`/`exclusiveMaximum` become JSON Schema.
 */
function inlineSchema(node: unknown, walk: Walk): JsonSchema {
  if (node === true || node === undefined) return {};
  if (node === false) return { not: {} };
  if (!isObject(node)) return {};

  if (typeof node.$ref === "string") {
    const ref = node.$ref;
    const { $ref: _ref, ...siblings } = node;
    if (walk.refStack.includes(ref)) {
      walk.warnings.push(`recursive schema ${ref} is cut here; its fields are not listed`);
      return {};
    }
    walk.refStack.push(ref);
    const inlined = inlineSchema(resolveRef(ref, walk.doc), walk);
    walk.refStack.pop();
    return { ...inlined, ...convertKeywords(siblings, walk) };
  }
  return convertKeywords(node, walk);
}

function convertKeywords(node: Record<string, unknown>, walk: Walk): JsonSchema {
  const out: JsonSchema = {};
  for (const [key, value] of Object.entries(node)) {
    // Sample values can be real data, and the model would read them as facts.
    if (key === "example" || key === "examples") continue;
    if (key === "properties" && isObject(value)) {
      out[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, inlineSchema(child, walk)]));
    } else if ((key === "allOf" || key === "oneOf" || key === "anyOf" || key === "prefixItems") && Array.isArray(value)) {
      out[key] = value.map((child) => inlineSchema(child, walk));
    } else if (key === "items" && Array.isArray(value)) {
      out[key] = value.map((child) => inlineSchema(child, walk));
    } else if ((key === "items" || key === "not" || key === "additionalProperties") && isObject(value)) {
      out[key] = inlineSchema(value, walk);
    } else {
      out[key] = structuredClone(value);
    }
  }

  if (out.nullable === true) {
    if (typeof out.type === "string") out.type = [out.type, "null"];
    if (Array.isArray(out.enum) && !out.enum.includes(null)) out.enum = [...out.enum, null];
  }
  delete out.nullable;

  for (const [bound, flag] of [["minimum", "exclusiveMinimum"], ["maximum", "exclusiveMaximum"]] as const) {
    if (typeof out[flag] !== "boolean") continue;
    if (out[flag] === true && typeof out[bound] === "number") {
      out[flag] = out[bound];
      delete out[bound];
    } else {
      delete out[flag];
    }
  }
  return out;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
