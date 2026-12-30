import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { Conversation, type RunningApp } from "../../server/local.ts";
import type { Command, Context } from "../command.ts";
import { describeActivity, exchange, sessionReceipts, summarize, withAssistant } from "../assistant-run.ts";
import { isDeployed, projectRoot, requirePerson } from "../project.ts";

interface Turn {
  you: string;
  reply: string;
  status: string;
  confirmations: { prompt: string; yes: boolean }[];
  used: string[];
  denied: { action: string; reason: string }[];
}

/** The deployed copy keeps its own record of uncertain changes, so a local run could repeat one of them. */
const HELD = "A deployed copy exists, so changes made here are checked but not sent. Use the deployed assistant for real changes.";

export const devCommand: Command = {
  summary: "Talk to an assistant as a person, in a conversation on stdin",
  usage: "<assistant> --as <person>",
  example: "nate dev stock_checker --as maria",
  options: {
    as: { type: "string", placeholder: "<person>", description: "The person talking. They must be in people.yaml." },
  },
  args: [{ name: "assistant" }],
  async run(args, ctx) {
    const assistant = args.arg("assistant");
    const person = args.required("as");
    const root = await projectRoot(args, ctx);
    await requirePerson(root, person);
    const held = await isDeployed(root) ? [HELD] : [];

    // With --json the conversation goes to stderr, so stdout holds exactly one object at the end.
    const write = (text: string) => (ctx.json ? ctx.io.stderr : ctx.io.stdout).write(text);
    for (const line of held) write(`${line}\n`);
    const turns = await withAssistant(root, assistant, ctx, (app) => converse(app, person, ctx, write));
    return { data: { assistant, as: person, turns }, next: `nate test ${assistant}` };
  },
};

/** Reads one message per line until /quit or the end of input. Each confirmation is asked as y/N. */
async function converse(app: RunningApp, person: string, ctx: Context, write: (text: string) => unknown): Promise<Turn[]> {
  const talk = new Conversation(app, person);
  const reader = createInterface({ input: Readable.from(ctx.io.stdin), crlfDelay: Infinity });
  const lines = reader[Symbol.asyncIterator]();
  const nextLine = async (): Promise<string | undefined> => {
    const item = await lines.next();
    return item.done ? undefined : item.value;
  };

  const turns: Turn[] = [];
  write(`Talking to ${app.assistant} as ${person}. Type /quit to finish.\n`);
  try {
    for (;;) {
      write("you> ");
      const message = await nextLine();
      if (message === undefined || message.trim() === "/quit") break;
      if (message.trim() === "") continue;

      const before = (await sessionReceipts(app, talk.sessionId)).length;
      const result = await exchange(talk, message.trim(), async (prompt) => {
        write(`Confirm this change?\n${prompt}\n[y/N] `);
        return /^y(es)?$/i.test((await nextLine() ?? "").trim());
      });
      const activity = summarize((await sessionReceipts(app, talk.sessionId)).slice(before));
      write(`assistant> ${result.reply.status === "failed" ? `(could not answer: ${result.reply.error ?? "unknown"})` : result.reply.text}\n`);
      for (const line of describeActivity(activity)) write(`  ${line}\n`);
      turns.push({
        you: message.trim(),
        reply: result.reply.text,
        status: result.reply.status,
        confirmations: result.confirmations,
        used: activity.used,
        denied: activity.denied,
      });
    }
  } finally {
    reader.close();
    // A terminal left open for reading would keep the command running after /quit.
    (ctx.io.stdin as Partial<NodeJS.ReadStream>).destroy?.();
  }
  write("\n");
  return turns;
}
