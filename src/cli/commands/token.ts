import { join } from "node:path";
import { loadProject, ProjectError } from "../../core/index.ts";
import { mintWebToken } from "../../runtime/web-token.ts";
import { readProjectEnv, tokenSubject } from "../../server/local.ts";
import type { Command } from "../command.ts";
import { projectRoot, requirePerson } from "../project.ts";

const LIFETIME_S = 10 * 60;

export const tokenCommand: Command = {
  summary: "Print a 10-minute web token for a person, to sign them in to a website",
  usage: "<assistant> --as <person>",
  example: "nate token stock_checker --as maria",
  options: {
    as: { type: "string", placeholder: "<person>", description: "The person the token is for. They must be in people.yaml." },
  },
  args: [{ name: "assistant" }],
  async run(args, ctx) {
    const assistant = args.arg("assistant");
    const person = args.required("as");
    const root = await projectRoot(args, ctx);
    const project = await loadProject(root);
    if (project.assistants[assistant] === undefined) {
      throw new ProjectError(`There is no assistant named ${assistant}.`, {
        hint: `Assistants in this project: ${Object.keys(project.assistants).join(", ") || "none"}.`,
      });
    }
    await requirePerson(root, person);

    const envFile = join(root, ".env");
    const secret = (await readProjectEnv(root)).NATE_WEB_SECRET;
    if (secret === undefined || secret.length < 32) {
      throw new ProjectError(`NATE_WEB_SECRET in .env is ${secret === undefined ? "not set" : "shorter than 32 characters"}.`, {
        file: envFile,
        hint: "Add NATE_WEB_SECRET=<at least 32 random characters> to .env. Never commit it or share it.",
      });
    }
    ctx.progress(`Valid for ${LIFETIME_S / 60} minutes. Send it as: Authorization: Bearer <token>`);
    const token = mintWebToken({ ...tokenSubject(person), assistant, secret, lifetimeS: LIFETIME_S });
    return {
      // Only the token, so `$(nate token ...)` works.
      lines: [token],
      data: { token, person, assistant, expiresAt: new Date(Date.now() + LIFETIME_S * 1000).toISOString() },
    };
  },
};
