import { createHash } from "node:crypto";
import { decide, requestedScopes } from "./decide.ts";
import { callAction, requestIdentity, requestProblem, type CallOutcome } from "./http.ts";
import { NOT_FOUND, filterResponse, valueAt } from "./filter.ts";
import { personFor } from "./people.ts";
import { buildPreview, type Preview } from "./preview.ts";
import { inputHash, openUnknowns, type ReceiptLog } from "./receipts.ts";
import type { ActionResult, CompiledAction, CompiledAssistant, Confirmation, Decision, People, Receipt } from "./types.ts";

const ACCESS_UNREADABLE = "Access rules could not be read.";
/** Only said when the reply's `response.success` field confirmed the change. */
const WITHHELD = "The change was accepted. Its details were withheld.";
const ANSWERED_WITHHELD = "The business system answered without an error. Its details were withheld.";
/** No stronger than the first answer: that may have been an answer without an error, not a confirmation. */
const ALREADY_MADE = "This change was already sent, and the business system answered without an error. It was not sent again.";

const RECORD_CHANGED = "The record changed after it was shown, so nothing was sent. If they still want it, call this again now: they will be shown the current values and asked again. What you read about it earlier may be out of date.";
const NOW_NEW = " The record now shows the new values, so it was probably made. A person must still check.";
const NOW_NOT = " The record does not show the new values at the moment. It may still change, so a person must check.";
const LOOK_AGAIN = "Note: this changed after you were last asked. Please read it again.";
const NOT_SHOWN = "This change was not shown to the person in full, so nothing was sent. Ask again.";

/** Known by its name: Eve can load this file twice, and then two classes of the same name differ. */
export class NotOpenError extends Error {
  override name = "NotOpenError";
}

type Allowed = Extract<Decision, { decision: "allow" | "confirm" }>;

export interface GuardOptions {
  config: CompiledAssistant;
  /** Called on every decision, so an edit to people.yaml takes effect without a restart. */
  loadPeople: () => Promise<People>;
  receipts: ReceiptLog;
  env: Record<string, string | undefined>;
  now?: () => Date;
  timeoutMs?: number;
  /** The engineer's own tools, by action id. */
  code?: Record<string, CodeTool>;
  /** Decide and record as usual, but never send a write. For `nate test`. */
  testRun?: boolean;
}

/** What the engineer's code is given. Every business call goes back through the guard, as the same person. */
export interface CodeContext {
  person: { id: string; name: string; ids: Record<string, string> };
  call(action: string, input: unknown): Promise<ActionResult>;
}

export type CodeTool = (input: unknown, ctx: CodeContext) => Promise<unknown>;

export interface RunRequest {
  personId: string | undefined;
  actionId: string;
  input: unknown;
  /** Conversation identifier. Together with call and action it identifies one call. */
  session: string;
  /** One model tool call. A replay with the same call id is never sent twice. */
  call: string;
  confirmed: boolean;
}

export interface Guard {
  /** Decides without sending anything or writing a receipt. */
  decide(personId: string | undefined, actionId: string, input: unknown): Promise<Decision>;
  /** Looks up what a change would do, for the person who must confirm it. Only for an action with a preview. */
  preview(request: Omit<RunRequest, "confirmed">): Promise<{ status: "ready"; text: string; card: Confirmation } | { status: "refused"; reason: string }>;
  /** Decides again from scratch, then calls the business system and records every step. */
  run(request: RunRequest): Promise<ActionResult>;
  /** Closes an open unknown change as happened or did not happen. Throws `NotOpenError` when it is not open. */
  resolve(receiptId: string, outcome: "happened" | "did_not_happen", by: string): Promise<void>;
}

export function createGuard(opts: GuardOptions): Guard {
  const { config, receipts, env } = opts;
  const now = opts.now ?? (() => new Date());
  // Writes run one at a time, so each one's open-unknown check sees the result of the one before it.
  let writeQueue: Promise<unknown> = Promise.resolve();

  function exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = writeQueue.then(task);
    writeQueue = run.catch(() => undefined);
    return run;
  }

  function actionNamed(actionId: string): CompiledAction | undefined {
    return config.actions.find((candidate) => candidate.id === actionId);
  }

  async function evaluate(personId: string | undefined, actionId: string, input: unknown): Promise<Decision> {
    let people: People;
    try {
      people = await opts.loadPeople();
    } catch {
      return { decision: "deny", reason: ACCESS_UNREADABLE };
    }
    const person = personFor(people, personId);
    return decide(person, actionNamed(actionId), input);
  }

  function receiptFor(request: RunRequest, action: CompiledAction | undefined, phase: Receipt["phase"], fields: Partial<Receipt>): Receipt {
    return {
      id: receiptId(request.session, request.call, request.actionId),
      at: now().toISOString(),
      phase,
      person: request.personId ?? "",
      assistant: config.assistant,
      revision: config.revision,
      action: request.actionId,
      effect: action?.effect ?? "read",
      session: request.session,
      call: request.call,
      scopes: action === undefined ? [] : requestedScopes(action, request.input),
      inputHash: changeHash(action, request.actionId, request.input),
      confirmed: request.confirmed,
      ...fields,
    };
  }

  async function denyWith(request: RunRequest, action: CompiledAction | undefined, reason: string): Promise<ActionResult> {
    try {
      await receipts.append(receiptFor(request, action, "denied", { reason }));
    } catch {
      return { status: "failed", reason: "The denial could not be recorded, so nothing was sent. Check the receipts file." };
    }
    return { status: "denied", reason };
  }

  const guard: Guard = {
    async decide(personId, actionId, input) {
      const decision = await evaluate(personId, actionId, input);
      const action = actionNamed(actionId);
      if (decision.decision === "deny" || action === undefined || action.effect === "read") return decision;
      let all: Receipt[];
      try {
        all = await receipts.all();
      } catch {
        return { decision: "deny", reason: "Receipts could not be read, so an earlier unresolved change cannot be ruled out." };
      }
      const open = openUnknowns(all).find((receipt) => receipt.inputHash === changeHash(action, actionId, input));
      return open === undefined ? decision : { decision: "deny", reason: unresolvedReason(open.id) };
    },

    async preview(asked) {
      const request = { ...asked, confirmed: false };
      const action = actionNamed(request.actionId);
      if (action?.preview === undefined) return { status: "refused", reason: "This action has no preview." };
      const decision = await guard.decide(request.personId, request.actionId, request.input);
      if (decision.decision === "deny") return { status: "refused", reason: decision.reason };
      const preview = await look(request, action, "preview");
      if (!preview.ok) return { status: "refused", reason: `What this would change could not be shown, so nobody was asked and nothing was sent. ${preview.reason}` };
      let changed: boolean;
      try {
        const all = await receipts.all();
        const earlier = shownFor(all, request);
        changed = changedSinceAsked(all, request, action);
        if (earlier !== undefined && earlier !== preview.shown) return { status: "refused", reason: RECORD_CHANGED };
        if (earlier === undefined) await receipts.append(receiptFor(request, action, "asked", { shown: preview.shown }));
      } catch {
        return { status: "refused", reason: "The question could not be recorded, so nobody was asked. Check the receipts file." };
      }
      const [first = "", ...rest] = preview.text.split("\n");
      return { status: "ready", text: changed ? [first, LOOK_AGAIN, ...rest].join("\n") : preview.text, card: { ...preview.card, changedSinceAsked: changed } };
    },

    async run(request) {
      const action = actionNamed(request.actionId);
      if (action?.effect === "write") return exclusive(() => runWrite(request, action));
      return runRead(request, action);
    },

    async resolve(id, outcome, by) {
      await exclusive(async () => {
        const open = openUnknowns(await receipts.all()).find((receipt) => receipt.id === id);
        if (open === undefined) throw new NotOpenError(`Receipt ${id} is not an open unknown change, so there is nothing to resolve.`);
        await receipts.append({
          ...open,
          at: now().toISOString(),
          phase: "resolved",
          outcome,
          by,
          reason: `Resolved as ${outcome} by ${by}.`,
        });
      });
    },
  };
  return guard;

  /** Builds the preview from reads made as the same person, each with its own receipt. */
  function look(request: RunRequest, action: CompiledAction, step: string): Promise<Preview> {
    let reads = 0;
    return buildPreview(action, action.preview!, request.input as Record<string, unknown>, async (actionId, input) => {
      const result = await runRead({ ...request, actionId, input, call: `${request.call}/${step}-${++reads}`, confirmed: false }, actionNamed(actionId));
      return result.status === "ok" ? { ok: true, data: result.data } : { ok: false, reason: result.reason };
    });
  }

  function shownFor(all: Receipt[], request: RunRequest): string | undefined {
    const id = receiptId(request.session, request.call, request.actionId);
    return all.find((receipt) => receipt.id === id && receipt.phase === "asked" && receipt.person === request.personId)?.shown;
  }

  /** They said yes to this same change a moment ago, and it was stopped. A second question that looks alike must say so. */
  function changedSinceAsked(all: Receipt[], request: RunRequest, action: CompiledAction): boolean {
    const hash = changeHash(action, request.actionId, request.input);
    const last = all.findLast((receipt) => receipt.inputHash === hash && receipt.session === request.session && receipt.person === request.personId && (receipt.phase === "settled" || receipt.phase === "asked"));
    return last?.phase === "settled" && last.reason === RECORD_CHANGED;
  }

  async function runRead(request: RunRequest, action: CompiledAction | undefined): Promise<ActionResult> {
    const decision = await evaluate(request.personId, request.actionId, request.input);
    if (action === undefined || decision.decision === "deny") {
      return denyWith(request, action, decision.decision === "deny" ? decision.reason : "Unknown action.");
    }
    if (action.kind === "code") {
      let all: Receipt[];
      try {
        all = await receipts.all();
      } catch {
        return { status: "failed", reason: "The receipts file could not be read, so nothing was done. Check it before trying again." };
      }
      const open = openUnknowns(all).find((receipt) => receipt.inputHash === changeHash(action, request.actionId, request.input));
      if (open !== undefined) return denyWith(request, action, unresolvedReason(open.id));
    }
    const settled = action.kind === "code"
      ? await runCode(request, action)
      : settle(action, await callAction(action, request.input, env, { timeoutMs: opts.timeoutMs, actAs: decision.actAs }), decision, false, receiptId(request.session, request.call, request.actionId));
    try {
      // An uncertain tool run is kept as a change, so it stays open until a person resolves it.
      const effect = settled.outcome === "unknown" ? { effect: "write" as const } : {};
      await receipts.append(receiptFor(request, action, "settled", { ...settledFields(decision, settled), ...effect }));
    } catch {
      return { status: "failed", reason: "The result could not be recorded, so it is withheld. Check the receipts file." };
    }
    return settled.result;
  }

  async function runCode(request: RunRequest, action: CompiledAction): Promise<Settled> {
    const tool = opts.code?.[action.id];
    const id = receiptId(request.session, request.call, request.actionId);
    let calls = 0;
    let changed = false;
    if (request.call.split("/").length > MAX_TOOL_DEPTH) return failed(`${action.id} was called by too many tools in a row.`);
    try {
      const person = personFor(await opts.loadPeople(), request.personId);
      if (tool === undefined || person === undefined) return failed(`${action.id} is not available.`);
      const data = await tool(request.input, {
        person: { id: person.id, name: person.name, ids: { ...person.ids } },
        // A change made by code cannot ask anyone, so it needs a direct grant. The guard refuses it otherwise.
        call: async (actionId, input) => {
          const result = await guard.run({ personId: request.personId, actionId, input, session: request.session, call: `${request.call}/${++calls}`, confirmed: false });
          if (result.status === "unknown" || (result.status === "ok" && actionNamed(actionId)?.effect === "write")) changed = true;
          return result;
        },
      });
      const passed = passedOn(data);
      if (passed === undefined) return { outcome: "ok", result: { status: "ok", data } };
      // An earlier step went through, so trying the whole job again would repeat it.
      if (changed && passed.status !== "unknown") return unknownResult(`${action.id} made a change and then could not finish, so the job may be half done. ${passed.reason}`, id);
      return passed.status === "unknown" ? unknownResult(passed.reason, id) : { outcome: "failed", result: passed, reason: "The tool passed on a refusal or a failure." };
    } catch (error) {
      // The message can hold business data or a secret. It goes to the server log, never to the model.
      console.error(`[nate] ${action.id} stopped with an error`, error);
      // Running it again would make the change again, so it waits for a person like any uncertain change.
      if (changed) return unknownResult(`${action.id} made a change and then stopped, so the job may be half done.`, id);
      return failed(`${action.id} stopped with an error.`);
    }
  }

  async function runWrite(request: RunRequest, action: CompiledAction): Promise<ActionResult> {
    const decision = await evaluate(request.personId, request.actionId, request.input);
    if (decision.decision === "deny") return denyWith(request, action, decision.reason);
    const id = receiptId(request.session, request.call, request.actionId);

    let all: Receipt[];
    try {
      all = await receipts.all();
    } catch {
      return { status: "failed", reason: "The receipts file could not be read, so nothing was sent. Check it before trying again." };
    }
    const earlier = all.filter((receipt) => receipt.id === id);
    if (earlier.some((receipt) => receipt.phase === "attempted")) return storedResult(earlier, id);
    const open = openUnknowns(all).find((receipt) => receipt.inputHash === changeHash(action, request.actionId, request.input));
    if (open !== undefined) return denyWith(request, action, unresolvedReason(open.id));
    if (decision.decision === "confirm" && !request.confirmed) {
      return denyWith(request, action, `${action.id} changes data, so the person who asked must confirm it first.`);
    }

    if (opts.testRun === true) {
      const reason = "Test run: this is allowed, but it was not sent and nothing changed.";
      await receipts.append(receiptFor(request, action, "settled", { scopes: decision.scopes, outcome: "failed", reason }));
      return { status: "ok", data: { note: reason } };
    }

    const problem = requestProblem(action, request.input, env, decision.actAs);
    if (problem !== undefined) {
      const settled = failed(problem);
      await receipts.append(receiptFor(request, action, "settled", settledFields(decision, settled))).catch(() => undefined);
      return settled.result;
    }

    // The person agreed to what they saw, so look again: it must still be true just before sending.
    let before: Preview | undefined;
    if (action.preview !== undefined && request.confirmed) {
      const shown = shownFor(all, request);
      const again = before = shown === undefined ? undefined : await look(request, action, "check");
      const stop = again === undefined ? NOT_SHOWN
        : !again.ok ? `The record could not be checked again, so nothing was sent. ${again.reason}`
        : again.shown !== shown ? RECORD_CHANGED : undefined;
      if (stop !== undefined) {
        const settled = failed(stop);
        await receipts.append(receiptFor(request, action, "settled", settledFields(decision, settled))).catch(() => undefined);
        return settled.result;
      }
    }

    // The attempt is recorded before the call, so a crash after this point never means "send again".
    try {
      await receipts.append(receiptFor(request, action, "attempted", { scopes: decision.scopes }));
    } catch {
      return { status: "failed", reason: "The attempt could not be recorded, so nothing was sent. Check the receipts file." };
    }

    const outcome = await callAction(action, request.input, env, { timeoutMs: opts.timeoutMs, idempotencyKey: id, actAs: decision.actAs });
    const settled = settle(action, outcome, decision, true, id);
    // Nobody knows if it happened, so say what the record shows. That is a clue, not proof: it stays open for a person.
    if (settled.outcome === "unknown" && before?.ok === true && before.done === false) {
      const now = await look(request, action, "after");
      if (now.ok) settled.reason = (settled.result as { reason: string }).reason += now.done ? NOW_NEW : NOW_NOT;
    }
    try {
      await receipts.append(receiptFor(request, action, "settled", settledFields(decision, settled)));
    } catch {
      return unknownResult("The result of this change could not be recorded, so it is treated as unknown. A person must check the business system.", id).result;
    }
    return settled.result;
  }
}

function changeHash(action: CompiledAction | undefined, actionId: string, input: unknown): string {
  if (action === undefined) return inputHash(actionId, input);
  if (action.kind === "code") return inputHash(actionId, input);
  const { target, sent } = requestIdentity(action, input);
  return inputHash(target, sent);
}

interface Settled {
  outcome: "ok" | "failed" | "unknown";
  result: ActionResult;
  httpStatus?: number;
  reason?: string;
}

function settledFields(decision: Allowed, settled: Settled): Partial<Receipt> {
  return { scopes: decision.scopes, outcome: settled.outcome, httpStatus: settled.httpStatus, reason: settled.reason };
}

/** Maps what the business system said to a result and a receipt outcome. Upstream bodies are never returned. */
function settle(action: CompiledAction, outcome: CallOutcome, decision: Allowed, isWrite: boolean, id: string): Settled {
  if (outcome.kind === "not_sent") return failed(outcome.reason);
  if (outcome.kind === "uncertain") {
    return isWrite ? unknownResult(outcome.reason, id) : failed(`${action.id} did not get a complete reply.${action.method === "GET" ? " Nothing was changed; it is safe to ask again." : ""}`);
  }

  const { status, body } = outcome;
  const succeeded = status >= 200 && status < 300;
  const notJson = outcome.invalidJson === true;
  if (isWrite && status === 202) {
    return unknownResult(`${action.id} received the change, but has not finished it, so its outcome is not known yet.`, id);
  }
  if (isWrite && (status === 408 || status >= 500 || (status >= 300 && status < 400) || (succeeded && notJson))) {
    const detail = succeeded ? "a reply that is not JSON" : `HTTP ${status}`;
    return unknownResult(`${action.id} returned ${detail}. The change may or may not have happened.`, id);
  }
  // The same words as for a record outside their scope, so neither reveals what exists.
  if (!isWrite && status === 404 && decision.scopes !== "*") return failed(NOT_FOUND);
  if (status === 403 && action.person !== undefined) return failed(`${action.system} does not allow this person to do that. Its own administrator decides that.`, status);
  if (!succeeded) {
    const settled = failed(`${action.id} returned HTTP ${status}.`, status);
    // It can name what lies outside a person's scope, so only someone with every scope sees it.
    const explain = (status === 400 || status === 422) && decision.scopes === "*" ? explanation(action, body) : undefined;
    return explain === undefined ? settled : { ...settled, result: { ...settled.result, explain } as ActionResult };
  }
  if (notJson) return failed(`${action.id} returned a reply that is not JSON.`, status);

  let confirmed = false;
  if (isWrite) {
    const success = action.response.success;
    if (success !== undefined) {
      const said = valueAt(body, success.field);
      // No answer is not a refusal. Calling it failed would let the same change be made twice.
      if (said === undefined || typeof said !== typeof success.equals) return unknownResult(`${action.id} was answered, but the reply does not say whether the change was made.`, id);
      if (said !== success.equals) {
        return failed(`${action.id} was answered, but the business system did not confirm it.`);
      }
      confirmed = true;
    } else if (reportsError(body)) {
      return unknownResult(`${action.id} answered, but its reply reports an error, so Nate cannot tell whether the change was made. Set response.success to the reply field that confirms it.`, id);
    }
  }

  const filtered = filterResponse(action, body, decision.scopes, decision.fields);
  if (!filtered.ok) {
    if (isWrite) return { outcome: "ok", result: { status: "ok", data: { note: confirmed ? WITHHELD : ANSWERED_WITHHELD } } };
    return failed(filtered.reason);
  }
  return { outcome: "ok", result: { status: "ok", data: filtered.data } };
}

/** One tool calling another is normal; a chain longer than this is a loop. */
const MAX_TOOL_DEPTH = 5;

/** A tool that returns a refused, failed or uncertain result as it came. */
function passedOn(data: unknown): Exclude<ActionResult, { status: "ok" }> | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const { status, reason } = data as { status?: unknown; reason?: unknown };
  if ((status === "denied" || status === "failed" || status === "unknown") && typeof reason === "string") return data as Exclude<ActionResult, { status: "ok" }>;
  return undefined;
}

const MAX_EXPLANATION = 4000;

/** The named fields of a refusal, when small enough to be an explanation and not a dump of data. */
function explanation(action: CompiledAction, body: unknown): Record<string, unknown> | undefined {
  if (action.response.explain === undefined || typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const named = Object.fromEntries(action.response.explain.filter((field) => Object.hasOwn(body, field)).map((field) => [field, (body as Record<string, unknown>)[field]]));
  return Object.keys(named).length === 0 || JSON.stringify(named).length > MAX_EXPLANATION ? undefined : named;
}

const OUTCOME_FLAGS = ["success", "ok", "saved", "accepted", "updated", "created", "applied", "done"];

/** A reply that says it failed, for a change with no `response.success` to say otherwise. */
function reportsError(body: unknown): boolean {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return false;
  const reply = body as Record<string, unknown>;
  if (OUTCOME_FLAGS.some((key) => reply[key] === false || reply[key] === "false")) return true;
  if (reply.refused === true || reply.rejected === true) return true;
  if ([reply.status, reply.state].some((word) => typeof word === "string" && /^(error|failed|failure|rejected|refused|declined|denied|pending|queued)$/i.test(word))) return true;
  return hasContent(reply.error) || hasContent(reply.errors);
}

function hasContent(value: unknown): boolean {
  if (value === undefined || value === null || value === false || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

function failed(reason: string, httpStatus?: number): Settled {
  const status = httpStatus === undefined ? {} : { httpStatus };
  return { outcome: "failed", result: { status: "failed", reason, ...status }, reason, ...status };
}

function unknownResult(reason: string, id: string): Settled {
  return { outcome: "unknown", result: { status: "unknown", reason, receipt: id }, reason };
}

/** The result of a call whose attempt is already recorded. It is never sent again. */
function storedResult(earlier: Receipt[], id: string): ActionResult {
  const last = earlier.filter((receipt) => receipt.phase !== "denied").at(-1);
  if (last?.phase === "settled" && last.outcome === "ok") return { status: "ok", data: { note: ALREADY_MADE } };
  if (last?.phase === "settled" && last.outcome === "failed") {
    return { status: "failed", reason: last.reason ?? "This change failed earlier.", ...(last.httpStatus === undefined ? {} : { httpStatus: last.httpStatus }) };
  }
  if (last?.phase === "resolved" && last.outcome === "happened") return { status: "ok", data: { note: ALREADY_MADE } };
  if (last?.phase === "resolved" && last.outcome === "did_not_happen") {
    return { status: "failed", reason: "A person confirmed this change did not happen. It was not sent again." };
  }
  return { status: "unknown", reason: "This change was attempted before and its result is unknown. A person must check the business system.", receipt: id };
}

function unresolvedReason(receiptId: string): string {
  return `The same change is unresolved (receipt ${receiptId}). A person must check the business system, then resolve that receipt before it can be asked again.`;
}

function receiptId(session: string, call: string, actionId: string): string {
  return createHash("sha256").update(`${session}\0${call}\0${actionId}`).digest("hex").slice(0, 16);
}
