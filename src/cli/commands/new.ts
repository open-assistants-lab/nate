import { resolve } from "node:path";
import { createProject, type NateFile } from "../../core/index.ts";
import { UsageError, type Command } from "../command.ts";

const PROVIDERS = ["anthropic", "openai-compatible", "mock"] as const;

/** `--model provider:name`, with `--model-url` for an OpenAI-compatible API. Undefined keeps the default. */
function modelFrom(provider: string | undefined, url: string | undefined): NateFile["model"] | undefined {
  if (provider === undefined) {
    if (url !== undefined) throw new UsageError("--model-url needs --model openai-compatible:<name>.", "Give --model openai-compatible:<name> with --model-url.");
    return undefined;
  }
  const colon = provider.indexOf(":");
  const kind = colon < 0 ? provider : provider.slice(0, colon);
  const name = colon < 0 ? "" : provider.slice(colon + 1);
  const known = PROVIDERS.find((candidate) => candidate === kind);
  if (known === undefined) {
    throw new UsageError(`--model has an unknown provider "${kind}".`, `Use anthropic:<model>, openai-compatible:<name> or mock:mock.`);
  }
  if (name === "") throw new UsageError(`--model must be provider:name, for example anthropic:claude-haiku-5-5. Got "${provider}".`);
  return { provider: known, name, ...(url === undefined ? {} : { baseUrl: url }) };
}

export const newCommand: Command = {
  summary: "Create a business project folder",
  usage: "<dir> --business <name> --timezone <zone> [--model <provider:name>]",
  example: 'nate new harbour --business "Harbour Bakery" --timezone Australia/Sydney',
  options: {
    business: { type: "string", placeholder: "<name>", description: "The business name, for example Harbour Bakery." },
    timezone: { type: "string", placeholder: "<zone>", description: "An IANA time zone, for example Australia/Sydney." },
    model: { type: "string", placeholder: "<provider:name>", description: "anthropic:claude-haiku-5-5 (the default), openai-compatible:<name>, or mock:mock for tests." },
    "model-url": { type: "string", placeholder: "<url>", description: "The address of the OpenAI-compatible API. Only with openai-compatible." },
  },
  args: [{ name: "dir", optional: true }],
  async run(args, ctx) {
    const business = args.required("business");
    const timezone = args.required("timezone");
    const model = modelFrom(args.string("model"), args.string("model-url"));
    const named = args.optionalArg("dir") ?? args.string("project");
    if (named === undefined) throw new UsageError("The new folder is required.", "Give it as <dir>, for example nate new harbour --business ...");
    const dir = resolve(ctx.cwd, named);
    const files = await createProject(dir, { business, timezone, ...(model === undefined ? {} : { model }) });
    return {
      lines: [`Created ${dir}`, ...files.map((file) => `  ${file}`)],
      data: { dir, files },
      next: `cd ${dir} && nate connect <system> --spec <file> --auth bearer:<ENV_NAME>`,
    };
  },
};
