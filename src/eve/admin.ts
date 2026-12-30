/**
 * Copied into each packaged app, as lib/eve/admin. Runs inside the container, where the receipts
 * are, so `nate receipts --deployed` and `nate resolve --deployed` can read and resolve them.
 */
import { join } from "node:path";
import { createGuard, loadPeople, openUnknowns, ReceiptLog, type CompiledAssistant } from "../runtime/index.ts";

export interface AdminIo {
  out(text: string): void;
  err(text: string): void;
}

const USAGE = "Usage: receipts [--open] | resolve <receipt> happened|did_not_happen <by>";

/** Returns the exit code. Output is JSON on `out`; a failure is one plain sentence on `err`. */
export async function runAdmin(config: CompiledAssistant, args: string[], env: Record<string, string | undefined>, io: AdminIo): Promise<number> {
  const dataDir = env.NATE_DATA_DIR;
  const peopleFile = env.NATE_PEOPLE_FILE;
  if (dataDir === undefined || peopleFile === undefined) {
    io.err("NATE_DATA_DIR and NATE_PEOPLE_FILE must be set in the container.\n");
    return 1;
  }
  const receipts = new ReceiptLog(join(dataDir, "receipts.jsonl"));
  const [command, ...rest] = args;
  try {
    if (command === "receipts" && (rest.length === 0 || (rest.length === 1 && rest[0] === "--open"))) {
      const all = await receipts.all();
      io.out(`${JSON.stringify({ receipts: rest.length === 0 ? all : openUnknowns(all) })}\n`);
      return 0;
    }
    if (command === "resolve" && rest.length === 3) {
      const [id, word, by] = rest as [string, string, string];
      if (word !== "happened" && word !== "did_not_happen") {
        io.err(`The outcome must be happened or did_not_happen. Got "${word}". ${USAGE}\n`);
        return 1;
      }
      const guard = createGuard({ config, loadPeople: () => loadPeople(peopleFile), receipts, env });
      await guard.resolve(id, word, by);
      io.out(`${JSON.stringify({ receipt: id, outcome: word, by })}\n`);
      return 0;
    }
    io.err(`Unknown admin command. ${USAGE}\n`);
    return 1;
  } catch (error) {
    io.err(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
