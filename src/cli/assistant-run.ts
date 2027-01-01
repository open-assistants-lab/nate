import { rmSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ProjectError, loadProject } from "../core/index.ts";
import { isAlive } from "../core/lock.ts";
import { generateEveApp } from "../eve/generate.ts";
import { ReceiptLog, type Receipt } from "../runtime/index.ts";
import { Conversation, startApp, type Reply, type RunningApp } from "../server/local.ts";
import type { Context } from "./command.ts";
import { isDeployed } from "./project.ts";

/** A confirmation request that is answered yes or no. More than this and the answer counts as failed. */
const MAX_CONFIRMATIONS = 3;

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** One process per assistant: two servers on one set of receipts could each send the same change. */
async function lockAssistant(root: string, assistant: string): Promise<() => Promise<void>> {
  const file = join(dataDirOf(root, assistant), "running.pid");
  await mkdir(dataDirOf(root, assistant), { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(file, String(process.pid), { flag: "wx" });
      const release = () => rmSync(file, { force: true });
      process.once("exit", release);
      return async () => { process.off("exit", release); release(); };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const pid = Number(await readFile(file, "utf8").catch(() => ""));
      if (pid > 0 && isAlive(pid)) {
        throw new ProjectError(`${assistant} is already running in this project (process ${pid}).`, { hint: "Wait for it to finish, or stop it, then try again." });
      }
      await rm(file, { force: true });
    }
  }
  throw new ProjectError(`${assistant} could not be locked.`, { file, hint: "Try again. If nothing else is running, delete the file." });
}

export function dataDirOf(root: string, assistant: string): string {
  return join(root, ".nate", "data", assistant);
}

/**
 * Builds the assistant into .nate/build, starts it on this machine, runs `work`, and always stops it,
 * including on errors and Ctrl-C.
 */
export async function withAssistant<T>(
  root: string,
  assistant: string,
  ctx: Context,
  work: (app: RunningApp) => Promise<T>,
  opts: { testRun?: boolean } = {},
): Promise<T> {
  const project = await loadProject(root);
  const dir = join(root, ".nate", "build", assistant);
  const unlock = await lockAssistant(root, assistant);
  try {
    return await run();
  } finally {
    await unlock();
  }

  async function run(): Promise<T> {
  ctx.progress(`Building ${assistant}...`);
  await generateEveApp(project, assistant, dir, { linkModules: true });
  await mkdir(dataDirOf(root, assistant), { recursive: true, mode: 0o700 });
  ctx.progress(`Starting ${assistant} on this machine...`);

  let app: RunningApp | undefined;
  const stopThenExit = () => {
    void (app?.stop() ?? Promise.resolve()).finally(() => process.exit(130));
  };
  for (const signal of SIGNALS) process.once(signal, stopThenExit);
  try {
    app = await startApp({ dir, root, assistant, dataDir: opts.testRun ? join(root, ".nate", "test", assistant) : dataDirOf(root, assistant), env: opts.testRun || await isDeployed(root) ? { NATE_TEST_RUN: "1" } : {} });
    return await work(app);
  } finally {
    for (const signal of SIGNALS) process.off(signal, stopThenExit);
    await app?.stop();
  }
  }
}

export interface Exchange {
  reply: Reply;
  /** Each confirmation request, as the person was shown it. */
  confirmations: { prompt: string; yes: boolean }[];
}

/** Sends one message. Each confirmation request is answered by `decide`, and the reply that follows is returned. */
export async function exchange(talk: Conversation, message: string, decide: (prompt: string) => Promise<boolean>): Promise<Exchange> {
  let reply = await talk.say(message);
  const confirmations: Exchange["confirmations"] = [];
  while (reply.status === "awaiting-confirmation") {
    if (confirmations.length >= MAX_CONFIRMATIONS) {
      return { reply: { status: "failed", text: reply.text, error: `the assistant asked for confirmation more than ${MAX_CONFIRMATIONS} times` }, confirmations };
    }
    const prompt = (reply.confirm ?? []).join("\n");
    const yes = await decide(prompt);
    confirmations.push({ prompt, yes });
    reply = await talk.answer(yes);
  }
  return { reply, confirmations };
}

export interface Activity {
  /** Actions that ran, without the ones that were refused. */
  used: string[];
  denied: { action: string; reason: string }[];
}

/** The receipts written for one conversation. The receipts hold no business values. */
export async function sessionReceipts(app: RunningApp, session: string | undefined): Promise<Receipt[]> {
  if (session === undefined) return [];
  const receipts = await new ReceiptLog(join(app.dataDir, "receipts.jsonl")).all();
  return receipts.filter((receipt) => receipt.session === session);
}

export function summarize(receipts: Receipt[]): Activity {
  const used = [...new Set(receipts.filter((receipt) => receipt.phase !== "denied" && receipt.phase !== "asked").map((receipt) => receipt.action))];
  const denied = receipts
    .filter((receipt) => receipt.phase === "denied")
    .map((receipt) => ({ action: receipt.action, reason: receipt.reason ?? "no reason was recorded" }));
  return { used, denied };
}

/** Lines that say what the assistant did, for people to read. */
export function describeActivity(activity: Activity): string[] {
  const used = activity.used.length === 0 ? "none" : activity.used.join(", ");
  const denied = activity.denied.map((item) => `  ${item.action}: ${item.reason}`);
  return [`Actions used: ${used}`, ...(denied.length === 0 ? ["Actions denied: none"] : ["Actions denied:", ...denied])];
}

/** The assistants that have a data folder, which is where their receipts are. */
export async function listAssistantData(root: string): Promise<string[]> {
  try {
    const entries = await readdir(join(root, ".nate", "data"), { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
