import { randomBytes } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import YAML from "yaml";
import { ProjectError } from "./errors.ts";
import { writeFileAtomic } from "./files.ts";
import {
  AssistantFileSchema,
  type AssistantFile,
  ID_PATTERN,
  modelApiKeyEnv,
  type NateFile,
  NateFileSchema,
  parseYamlFile,
  parseYamlText,
  SystemFileSchema
} from "./formats.ts";

export interface CreateProjectOptions {
  business: string;
  timezone: string;
  model?: NateFile["model"];
}

export interface AddAssistantOptions {
  /** The assistant's folder name, for example stock_checker. */
  id: string;
  name: string;
  purpose: string;
  /** Actions as `system.action`, for example `stock.list_counts`. */
  actions: string[];
  /** Telegram bot username, without the @. */
  telegramBot?: string;
  /** Default: the next free one in this project, from 4100. */
  port?: number;
}

/** Creates a new project in an empty or new folder. Returns the files written, relative to it. */
export async function createProject(dir: string, opts: CreateProjectOptions): Promise<string[]> {
  const nate: NateFile = {
    nate: 1,
    id: newProjectId(opts.business),
    business: opts.business,
    timezone: opts.timezone,
    model: opts.model ?? { provider: "anthropic", name: "claude-haiku-5-5" }
  };
  const nateText = YAML.stringify(nate);
  parseYamlText(nateText, join(dir, "nate.yaml"), NateFileSchema);

  if (await isNonEmptyDirectory(dir)) {
    throw new ProjectError(`${dir} is not empty. A new project needs an empty or new folder.`, {
      file: dir,
      hint: "Choose a folder that does not exist yet, or empty this one first."
    });
  }

  const writes: [string, string][] = [
    ["nate.yaml", nateText],
    ["people.yaml", "people: {}\n"],
    [".gitignore", ".env\n.nate/\n"],
    [".env.example", `# Copy to .env and fill in. Never commit .env.\n${modelApiKeyEnv(nate.model)}=\n`],
    ["README.md", readme(nate.business)]
  ];
  for (const [name, text] of writes) {
    await writeFileAtomic(join(dir, name), text);
  }
  return writes.map(([name]) => name);
}

/** `<business>-<six random hex digits>`. Two folders of one business still get different ids. */
export function newProjectId(business: string): string {
  const slug = business.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 33).replace(/-+$/, "");
  return `${slug || "project"}-${randomBytes(3).toString("hex")}`;
}

/** Adds an assistant with its starter instructions and an empty test list. Returns the files written, relative to the project. */
export async function addAssistant(root: string, opts: AddAssistantOptions): Promise<string[]> {
  if (!ID_PATTERN.test(opts.id)) {
    throw new ProjectError(`"${opts.id}" is not a valid assistant name.`, {
      hint: "Use lowercase letters, digits and underscores, starting with a letter, for example stock_checker."
    });
  }
  if (!(await exists(join(root, "nate.yaml")))) {
    throw new ProjectError(`${root} is not a business project: there is no nate.yaml.`, {
      hint: "Create the project first, or run this from inside its folder."
    });
  }

  const dir = join(root, "assistants", opts.id);
  if (await exists(dir)) {
    throw new ProjectError(`${dir} already exists. addAssistant does not overwrite an assistant.`, {
      file: dir,
      hint: "Choose another id, or remove the folder first."
    });
  }

  const port = await choosePort(root, opts.port);
  const file: AssistantFile = {
    name: opts.name,
    purpose: opts.purpose,
    actions: opts.actions,
    port,
    channels: {
      web: true,
      ...(opts.telegramBot === undefined ? {} : { telegram: { botUsername: opts.telegramBot } })
    }
  };
  const assistantText = YAML.stringify(file);
  parseYamlText(assistantText, join(dir, "assistant.yaml"), AssistantFileSchema);
  for (const ref of opts.actions) {
    await checkActionExists(root, ref);
  }

  const writes: [string, string][] = [
    ["assistant.yaml", assistantText],
    ["instructions.md", starterInstructions(opts.name, opts.purpose)],
    ["tests.yaml", "tests: []\n"]
  ];
  for (const [name, text] of writes) {
    await writeFileAtomic(join(dir, name), text);
  }
  return writes.map(([name]) => join("assistants", opts.id, name));
}

export const FIRST_PORT = 4100;

/** The port asked for, or the next one after every port this project already uses. */
async function choosePort(root: string, wanted: number | undefined): Promise<number> {
  const used = new Map<number, string>();
  for (const entry of await readdir(join(root, "assistants"), { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const file = await parseYamlFile(join(root, "assistants", entry.name, "assistant.yaml"), AssistantFileSchema);
    if (file.port !== undefined) used.set(file.port, entry.name);
  }
  if (wanted === undefined) return Math.max(FIRST_PORT - 1, ...used.keys()) + 1;
  const owner = used.get(wanted);
  if (owner !== undefined) throw new ProjectError(`Port ${wanted} is already used by ${owner}.`, { hint: "Choose another --port, or leave it out." });
  return wanted;
}

async function checkActionExists(root: string, ref: string): Promise<void> {
  const dot = ref.indexOf(".");
  const systemId = ref.slice(0, dot);
  const actionName = ref.slice(dot + 1);
  const systemFile = join(root, "systems", `${systemId}.yaml`);
  if (!(await exists(systemFile))) {
    throw new ProjectError(`actions: "${ref}" uses system "${systemId}", but systems/${systemId}.yaml does not exist.`, {
      file: systemFile,
      hint: `Connect the API as systems/${systemId}.yaml first, or fix the name in actions.`
    });
  }
  const system = await parseYamlFile(systemFile, SystemFileSchema);
  if (system.actions[actionName] === undefined) {
    const names = Object.keys(system.actions);
    throw new ProjectError(`actions: "${ref}" is not an action in systems/${systemId}.yaml.`, {
      file: systemFile,
      hint: names.length > 0 ? `Actions in it: ${names.join(", ")}.` : "That system defines no actions yet."
    });
  }
}

function starterInstructions(name: string, purpose: string): string {
  return [
    `# ${name}`,
    "",
    "## Purpose",
    "",
    purpose,
    "",
    "## How to answer",
    "",
    "- Answer only from the results of the tools you call. Do not guess, and do not use what you remember.",
    "- If the information needed is missing or incomplete, say so. Missing is not zero: say nothing was recorded, not that there was none.",
    "- Say which site, day or item each answer is about.",
    "- Do not change anything unless the person asks for it.",
    "",
    "## When you cannot help",
    "",
    "- If a tool refuses a request, say so plainly. Do not look for another way round it.",
    "- Ask for the missing detail rather than guessing it.",
    ""
  ].join("\n");
}

function readme(business: string): string {
  return [
    `# ${business}`,
    "",
    "A Nate business project. It turns the APIs this business uses into assistants with limited access.",
    "",
    "- `nate.yaml`: the business name, time zone, model and id. The id names the deployed containers, so keep it to this folder.",
    "- `systems/`: each API an assistant may use, with its pinned API description.",
    "- `assistants/`: one folder per assistant: purpose, actions, instructions and example tests.",
    "- `people.yaml`: who may use which assistant, and with which scope.",
    "- `.env`: secret values, read by variable name only. Copy `.env.example` to `.env`. Never commit it.",
    "- `.nate/`: generated apps and receipts. Git ignores it.",
    "",
    "Nobody can use an assistant until `people.yaml` grants them access to its actions.",
    ""
  ].join("\n");
}

async function isNonEmptyDirectory(dir: string): Promise<boolean> {
  try {
    return (await readdir(dir)).length > 0;
  } catch (error) {
    if (isNotFound(error)) return false;
    const reason = error instanceof Error ? error.message : String(error);
    throw new ProjectError(`${dir} cannot be used as a project folder: ${reason}`, { file: dir });
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
