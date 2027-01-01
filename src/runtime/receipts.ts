import { createHash } from "node:crypto";
import { mkdir, open, readFile } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { dirname } from "node:path";
import { canonicalJson } from "./canonical.ts";
import type { Receipt } from "./types.ts";

const NEWLINE = 0x0a;

/** Append-only JSON Lines record of every call the guard decided or made. */
export class ReceiptLog {
  readonly #file: string;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(file: string) {
    this.#file = file;
  }

  append(receipt: Receipt): Promise<void> {
    return this.#serial(() => this.#appendNow(receipt));
  }

  all(): Promise<Receipt[]> {
    return this.#serial(() => this.#readAll());
  }

  #serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #appendNow(receipt: Receipt): Promise<void> {
    await mkdir(dirname(this.#file), { recursive: true });
    const handle = await open(this.#file, "a+", 0o600);
    try {
      await handle.chmod(0o600);
      await repairTail(handle);
      await handle.write(`${JSON.stringify(receipt)}\n`);
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  async #readAll(): Promise<Receipt[]> {
    let text: string;
    try {
      text = await readFile(this.#file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const lines = text.split("\n");
    const receipts: Receipt[] = [];
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index] ?? "";
      if (line.trim() === "") continue;
      const parsed = parseLine(line);
      if (parsed === undefined) {
        // Only the last line can be a write cut short by a crash. Anything earlier is damage.
        if (index === lines.length - 1) break;
        throw new Error(`Receipt log ${this.#file} line ${index + 1} is corrupt. Repair or remove that line; the guard will not guess what it recorded.`);
      }
      receipts.push(parsed);
    }
    return receipts;
  }
}

/**
 * A crash can leave a partial last line. A complete record that lacks its newline gets one;
 * a partial one is cut off, so the next record starts on its own line. Neither is ever sent.
 */
async function repairTail(handle: FileHandle): Promise<void> {
  const { size } = await handle.stat();
  if (size === 0) return;
  const last = Buffer.alloc(1);
  await handle.read(last, 0, 1, size - 1);
  if (last[0] === NEWLINE) return;

  const bytes = Buffer.alloc(size);
  await handle.read(bytes, 0, size, 0);
  const tailStart = bytes.lastIndexOf(NEWLINE) + 1;
  if (parseLine(bytes.subarray(tailStart).toString("utf8")) !== undefined) {
    await handle.write("\n");
  } else {
    await handle.truncate(tailStart);
  }
}

function parseLine(line: string): Receipt | undefined {
  try {
    const value = JSON.parse(line) as unknown;
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Receipt) : undefined;
  } catch {
    return undefined;
  }
}

/** Marks a read Nate made to show or check a change, which the assistant did not ask for. */
export const PREVIEW_CALL = /\/(preview|check|after)-\d+$/;

/** The actions the assistant used: neither refused, nor only asked about. */
export function usedActions(receipts: Receipt[]): string[] {
  return [...new Set(receipts.filter((receipt) => receipt.phase !== "denied" && receipt.phase !== "asked" && !PREVIEW_CALL.test(receipt.call)).map((receipt) => receipt.action))];
}

/** Hash of the action and input only, so the same change is recognised whoever asks. */
export function inputHash(actionId: string, input: unknown): string {
  return createHash("sha256").update(canonicalJson({ action: actionId, input })).digest("hex");
}

/**
 * Writes whose outcome is unknown and not yet resolved: attempted with nothing after,
 * or settled as unknown. Denials and other lines do not close them.
 */
export function openUnknowns(receipts: Receipt[]): Receipt[] {
  const latestByCall = new Map<string, Receipt>();
  for (const receipt of receipts) {
    if (receipt.phase === "denied") continue;
    latestByCall.set(receipt.id, receipt);
  }
  return [...latestByCall.values()].filter(
    (latest) =>
      latest.effect === "write" &&
      (latest.phase === "attempted" || (latest.phase === "settled" && latest.outcome === "unknown")),
  );
}
