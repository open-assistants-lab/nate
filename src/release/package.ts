import { mkdir, readFile, readdir, rm, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { ProjectError } from "../core/errors.ts";
import { writeFileAtomic } from "../core/files.ts";
import { loadProject, type Project } from "../core/project.ts";
import { FIRST_PORT, newProjectId } from "../core/scaffold.ts";
import { modelApiKeyEnv } from "../core/formats.ts";
import { APP_DEPENDENCIES } from "../eve/app-dependencies.ts";
import { generateEveApp } from "../eve/generate.ts";
import { VERSION } from "../version.ts";
import { parsePeople, type CompiledAssistant } from "../runtime/index.ts";
import { composeText, type ComposeService, type EnvBinding } from "./compose.ts";
import { dockerfileText, envExampleText, readmeText } from "./package-files.ts";
import { currentRelease, releaseProjectDir, verifyRelease } from "./releases.ts";

export const DEFAULT_PACKAGE_DIR = join(".nate", "deploy");

export interface PackageService {
  assistant: string;
  port: number;
  publicUrlEnv: string;
}

export interface BuiltPackage {
  dir: string;
  /** The compose project name. Two folders must never share one: each one's id is its own. */
  project: string;
  services: PackageService[];
  /** Host variable names the server needs. Names only: values are never written. */
  requiredEnv: string[];
  /** Things to know that do not stop the build. */
  warnings: string[];
}

/**
 * Generates the deployable package from the current release: one Eve app per assistant, a compose
 * file, the access directory and the operator's README. `outDir` is replaced each time.
 */
export async function buildPackage(root: string, outDir?: string): Promise<BuiltPackage> {
  const release = await currentRelease(root);
  if (release === undefined) {
    throw new ProjectError("There is no release to package yet.", {
      hint: "Run nate release first, then nate deploy."
    });
  }
  await verifyRelease(root, release);

  const projectRoot = resolve(root);
  const dir = resolve(projectRoot, outDir ?? DEFAULT_PACKAGE_DIR);
  if (dir === projectRoot || projectRoot.startsWith(dir + sep)) {
    throw new ProjectError(`${dir} contains the business project, so it cannot be the package folder.`, {
      file: dir,
      hint: "Use the default .nate/deploy, or another folder that is not the project or one of its parents."
    });
  }

  // Checked before the old package is removed: a bad people.yaml must not leave a half-built package.
  const people = await readPeopleFile(projectRoot);
  // The release has no people.yaml: access is never part of a release.
  const project = await loadProject(releaseProjectDir(projectRoot, release.number), { requirePeople: false });
  const ids = Object.keys(project.assistants).sort();
  if (ids.length === 0) {
    throw new ProjectError("The current release has no assistants, so there is nothing to package.", {
      hint: "Add an assistant under assistants/, then run nate release."
    });
  }
  const composeProject = composeProjectName(project);

  const warnings: string[] = [];
  const last = await readBuild(dir);
  if (last !== undefined && last.nate !== VERSION) {
    warnings.push(`The last package here was made with ${last.nate === undefined ? "a Nate version that is unreadable or before 0.1.0" : `Nate ${last.nate}`}, and this one with ${VERSION}. Read CHANGELOG.md for what behaves differently, and run nate test.`);
  }
  // A running container has access/ mounted. Replacing the folder would cut it off from every later change.
  await mkdir(join(dir, "access"), { recursive: true });
  for (const name of await readdir(dir)) if (name !== "access") await rm(join(dir, name), { recursive: true, force: true });
  const telegramCount = ids.filter((id) => project.assistants[id]!.file.channels.telegram !== undefined).length;
  const services = planServices(project);
  const composeServices: ComposeService[] = [];

  for (const service of services) {
    const appDir = join(dir, "apps", service.assistant);
    const config = await generateEveApp(project, service.assistant, appDir, { admin: true });
    await writeFileAtomic(join(appDir, "Dockerfile"), dockerfileText());
    composeServices.push({
      ...service,
      env: assistantEnv(project, service.assistant, config, telegramCount > 1),
    });
  }

  const requiredEnv = [...new Set(composeServices.flatMap((service) => service.env.filter((binding) => binding.fallback === undefined).map((binding) => binding.from)))].sort();
  await writeFileAtomic(join(dir, "compose.yaml"), composeText({ project: composeProject, ...(project.nate.network === undefined ? {} : { network: project.nate.network }), services: composeServices }));
  await writeFileAtomic(join(dir, ".env.example"), envExampleText(requiredEnv));
  await writeFileAtomic(join(dir, "access", "people.yaml"), people);
  await writeFileAtomic(join(dir, "README.md"), readmeText({
    business: project.nate.business,
    project: composeProject,
    services,
    requiredEnv,
    envFile: join(relative(dir, projectRoot), ".env"),
  }));
  const build: BuildRecord = { nate: VERSION, eve: APP_DEPENDENCIES.eve, release: release.number, digest: release.digest, assistants: release.assistants };
  await writeFileAtomic(join(dir, "build.json"), `${JSON.stringify(build, null, 2)}\n`);
  return { dir, project: composeProject, services, requiredEnv, warnings };
}

/** What a package was made from. Says nothing about the operating system packages in the base image. */
export interface BuildRecord {
  nate?: string;
  eve: string;
  release: number;
  digest: string;
  assistants: Record<string, string>;
}

/** The record of the package in `dir`. A package from before records were kept has an empty version. */
export async function readBuild(dir: string): Promise<Partial<BuildRecord> | undefined> {
  const text = await readFile(join(dir, "build.json"), "utf8").catch(() => undefined);
  if (text !== undefined) {
    try {
      const record = JSON.parse(text) as unknown;
      if (typeof record === "object" && record !== null && !Array.isArray(record)) return record as Partial<BuildRecord>;
    } catch {
      // A damaged record only costs the comparison. The next deploy writes a new one.
    }
    return {};
  }
  return (await stat(join(dir, "compose.yaml")).catch(() => undefined)) === undefined ? undefined : {};
}

/** Each assistant's own port. One without a port gets the next free one. Status and the package both use this plan. */
export function planServices(project: Project): PackageService[] {
  const ids = Object.keys(project.assistants).sort();
  const taken = new Map<number, string>();
  for (const id of ids) {
    const port = project.assistants[id]!.file.port;
    if (port === undefined) continue;
    if (taken.has(port)) throw new ProjectError(`${taken.get(port)} and ${id} both use port ${port}.`, { hint: `Change port in assistants/${id}/assistant.yaml.` });
    taken.set(port, id);
  }
  return ids.map((assistant) => {
    let port = project.assistants[assistant]!.file.port;
    if (port === undefined) {
      port = FIRST_PORT;
      while (taken.has(port)) port++;
      taken.set(port, assistant);
    }
    return { assistant, port, publicUrlEnv: `${envPrefix(assistant)}_PUBLIC_URL` };
  });
}

/**
 * Copies the working people.yaml into the package, atomically. Refuses one that does not parse,
 * and then the copy already there stays as it was.
 */
export async function syncAccess(root: string, outDir: string = resolve(root, DEFAULT_PACKAGE_DIR)): Promise<string> {
  const text = await readPeopleFile(root);
  const target = join(outDir, "access", "people.yaml");
  await writeFileAtomic(target, text);
  return target;
}

/** The text of the working people.yaml, once it is known to parse. */
async function readPeopleFile(root: string): Promise<string> {
  const source = join(root, "people.yaml");
  let text: string;
  try {
    text = await readFile(source, "utf8");
  } catch (error) {
    if (!(typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT")) throw error;
    throw new ProjectError(`${source} does not exist.`, {
      file: source,
      hint: "Create it with people: {}, then add the people who may use each assistant."
    });
  }
  try {
    parsePeople(text);
  } catch (error) {
    throw new ProjectError(`${source} is not valid: ${error instanceof Error ? error.message : String(error)}`, {
      file: source,
      hint: "Fix it, then run nate sync-access again. The packaged copy was not changed."
    });
  }
  return text;
}

/** Every variable an assistant's app reads, and the host variable that supplies each one. */
function assistantEnv(project: Project, assistant: string, config: CompiledAssistant, several: boolean): EnvBinding[] {
  const bindings = new Map<string, EnvBinding>();
  const add = (name: string, from: string = name) => bindings.set(name, { name, from });

  add("NATE_WEB_SECRET");
  if (project.nate.model.provider !== "mock") add(modelApiKeyEnv(project.nate.model));
  for (const env of [...new Set(config.actions.flatMap((action) => (action.auth.type === "none" ? [] : [action.auth.env])))].sort()) {
    add(env);
  }
  // Local runs use the address as written. The container gets its own, which .env can replace.
  const addresses: [string, string][] = [...new Set(config.actions.filter((action) => action.kind !== "code").map((action) => action.system))].sort()
    .map((id) => [`NATE_${id.toUpperCase()}`, project.systems[id]!.file.baseUrl]);
  if (project.nate.model.baseUrl !== undefined) addresses.push(["MODEL", project.nate.model.baseUrl]);
  for (const [prefix, url] of addresses) {
    bindings.set(`${prefix}_BASE_URL`, { name: `${prefix}_BASE_URL`, from: `${prefix}_DEPLOYED_BASE_URL`, fallback: fromContainer(url) });
  }
  if (project.assistants[assistant]!.file.channels.telegram !== undefined) {
    // Several bots each need their own token, so their variables carry the assistant's name.
    const prefix = several ? `${envPrefix(assistant)}_` : "";
    add("TELEGRAM_BOT_TOKEN", `${prefix}TELEGRAM_BOT_TOKEN`);
    add("TELEGRAM_WEBHOOK_SECRET_TOKEN", `${prefix}TELEGRAM_WEBHOOK_SECRET_TOKEN`);
  }
  return [...bindings.values()];
}

/** Inside a container, 127.0.0.1 is the container. The server itself is host.docker.internal. */
function fromContainer(address: string): string {
  const url = new URL(address);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return address;
  url.hostname = "host.docker.internal";
  return url.href.replace(/\/$/, address.endsWith("/") ? "/" : "");
}

/** The name prefix for an assistant's own variables: stock_checker becomes STOCK_CHECKER. */
function envPrefix(assistant: string): string {
  return assistant.toUpperCase();
}

/**
 * `nate-<id>`. The id is in nate.yaml, so a copy of the folder shares it, and deploy --up refuses a
 * second folder with the same compose project. A project without an id cannot be packaged.
 */
function composeProjectName(project: Project): string {
  const id = project.nate.id;
  if (id === undefined) {
    throw new ProjectError("nate.yaml has no id, so this project cannot be named apart from other folders.", {
      hint: `Add this line to nate.yaml, then run nate release and nate deploy again:\nid: ${newProjectId(project.nate.business)}`,
    });
  }
  return `nate-${id}`;
}
