import { readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import YAML from "yaml";
import { ProjectError } from "../core/errors.ts";
import { ADMIN_SCRIPT } from "../eve/generate.ts";
import type { Receipt } from "../runtime/index.ts";
import { runDocker } from "./docker.ts";
import { DEFAULT_PACKAGE_DIR } from "./package.ts";

/** Where the admin script is inside each container: the app's folder is /app. */
const ADMIN_IN_CONTAINER = `/app/${ADMIN_SCRIPT}`;

export interface DeployedReceipt extends Receipt {
  assistant: string;
}

interface Deployed {
  root: string;
  dir: string;
  assistants: string[];
}

/** Reads the assistants from the package's compose file. Nothing is deployed when there is no package. */
async function deployed(root: string): Promise<Deployed> {
  const dir = join(root, DEFAULT_PACKAGE_DIR);
  let text: string;
  try {
    text = await readFile(join(dir, "compose.yaml"), "utf8");
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
      throw new ProjectError(`Nothing is deployed yet: there is no package in ${dir}.`, {
        file: dir,
        hint: "Run nate deploy --up first, then try again.",
      });
    }
    throw error;
  }
  const services = (YAML.parse(text) as { services?: Record<string, unknown> } | null)?.services ?? {};
  return { root, dir, assistants: Object.keys(services).sort() };
}

/** The project's .env, relative to the package folder, as `docker compose --env-file` needs it. */
function envFile(d: Deployed): string {
  return relative(d.dir, join(d.root, ".env"));
}

/** The compose flags every call shares. */
function composeArgs(d: Deployed): string[] {
  return ["compose", "--env-file", envFile(d)];
}

/** Refuses unless every assistant in the package is running, so no call is made to a stopped one. */
async function requireRunning(d: Deployed): Promise<void> {
  const ps = await runDocker(d.dir, [...composeArgs(d), "ps", "--services", "--status", "running"]);
  if (ps.code !== 0) {
    throw new ProjectError(`docker compose ps failed: ${ps.stderr.trim()}`, {
      hint: "Check that Docker is running, then try again.",
    });
  }
  const running = new Set(ps.stdout.split("\n").map((line) => line.trim()).filter((line) => line !== ""));
  const stopped = d.assistants.filter((assistant) => !running.has(assistant));
  if (stopped.length > 0) {
    throw new ProjectError(`${stopped.join(", ")} ${stopped.length === 1 ? "is" : "are"} not running.`, {
      hint: "Start the deployed assistants with nate deploy --up, then try again.",
    });
  }
}

/** Runs the admin script in one assistant's container and returns the JSON it printed. */
async function admin(d: Deployed, assistant: string, args: string[]): Promise<unknown> {
  const run = await runDocker(d.dir, [...composeArgs(d), "exec", "-T", assistant, "node", ADMIN_IN_CONTAINER, ...args]);
  if (run.code !== 0) {
    throw new ProjectError((run.stderr.trim() || `The admin script exited with code ${run.code}.`), {
      hint: `Check the assistant's logs with docker compose --env-file ${envFile(d)} logs ${assistant} in ${d.dir}.`,
    });
  }
  try {
    return JSON.parse(run.stdout) as unknown;
  } catch {
    throw new ProjectError(`${assistant} printed a reply that is not JSON.`, {
      hint: "Rebuild and restart it with nate deploy --up, so the admin script matches this Nate.",
    });
  }
}

/** The receipts in every deployed assistant's own volume, each marked with its assistant. */
export async function deployedReceipts(root: string, open: boolean): Promise<DeployedReceipt[]> {
  const d = await deployed(root);
  await requireRunning(d);
  const listed: DeployedReceipt[] = [];
  for (const assistant of d.assistants) {
    const reply = await admin(d, assistant, ["receipts", ...(open ? ["--open"] : [])]) as { receipts: Receipt[] };
    for (const receipt of reply.receipts) listed.push({ ...receipt, assistant });
  }
  return listed;
}

/** Resolves an open unknown change in whichever deployed assistant holds it. Returns that assistant's name. */
export async function resolveDeployed(root: string, id: string, outcome: "happened" | "did_not_happen", by: string): Promise<string> {
  const d = await deployed(root);
  await requireRunning(d);
  for (const assistant of d.assistants) {
    const open = await admin(d, assistant, ["receipts", "--open"]) as { receipts: Receipt[] };
    if (open.receipts.some((receipt) => receipt.id === id)) {
      await admin(d, assistant, ["resolve", id, outcome, by]);
      return assistant;
    }
  }
  throw new ProjectError(`No open unknown change has receipt ${id}.`, {
    hint: "List the changes that need resolving with nate receipts --open --deployed.",
  });
}
