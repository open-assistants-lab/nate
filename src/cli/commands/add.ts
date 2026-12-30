import { addAssistant } from "../../core/index.ts";
import { UsageError, type Command } from "../command.ts";
import { projectRoot } from "../project.ts";

export const addCommand: Command = {
  summary: "Add an assistant with its actions",
  usage: "<assistant> --name <name> --purpose <purpose> --action <system.action>... [--port <port>] [--telegram <bot>]",
  example: 'nate add stock_checker --name "Stock checker" --purpose "Tell shop managers what was counted." --action shop.list_counts',
  options: {
    name: { type: "string", placeholder: "<name>", description: "The name people see, for example Stock checker." },
    purpose: { type: "string", placeholder: "<purpose>", description: "What the assistant is for, in one sentence." },
    action: { type: "string", multiple: true, placeholder: "<system.action>", description: "An action it may use, such as shop.list_counts." },
    port: { type: "string", placeholder: "<port>", description: "Local port once deployed. Default: the next free one in this project, from 4100." },
    telegram: { type: "string", placeholder: "<bot>", description: "The Telegram bot username, without the @." },
  },
  args: [{ name: "assistant" }],
  async run(args, ctx) {
    const id = args.arg("assistant");
    const name = args.required("name");
    const purpose = args.required("purpose");
    const actions = args.strings("action");
    if (actions.length === 0) {
      throw new UsageError("--action is required at least once.", "Give each action as --action system.action, for example shop.list_counts.");
    }
    const port = args.string("port");
    if (port !== undefined && !/^\d+$/.test(port)) throw new UsageError("--port must be a whole number, such as 4200.");
    const root = await projectRoot(args, ctx);
    const files = await addAssistant(root, {
      id,
      name,
      purpose,
      actions,
      ...(port === undefined ? {} : { port: Number(port) }),
      ...(args.string("telegram") === undefined ? {} : { telegramBot: args.string("telegram") }),
    });
    return {
      lines: [`Added assistant ${id}`, ...files.map((file) => `  ${file}`)],
      data: { assistant: id, files },
      next: `nate person <person> --name <name>`,
    };
  },
};
