import { createServer } from "node:http";
import { appendFile, chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { verifyWebToken } from "../../../src/runtime/web-token.ts";
import { harbourProject } from "../../support/project.ts";

export const RELEASE_PEOPLE = `people:
  maria:
    name: Maria
    telegram: "1001"
    grants:
      - { action: shop.list_counts, scopes: [north], fields: [siteId, item, count] }
  sam:
    name: Sam
    grants:
      - { action: shop.list_counts, scopes: [harbour] }
  alex:
    name: Alex
    grants:
      - { action: shop.set_price, scopes: [north], mode: direct }
`;

/** A synthetic Harbour Bakery project with people maria, sam and alex. Caller removes it. */
export async function releaseProject(): Promise<string> {
  const root = await harbourProject("https://shop.example.test/api");
  await writeFile(join(root, "people.yaml"), RELEASE_PEOPLE);
  return root;
}

/** A second system and a second assistant, both with Telegram, so per-assistant variables are needed. */
export async function addAirportAssistant(root: string): Promise<void> {
  const put = async (path: string, text: string) => {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), text);
  };
  await put("systems/airport.openapi.json", await readFile(new URL("../../../examples/harbour/shop.openapi.json", import.meta.url), "utf8"));
  await put("systems/airport.yaml", `spec: airport.openapi.json
baseUrl: https://airport.example.test/api
auth: { type: bearer, env: AIRPORT_TOKEN }
actions:
  list_counts:
    operation: listCounts
    effect: read
    scopeParam: siteId
    response: { items: items, scopeField: siteId, fields: [siteId, item, count] }
`);
  await put("assistants/airport_checker/assistant.yaml", `name: Airport checker
purpose: Tell airport staff what was counted.
actions: [airport.list_counts]
channels: { web: true, telegram: { botUsername: airport_stock_bot } }
`);
  await put("assistants/airport_checker/instructions.md", "Report counts by item.\n");
  await put("assistants/airport_checker/tests.yaml", "tests: []\n");
  await writeFile(join(root, ".env"), "SHOP_TOKEN=harbour-demo-token\nAIRPORT_TOKEN=airport-secret-7f3a9c\nUNUSED_SECRET=unused-secret-42b8e1\n");
}

/** Every file under `dir` as a sorted, slash-separated path relative to `dir`. Empty when the folder is missing. */
export async function filesUnder(dir: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (current: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else found.push(relative(dir, path).split(sep).join("/"));
    }
  };
  await walk(dir);
  return found.sort();
}

/** The text of every file under `dir`, keyed by relative path. */
export async function textUnder(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const file of await filesUnder(dir)) out[file] = await readFile(join(dir, file), "utf8");
  return out;
}

export async function removeProject(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true });
}

export const WEB_SECRET = "health-test-secret-of-at-least-32-characters";

/** Gives the release project's stock checker a fixed port and the web secret, as an engineer's files would. */
export async function servePort(root: string, port: number): Promise<void> {
  await appendFile(join(root, "assistants/stock_checker/assistant.yaml"), `port: ${port}\n`);
  await appendFile(join(root, ".env"), `NATE_WEB_SECRET=${WEB_SECRET}\n`);
}

/**
 * A stand-in `docker` on PATH. It logs each call's working folder and arguments to argv.log, then
 * prints the file the test wrote for that kind of call: ps.out (running services), ps-all.out
 * (containers of a compose project), receipts.out, resolve.out. Writing exec-fail makes exec fail
 * with exec.err; writing up-fail makes `up` fail with up.err.
 */
const FAKE_DOCKER = `#!/bin/sh
dir="$(dirname "$0")"
{ pwd; for a in "$@"; do printf '%s\\n' "$a"; done; echo '--END--'; } >> "$dir/argv.log"
case "$*" in
  "ps -a "*) cat "$dir/ps-all.out" ;;
  *" ps "*) cat "$dir/ps.out" ;;
  *" resolve "*) if [ -f "$dir/exec-fail" ]; then cat "$dir/exec.err" >&2; exit 1; fi; cat "$dir/resolve.out" ;;
  *" exec "*) if [ -f "$dir/exec-fail" ]; then cat "$dir/exec.err" >&2; exit 1; fi; cat "$dir/receipts.out" ;;
  *" up "*) if [ -f "$dir/up-fail" ]; then cat "$dir/up.err" >&2; exit 1; fi ;;
esac
`;

export interface FakeDocker {
  /** Writes a file the fake reads: ps.out, receipts.out, resolve.out, exec.err, up.err, or a marker. */
  file(name: string, text: string): Promise<void>;
  /** Each docker call so far: the folder it ran in and its arguments. */
  calls(): Promise<{ cwd: string; args: string[] }[]>;
  /** Puts PATH back and removes the folder. */
  restore(): Promise<void>;
}

/** Puts the fake first on PATH for the current process. Tests in one file run one at a time, so this is safe. */
export async function fakeDocker(initial: Record<string, string> = {}): Promise<FakeDocker> {
  const dir = await mkdtemp(join(tmpdir(), "nate-fake-docker-"));
  await writeFile(join(dir, "docker"), FAKE_DOCKER);
  await chmod(join(dir, "docker"), 0o755);
  const fake: FakeDocker = {
    file: (name, text) => writeFile(join(dir, name), text),
    async calls() {
      const text = await readFile(join(dir, "argv.log"), "utf8").catch(() => "");
      return text.split("--END--\n").map((block) => block.split("\n").filter((line) => line !== "")).filter((lines) => lines.length > 0)
        .map(([cwd = "", ...args]) => ({ cwd, args }));
    },
    async restore() {
      process.env.PATH = savedPath;
      await rm(dir, { recursive: true, force: true });
    },
  };
  const savedPath = process.env.PATH ?? "";
  process.env.PATH = `${dir}:${savedPath}`;
  await fake.file("ps.out", "");
  await fake.file("ps-all.out", "");
  await fake.file("receipts.out", JSON.stringify({ receipts: [] }));
  for (const [name, text] of Object.entries(initial)) await fake.file(name, text);
  return fake;
}

/**
 * A real local server that answers like a Nate assistant. Health is 200 unless `health` says otherwise. The session route answers
 * `streamStatus` to a token minted for stock_checker with WEB_SECRET, and 401 to any other token.
 * `refuseAll` makes it another program: every session request gets 401.
 */
export interface FakeAssistant {
  port: number;
  streamRequests: { authorization?: string }[];
  close(): Promise<void>;
}

export async function fakeAssistant(opts: { port?: number; health?: number; streamStatus?: number; refuseAll?: boolean } = {}): Promise<FakeAssistant> {
  const fake: FakeAssistant = { port: 0, streamRequests: [], close: async () => undefined };
  const server = createServer((req, res) => {
    const send = (status: number) => res.writeHead(status, { "content-type": "application/json" }).end("{}");
    if (req.url === "/eve/v1/health") return send(opts.health ?? 200);
    if (req.url === "/eve/v1/session/none/stream") {
      fake.streamRequests.push({ authorization: req.headers.authorization });
      const token = req.headers.authorization?.replace(/^Bearer /, "");
      const accepted = opts.refuseAll !== true && verifyWebToken(token, { assistant: "stock_checker", secret: WEB_SECRET }) !== undefined;
      return send(accepted ? (opts.streamStatus ?? 404) : 401);
    }
    send(500);
  });
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, "127.0.0.1", resolve));
  fake.port = (server.address() as { port: number }).port;
  fake.close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
  return fake;
}
