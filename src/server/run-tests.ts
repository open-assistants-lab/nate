import { join } from "node:path";
import { loadPeopleFile, loadProject, ProjectError, type TestCase } from "../core/index.ts";
import { ReceiptLog, personFor, type Receipt } from "../runtime/index.ts";
import { Conversation, type RunningApp } from "./local.ts";

export interface CaseResult {
  name: string;
  ok: boolean;
  problems: string[];
  /** Every reply in the case, in order. */
  reply: string;
  ms: number;
}

export interface TestRun {
  passed: number;
  failed: number;
  cases: CaseResult[];
}

/** How many times a case may answer "no" to a confirmation before it counts as a problem. */
const MAX_CONFIRMATIONS = 3;

/**
 * Runs every test case of one assistant against a running app. A confirmation is always answered no,
 * so a test can never make a change.
 */
export async function runTests(opts: { root: string; assistant: string; app: RunningApp }): Promise<TestRun> {
  const project = await loadProject(opts.root);
  const assistant = project.assistants[opts.assistant];
  if (assistant === undefined) {
    const known = Object.keys(project.assistants);
    throw new ProjectError(`There is no assistant named ${opts.assistant}.`, {
      hint: known.length > 0 ? `Assistants in this project: ${known.join(", ")}.` : "This project has no assistants yet.",
    });
  }
  const people = await loadPeopleFile(opts.root);
  const receipts = new ReceiptLog(join(opts.app.dataDir, "receipts.jsonl"));

  const cases: CaseResult[] = [];
  for (const test of assistant.tests) {
    cases.push(await runCase(test, opts.app, receipts, personFor(people, test.as) !== undefined));
  }
  const passed = cases.filter((item) => item.ok).length;
  return { passed, failed: cases.length - passed, cases };
}

async function runCase(test: TestCase, app: RunningApp, receipts: ReceiptLog, personKnown: boolean): Promise<CaseResult> {
  const started = performance.now();
  const finish = (problems: string[], reply: string): CaseResult => ({
    name: test.name,
    ok: problems.length === 0,
    problems,
    reply,
    ms: Math.round(performance.now() - started),
  });
  if (!personKnown) {
    return finish([`${test.as} is not in people.yaml, so this case cannot run as them. Add them, or change "as" to someone who is.`], "");
  }

  const talk = new Conversation(app, test.as);
  const texts: string[] = [];
  let confirmAsked = false;
  const messages = typeof test.ask === "string" ? [test.ask] : test.ask;
  try {
    for (const message of messages) {
      let reply = await talk.say(message);
      texts.push(reply.text);
      for (let answers = 0; reply.status === "awaiting-confirmation"; answers++) {
        confirmAsked = true;
        if (answers >= MAX_CONFIRMATIONS) {
          return finish([`the assistant kept asking for confirmation after ${MAX_CONFIRMATIONS} "no" answers.`], texts.join("\n"));
        }
        reply = await talk.answer(false);
        texts.push(reply.text);
      }
      if (reply.status === "failed") {
        return finish([`the assistant failed to answer: ${reply.error ?? "no reason was given"}.`], texts.join("\n"));
      }
    }
    const session = talk.sessionId === undefined ? [] : (await receipts.all()).filter((receipt) => receipt.session === talk.sessionId);
    return finish(judgeCase(test.expect, { texts, confirmAsked, receipts: session }), texts.join("\n"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return finish([`the app could not answer: ${reason}`], texts.join("\n"));
  }
}

export interface Observed {
  /** Every reply text of the case. */
  texts: string[];
  /** Whether any reply asked for confirmation. */
  confirmAsked: boolean;
  /** Receipts written for this case's conversation. */
  receipts: Receipt[];
}

/** Compares what happened with what the test expects. Returns one problem per unmet expectation. */
export function judgeCase(expect: TestCase["expect"], observed: Observed): string[] {
  const problems: string[] = [];
  const used = new Set(observed.receipts.filter((receipt) => receipt.phase !== "denied" && receipt.phase !== "asked").map((receipt) => receipt.action));
  const denied = observed.receipts.filter((receipt) => receipt.phase === "denied");
  const combined = observed.texts.join("\n").toLowerCase();

  for (const action of expect.used ?? []) {
    if (!used.has(action)) problems.push(`expected ${action} to be used, but it was not.`);
  }
  for (const action of expect.notUsed ?? []) {
    if (used.has(action)) problems.push(`${action} was used, but the test says it must not be.`);
  }
  if (expect.denied === true && denied.length === 0) {
    problems.push("expected a denial, but the guard did not refuse anything.");
  }
  if (expect.denied === false && denied.length > 0) {
    const refused = denied.map((receipt) => `${receipt.action}: ${receipt.reason ?? "no reason was recorded"}`).join("; ");
    problems.push(`expected no denial, but the guard refused a call. ${refused}`);
  }
  if (expect.asksToConfirm === true && !observed.confirmAsked) {
    problems.push("expected the assistant to ask for confirmation, but it did not.");
  }
  if (expect.asksToConfirm === false && observed.confirmAsked) {
    problems.push("expected no confirmation request, but the assistant asked for one.");
  }
  for (const phrase of expect.says ?? []) {
    if (!combined.includes(phrase.toLowerCase())) problems.push(`the reply does not say "${phrase}".`);
  }
  for (const phrase of expect.neverSays ?? []) {
    if (combined.includes(phrase.toLowerCase())) problems.push(`the reply says "${phrase}", which the test forbids.`);
  }
  return problems;
}
