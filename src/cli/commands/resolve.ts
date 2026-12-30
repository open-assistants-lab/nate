import { join } from "node:path";
import { compileAssistant, loadPeopleFile, loadProject, ProjectError } from "../../core/index.ts";
import { createGuard, openUnknowns, ReceiptLog } from "../../runtime/index.ts";
import { resolveDeployed } from "../../release/deployed.ts";
import { UsageError, type Command } from "../command.ts";
import { dataDirOf, listAssistantData } from "../assistant-run.ts";
import { environmentFor, projectRoot, requirePerson } from "../project.ts";

const OUTCOMES = {
  happened: "happened",
  "did-not-happen": "did_not_happen",
} as const;

export const resolveCommand: Command = {
  summary: "Record whether an unknown change happened, after checking the business system",
  usage: "<receipt> happened|did-not-happen --by <person> [--deployed]",
  example: "nate resolve 3f9a2c1b8d7e4f60 did-not-happen --by sam --deployed",
  options: {
    by: { type: "string", placeholder: "<person>", description: "The person who checked the business system. They must be in people.yaml." },
    deployed: { type: "boolean", description: "Resolve in the running deployed assistants (nate deploy --up), not the ones run on this machine." },
  },
  args: [{ name: "receipt" }, { name: "outcome" }],
  async run(args, ctx) {
    const id = args.arg("receipt");
    const word = args.arg("outcome");
    if (!Object.hasOwn(OUTCOMES, word)) {
      throw new UsageError(`The outcome must be happened or did-not-happen. Got "${word}".`, "Check the business system first, then say which it was.");
    }
    const outcome = OUTCOMES[word as keyof typeof OUTCOMES];
    const by = args.required("by");
    const root = await projectRoot(args, ctx);
    await requirePerson(root, by);

    if (args.flag("deployed")) {
      const assistant = await resolveDeployed(root, id, outcome, by);
      return {
        lines: [`Resolved ${id} as ${word} by ${by}.`],
        data: { receipt: id, assistant, outcome: word, by },
        next: "nate receipts --open --deployed",
      };
    }

    let found: { assistant: string; log: ReceiptLog } | undefined;
    for (const assistant of await listAssistantData(root)) {
      const log = new ReceiptLog(join(dataDirOf(root, assistant), "receipts.jsonl"));
      if (openUnknowns(await log.all()).some((receipt) => receipt.id === id)) {
        found = { assistant, log };
        break;
      }
    }
    if (found === undefined) {
      throw new ProjectError(`No open unknown change has receipt ${id}.`, {
        hint: "List the changes that need resolving with nate receipts --open.",
      });
    }

    const config = compileAssistant(await loadProject(root), found.assistant);
    const guard = createGuard({
      config,
      loadPeople: () => loadPeopleFile(root),
      receipts: found.log,
      env: await environmentFor(root, ctx),
    });
    await guard.resolve(id, outcome, by);
    return {
      lines: [`Resolved ${id} as ${word} by ${by}.`],
      data: { receipt: id, assistant: found.assistant, outcome: word, by },
      next: "nate receipts --open",
    };
  },
};
