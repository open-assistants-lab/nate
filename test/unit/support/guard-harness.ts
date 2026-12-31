import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGuard, type Guard } from "../../../src/runtime/guard.ts";
import { loadPeople } from "../../../src/runtime/people.ts";
import { ReceiptLog } from "../../../src/runtime/receipts.ts";
import type { CompiledAction, CompiledAssistant } from "../../../src/runtime/types.ts";
import { harbourAssistant } from "./fixtures.ts";
import { startFakeBusiness, type FakeBusiness, type Handler } from "./business-server.ts";

export const TOKEN = "test-token-value";

export const PEOPLE = `people:
  maria:
    name: Maria
    telegram: "1001"
    grants:
      - { action: stock.list_counts, scopes: [north], fields: [siteId, item, count] }
      - { action: stock.set_price, scopes: [north], mode: direct }
  alex:
    name: Alex
    grants:
      - { action: stock.list_counts, scopes: [north] }
  sam:
    name: Sam
    grants:
      - { action: stock.set_price, scopes: [north] }
`;

export interface Harness {
  dir: string;
  server: FakeBusiness;
  config: CompiledAssistant;
  peopleFile: string;
  receiptsFile: string;
  guard: Guard;
  /** Builds a second guard over the same files, as after a restart. */
  restart(env?: Record<string, string | undefined>): Guard;
}

type TestScope = { after(fn: () => unknown): void };

/** Real temp files, a real local business server, and a guard wired the way the app will wire it. */
export async function harness(
  t: TestScope,
  options: {
    handler?: Handler;
    people?: string;
    env?: Record<string, string | undefined>;
    timeoutMs?: number;
    receipts?: (file: string) => ReceiptLog;
    /** Changes the fixture assistant before the guard is built, for example one action's reply settings. */
    adjust?: (config: CompiledAssistant) => CompiledAssistant;
  } = {},
): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), "nate-guard-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const server = await startFakeBusiness(options.handler);
  t.after(() => server.close());

  const peopleFile = join(dir, "people.yaml");
  await writeFile(peopleFile, options.people ?? PEOPLE);
  const receiptsFile = join(dir, "receipts", "receipts.jsonl");
  const fixture = harbourAssistant(server.baseUrl);
  const config = options.adjust?.(fixture) ?? fixture;
  const env = { STOCK_TOKEN: TOKEN, ...options.env };
  const build = (env: Record<string, string | undefined>) => createGuard({
    config,
    loadPeople: () => loadPeople(peopleFile),
    receipts: options.receipts?.(receiptsFile) ?? new ReceiptLog(receiptsFile),
    env,
    timeoutMs: options.timeoutMs,
  });
  return {
    dir,
    server,
    config,
    peopleFile,
    receiptsFile,
    guard: build(env),
    restart: (override) => build({ ...env, ...override }),
  };
}

/** Replaces the settings of one action in the fixture assistant. */
export function withAction(id: string, over: Partial<CompiledAction>): (config: CompiledAssistant) => CompiledAssistant {
  return (config) => ({ ...config, actions: config.actions.map((action) => (action.id === id ? { ...action, ...over } : action)) });
}

export function call(overrides: Partial<{ personId: string; actionId: string; input: unknown; session: string; call: string; confirmed: boolean }> = {}) {
  return {
    personId: "maria",
    actionId: "stock.list_counts",
    input: { siteId: "north" },
    session: "session-1",
    call: "call-1",
    confirmed: false,
    ...overrides,
  };
}
