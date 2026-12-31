/** Copied into each generated Eve app, next to `runtime/`. Joins Eve's callbacks to the guard. */
import { join } from "node:path";
import { HttpError, UnauthenticatedError, extractBearerToken, type AuthFn } from "eve/channels/auth";
import { defaultEveAuth, eveChannel } from "eve/channels/eve";
import { defaultTelegramAuth, telegramChannel } from "eve/channels/telegram";
import type { SessionAuthContext } from "eve/context";
import { defineTool } from "eve/tools";
import {
  ReceiptLog, accessFingerprint, createGuard, loadPeople, verifyWebToken,
  type CompiledAction, type CompiledAssistant, type Guard, type People, type Person,
} from "../runtime/index.ts";

/** Telegram's own limit is 4096. Nobody checks a confirmation longer than this. */
const MAX_PROMPT = 1500;
const ACCESS_CHANGED = "Your access has changed since this conversation started. Please start a new conversation.";

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

const people = (): Promise<People> => loadPeople(requiredEnv("NATE_PEOPLE_FILE"));

/** Eve can load this module in more than one bundle. Writes are only serialised if they share one guard. */
function guardFor(config: CompiledAssistant): Guard {
  const store = globalThis as unknown as Record<symbol, Guard | undefined>;
  const key = Symbol.for(`nate.guard.${config.assistant}`);
  return (store[key] ??= createGuard({
    config,
    loadPeople: people,
    receipts: new ReceiptLog(join(requiredEnv("NATE_DATA_DIR"), "receipts.jsonl")),
    env: process.env,
    testRun: process.env.NATE_TEST_RUN === "1",
  }));
}

function identity(person: Person): Record<string, string> {
  return { natePerson: person.id, nateAccess: accessFingerprint(person) };
}

/** The verified person, only while their access is what it was when this turn was accepted. */
async function currentPerson(auth: SessionAuthContext | null | undefined): Promise<{ id?: string; changed?: boolean }> {
  const id = auth?.attributes.natePerson;
  if (typeof id !== "string") return {};
  const person = (await people())[id];
  if (person === undefined || accessFingerprint(person) !== auth?.attributes.nateAccess) return { changed: true };
  return { id };
}

/** Text with line breaks or invisible characters is quoted and escaped, so it cannot pass for another line. */
function visible(value: unknown): string {
  const plain = typeof value === "string" && value !== "" && value.trim() === value && !/[\p{C}\p{Zl}\p{Zp}]/u.test(value);
  if (plain) return value as string;
  return JSON.stringify(value).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);
}

/** Every value that will be sent, so the person confirms the change and not a summary of it. */
export function describeChange(action: CompiledAction, input: unknown): string {
  const lines = Object.entries((input ?? {}) as Record<string, unknown>).map(([key, value]) => `${key}: ${visible(value)}`);
  return [`${action.description} (${action.id})`, ...lines].join("\n");
}

export function nateTool(config: CompiledAssistant, actionId: string) {
  const action = config.actions.find((a) => a.id === actionId);
  if (action === undefined) throw new Error(`Unknown action ${actionId}`);
  return defineTool({
    description: action.description,
    inputSchema: {
      type: "object",
      properties: Object.fromEntries(action.params.map((p) => [p.name, { ...p.schema, ...(p.description ? { description: p.description } : {}) }])),
      required: action.params.filter((p) => p.required).map((p) => p.name),
      additionalProperties: false,
    },
    approval: {
      prompt: ({ input }) => describeChange(action, input),
      request: async ({ session, toolInput }) => {
        const who = await currentPerson(session.auth.current);
        if (who.changed) return { type: "denied" as const, reason: ACCESS_CHANGED };
        const decision = await guardFor(config).decide(who.id, actionId, toolInput);
        if (decision.decision === "deny") {
          // Run it anyway: the guard refuses, sends nothing and leaves a receipt.
          return "not-applicable" as const;
        }
        if (decision.decision === "allow") return "not-applicable" as const;
        if (describeChange(action, toolInput).length > MAX_PROMPT) {
          return { type: "denied" as const, reason: "This change is too large to confirm safely. Split it up." };
        }
        return "user-approval" as const;
      },
    },
    async execute(input, ctx) {
      const who = await currentPerson(ctx.session.auth.current);
      if (who.changed) return { status: "denied" as const, reason: ACCESS_CHANGED };
      return guardFor(config).run({
        personId: who.id, actionId, input, session: ctx.session.id, call: ctx.callId,
        confirmed: ctx.approval !== undefined,
      });
    },
  });
}

function turnContext(config: CompiledAssistant, person: Person): string {
  const now = new Intl.DateTimeFormat("en-CA", {
    timeZone: config.timezone, weekday: "long", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date());
  return `It is now ${now} in ${config.timezone}. You are talking to ${person.name}. Here they can use: ${describeAccess(config, person)}.`;
}

/** What this person can do through this assistant, so the model offers that and nothing more. The guard still decides. */
export function describeAccess(config: CompiledAssistant, person: Person): string {
  const lines = config.actions.flatMap((action) => person.grants.filter((grant) => grant.action === action.id).map((grant) => {
    const limits = [
      ...(grant.scopes === "*" ? [] : [`${grant.scopes.join(", ")} only`]),
      ...(action.effect === "write" && grant.mode !== "direct" ? ["asks to confirm"] : []),
    ];
    return `${action.toolName}${limits.length === 0 ? "" : ` (${limits.join(", ")})`}`;
  }));
  return lines.length === 0 ? "nothing yet" : [...new Set(lines)].join("; ");
}

/** For a website or app that has already signed the person in. See `mintWebToken`. */
export function nateWebChannel(config: CompiledAssistant) {
  const auth: AuthFn<Request> = async (request) => {
    const id = verifyWebToken(extractBearerToken(request.headers.get("authorization")) ?? undefined, {
      assistant: config.assistant, secret: process.env.NATE_WEB_SECRET,
    });
    const person = id === undefined ? undefined : (await people())[id];
    if (person === undefined) throw new UnauthenticatedError({ message: "Sign in again." });
    // The fingerprint is part of who the caller is, so changed access cannot reopen an old session.
    return { authenticator: "nate-web", principalId: `${person.id}@${accessFingerprint(person)}`, principalType: "user", attributes: identity(person) };
  };
  return eveChannel({
    auth: [auth],
    uploadPolicy: "disabled",
    async onMessage(ctx) {
      const caller = defaultEveAuth(ctx);
      const person = (await people())[String(caller?.attributes.natePerson)];
      if (person === undefined) throw new HttpError(403, { code: "forbidden", message: ACCESS_CHANGED });
      return { auth: caller, clientContext: [turnContext(config, person)] };
    },
  });
}

export function nateTelegramChannel(config: CompiledAssistant, botUsername: string) {
  const find = async (telegramId: string | undefined) =>
    telegramId === undefined ? undefined : Object.values(await people()).find((p) => p.telegram === telegramId);
  return telegramChannel({
    botUsername,
    uploadPolicy: "disabled",
    ...(process.env.NATE_TELEGRAM_API_URL ? { api: { apiBaseUrl: process.env.NATE_TELEGRAM_API_URL } } : {}),
    async onMessage(ctx, message) {
      // A group has an audience we cannot check, so only private chats are answered.
      if (message.chat.type !== "private") return null;
      const person = await find(message.from?.id);
      if (person === undefined) {
        if (message.text?.startsWith("/start")) {
          await ctx.telegram.sendMessage(`You are not set up yet. Ask your administrator to add Telegram ID ${message.from?.id}.`);
        }
        return null;
      }
      const auth = defaultTelegramAuth(message);
      if (auth === null) return null;
      return { auth: { ...auth, attributes: { ...auth.attributes, ...identity(person) } }, context: [turnContext(config, person)] };
    },
    async sessionKey({ defaultKey, message }) {
      const person = await find(message.from?.id);
      return person === undefined ? null : `${defaultKey}:${person.id}:${accessFingerprint(person)}`;
    },
  });
}
