import { openUnknowns } from "../../runtime/index.ts";
import { Conversation } from "../../server/local.ts";
import type { Command } from "../command.ts";
import { describeActivity, exchange, sessionReceipts, summarize, withAssistant } from "../assistant-run.ts";
import { isDeployed, projectRoot, requirePerson } from "../project.ts";

/** The deployed copy keeps its own record of uncertain changes, so a local run could repeat one of them. */
const HELD = "A deployed copy exists, so changes made here are checked but not sent. Use the deployed assistant for real changes.";

export const askCommand: Command = {
  summary: "Ask an assistant one message as a person, and show what it did",
  usage: "<assistant> --as <person> <message...> [--confirm]",
  example: 'nate ask stock_checker --as maria "What was counted at north?"',
  options: {
    as: { type: "string", placeholder: "<person>", description: "The person asking. They must be in people.yaml." },
    confirm: { type: "boolean", description: "Answer yes to a change the assistant asks about. Without it, the answer is no." },
  },
  args: [{ name: "assistant" }, { name: "message", rest: true }],
  async run(args, ctx) {
    const assistant = args.arg("assistant");
    const person = args.required("as");
    const message = args.arg("message");
    const confirm = args.flag("confirm");
    const root = await projectRoot(args, ctx);
    await requirePerson(root, person);
    const held = await isDeployed(root) ? [HELD] : [];

    const outcome = await withAssistant(root, assistant, ctx, async (app) => {
      const talk = new Conversation(app, person);
      const result = await exchange(talk, message, async () => confirm);
      const receipts = await sessionReceipts(app, talk.sessionId);
      const activity = summarize(receipts);
      const unknown = openUnknowns(receipts).map((receipt) => receipt.id);
      return { ...result, activity, unknown };
    });

    const { reply, confirmations, activity, unknown } = outcome;
    const confirmationLines = confirmations.flatMap((item) => [
      "Confirmation asked for this change:",
      item.prompt,
      item.yes ? (held.length > 0 ? "Answered yes, but the change was held and not sent." : "Answered yes, so Nate went on to send it.") : "Answered no. Nothing was changed.",
    ]);
    const failure = reply.status === "failed"
      ? {
          message: `The assistant could not answer: ${reply.error ?? "no reason was given"}.`,
          hint: "Try the question again. If it keeps failing, run nate check and nate test.",
        }
      : unknown.length > 0
        ? {
            message: `A change was sent, but nobody knows yet whether it happened (receipt ${unknown.join(", ")}).`,
            hint: `Ask a person to look in the business system, then run nate resolve ${unknown[0]} happened|did-not-happen --by <person>. It will not be sent again before that.`,
          }
        : undefined;
    return {
      lines: [...held, `Reply:`, reply.text, ...confirmationLines, "", ...describeActivity(activity)],
      data: {
        assistant,
        as: person,
        changesHeld: held.length > 0,
        status: reply.status,
        reply: reply.text,
        confirmations,
        used: activity.used,
        denied: activity.denied,
        unknown,
      },
      ...(failure === undefined ? { next: `nate test ${assistant}` } : { failure }),
    };
  },
};
