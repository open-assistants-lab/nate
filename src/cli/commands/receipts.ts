import { join } from "node:path";
import { ReceiptLog, openUnknowns, type Receipt } from "../../runtime/index.ts";
import { deployedReceipts } from "../../release/deployed.ts";
import type { Command } from "../command.ts";
import { dataDirOf, listAssistantData } from "../assistant-run.ts";
import { projectRoot } from "../project.ts";

export interface ListedReceipt extends Receipt {
  assistant: string;
}

function line(receipt: ListedReceipt): string[] {
  const outcome = receipt.outcome === undefined ? "" : ` ${receipt.outcome}`;
  const head = `${receipt.at}  ${receipt.assistant}  ${receipt.person || "(no person)"}  ${receipt.action}  ${receipt.phase}${outcome}  receipt ${receipt.id}`;
  return receipt.reason === undefined ? [head] : [head, `  ${receipt.reason}`];
}

export const receiptsCommand: Command = {
  summary: "List what the assistants tried, or only the changes still unknown",
  usage: "[--open] [--deployed]",
  example: "nate receipts --open --deployed --json",
  options: {
    open: { type: "boolean", description: "Only changes whose outcome is still unknown, which must be resolved before they can be asked again." },
    deployed: { type: "boolean", description: "Read the running deployed assistants (nate deploy --up), not the ones run on this machine." },
  },
  async run(args, ctx) {
    const open = args.flag("open");
    const root = await projectRoot(args, ctx);
    const listed: ListedReceipt[] = [];
    if (args.flag("deployed")) {
      listed.push(...(await deployedReceipts(root, open)));
    } else {
      for (const assistant of await listAssistantData(root)) {
        const all = await new ReceiptLog(join(dataDirOf(root, assistant), "receipts.jsonl")).all();
        for (const receipt of open ? openUnknowns(all) : all) listed.push({ ...receipt, assistant });
      }
    }
    listed.sort((a, b) => a.at.localeCompare(b.at));
    return {
      lines: listed.length === 0
        ? [open ? "No open unknown changes." : "No receipts yet."]
        : listed.flatMap(line),
      data: { receipts: listed },
    };
  },
};
