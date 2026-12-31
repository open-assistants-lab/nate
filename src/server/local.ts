import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { Client } from "eve/client";
import { mintWebToken } from "../runtime/web-token.ts";

const START_TIMEOUT_MS = 60_000;

export interface RunningApp {
  url: string;
  assistant: string;
  secret: string;
  dataDir: string;
  logs(): string;
  stop(): Promise<void>;
}

/** Only what the app needs. The engineer's other shell variables stay out of it. */
const PASS_THROUGH = ["PATH", "HOME", "TMPDIR", "LANG", "TZ", "NODE_EXTRA_CA_CERTS", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY"];

export async function readProjectEnv(root: string): Promise<Record<string, string>> {
  try {
    return parseEnv(await readFile(join(root, ".env"), "utf8")) as Record<string, string>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

/** Eve starts processes of its own, so signals go to the whole group. */
function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

function eve(dir: string, args: string[], env: Record<string, string>): { child: ChildProcess; output: () => string } {
  let text = "";
  const child = spawn(process.execPath, [join(dir, "node_modules/eve/bin/eve.js"), ...args], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const add = (chunk: Buffer) => { text = (text + chunk.toString()).slice(-200_000); };
  child.stdout!.on("data", add);
  child.stderr!.on("data", add);
  // Whatever ends this process, including a signal while the app is still being built, ends the app too.
  const end = () => signalGroup(child, "SIGKILL");
  process.once("exit", end);
  child.once("exit", () => process.off("exit", end));
  return { child, output: () => text };
}

const exited = (child: ChildProcess) => new Promise<number>((resolve) => {
  if (child.exitCode !== null || child.signalCode !== null) return resolve(child.exitCode ?? 1);
  child.once("exit", (code) => resolve(code ?? 1));
  child.once("error", () => resolve(1));
});

/** Builds and starts one generated app on this machine, reachable only from this machine. */
export async function startApp(opts: {
  dir: string; root: string; assistant: string; dataDir: string; port?: number; env?: Record<string, string>;
}): Promise<RunningApp> {
  await mkdir(opts.dataDir, { recursive: true, mode: 0o700 });
  const inherited = Object.fromEntries(PASS_THROUGH.flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]!]])));
  const project = await readProjectEnv(opts.root);
  const secret = opts.env?.NATE_WEB_SECRET ?? project.NATE_WEB_SECRET ?? randomBytes(32).toString("hex");
  const port = opts.port ?? (await freePort());
  const env: Record<string, string> = {
    ...inherited, ...project, ...opts.env,
    NATE_WEB_SECRET: secret, NATE_PEOPLE_FILE: join(opts.root, "people.yaml"), NATE_DATA_DIR: opts.dataDir,
    // Eve reports CLI usage to its vendor unless told not to. A customer's assistant should not.
    EVE_TELEMETRY_DISABLED: "1",
    NODE_ENV: "production", PORT: String(port),
  };

  const build = eve(opts.dir, ["build"], env);
  if ((await exited(build.child)) !== 0) throw new Error(`The assistant could not be built.\n${build.output().slice(-4000)}`);

  const server = eve(opts.dir, ["start", "--host", "127.0.0.1", "--port", String(port)], env);
  const url = `http://127.0.0.1:${port}`;
  const stop = async () => {
    if (server.child.exitCode === null) signalGroup(server.child, "SIGTERM");
    const timer = setTimeout(() => signalGroup(server.child, "SIGKILL"), 5000);
    await exited(server.child);
    clearTimeout(timer);
    signalGroup(server.child, "SIGKILL");
  };
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (true) {
    if (server.child.exitCode !== null) throw new Error(`The assistant stopped while starting.\n${server.output().slice(-4000)}`);
    if (await fetch(`${url}/eve/v1/health`).then((r) => r.ok, () => false)) break;
    if (Date.now() > deadline) {
      await stop();
      throw new Error(`The assistant did not start within ${START_TIMEOUT_MS / 1000} seconds.\n${server.output().slice(-4000)}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { url, assistant: opts.assistant, secret, dataDir: opts.dataDir, logs: server.output, stop };
}

/** `maria` is listed in people.yaml. `hub:123` is whoever the host application calls 123. */
export function tokenSubject(person: string): { person: string; from?: string } {
  const colon = person.indexOf(":");
  return colon < 1 ? { person } : { from: person.slice(0, colon), person: person.slice(colon + 1) };
}

export interface Reply {
  status: "completed" | "awaiting-confirmation" | "failed";
  text: string;
  /** What the person is being asked to confirm. */
  confirm?: string[];
  error?: string;
}

/** One person's conversation with a running app, over the same HTTP route a website uses. */
export class Conversation {
  readonly #client: Client;
  #session: Awaited<ReturnType<Client["sessions"]["create"]>>["session"] | undefined;
  #waiting: { interactionId: string }[] = [];

  constructor(app: Pick<RunningApp, "url" | "assistant" | "secret">, person: string) {
    this.#client = new Client({
      baseUrl: app.url,
      headers: () => ({ authorization: `Bearer ${mintWebToken({ ...tokenSubject(person), assistant: app.assistant, secret: app.secret })}` }),
    });
  }

  get sessionId(): string | undefined { return this.#session?.id; }

  async say(message: string): Promise<Reply> {
    if (this.#session === undefined) {
      const created = await this.#client.sessions.create({ message });
      this.#session = created.session;
      return this.#read(await created.delivery.result());
    }
    return this.#read(await (await this.#session.send(message)).result());
  }

  async answer(confirm: boolean): Promise<Reply> {
    if (this.#session === undefined || this.#waiting.length === 0) throw new Error("Nothing is waiting for an answer.");
    const answers = this.#waiting.map(({ interactionId }) => ({ interactionId, optionId: confirm ? "approve" : "deny" }));
    return this.#read(await (await this.#session.respond(answers)).result());
  }

  #read(result: { status: string; reply?: string | null; interactions: readonly unknown[]; error?: { message?: string } }): Reply {
    const open = result.interactions as { interactionId: string; request: { prompt?: string } }[];
    this.#waiting = open;
    if (result.status === "awaiting-input") return { status: "awaiting-confirmation", text: result.reply ?? "", confirm: open.map((i) => i.request.prompt ?? "") };
    if (result.status === "completed") return { status: "completed", text: result.reply ?? "" };
    return { status: "failed", text: result.reply ?? "", error: result.error?.message ?? result.status };
  }
}
