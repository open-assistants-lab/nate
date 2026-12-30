import { loadProject, ProjectError } from "../../core/index.ts";
import { runTests, type CaseResult } from "../../server/run-tests.ts";
import type { Command } from "../command.ts";
import { withAssistant } from "../assistant-run.ts";
import { projectRoot } from "../project.ts";

interface AssistantResult {
  assistant: string;
  passed: number;
  failed: number;
  cases: CaseResult[];
}

export const testCommand: Command = {
  summary: "Run an assistant's test cases, or every assistant's",
  usage: "[assistant]",
  example: "nate test stock_checker --json",
  args: [{ name: "assistant", optional: true }],
  async run(args, ctx) {
    const named = args.optionalArg("assistant");
    const root = await projectRoot(args, ctx);
    const project = await loadProject(root);
    if (named !== undefined && project.assistants[named] === undefined) {
      const known = Object.keys(project.assistants);
      throw new ProjectError(`There is no assistant named ${named}.`, {
        hint: known.length > 0 ? `Assistants in this project: ${known.join(", ")}.` : "This project has no assistants yet.",
      });
    }
    const ids = named === undefined ? Object.keys(project.assistants).sort() : [named];

    const results: AssistantResult[] = [];
    for (const id of ids) {
      if ((project.assistants[id]?.tests.length ?? 0) === 0) {
        results.push({ assistant: id, passed: 0, failed: 0, cases: [] });
        continue;
      }
      const run = await withAssistant(root, id, ctx, (app) => runTests({ root, assistant: id, app }), { NATE_TEST_RUN: "1" });
      results.push({ assistant: id, ...run });
    }

    const passed = results.reduce((sum, item) => sum + item.passed, 0);
    const failed = results.reduce((sum, item) => sum + item.failed, 0);
    const untested = results.filter((item) => item.cases.length === 0).map((item) => item.assistant);
    const data = { passed, failed, untested, assistants: results };
    if (passed + failed === 0) {
      return {
        data,
        failure: {
          message: "There are no tests to run.",
          hint: "Add cases to assistants/<assistant>/tests.yaml, each with name, as, ask and expect. Then run nate test again.",
        },
      };
    }
    const lines = results.flatMap((item) => [
      `${item.assistant}:`,
      ...item.cases.flatMap((test) => [
        `  ${test.ok ? "ok  " : "FAIL"} ${test.name} (${test.ms} ms)`,
        ...test.problems.map((problem) => `        - ${problem}`),
        ...(test.ok || test.reply === "" ? [] : [`        reply: ${test.reply.replace(/\n/g, "\n               ")}`]),
      ]),
    ]);
    lines.push(`${passed} passed, ${failed} failed.${untested.length === 0 ? "" : ` Not tested, no cases: ${untested.join(", ")}.`}`);
    return {
      lines,
      data,
      ...(failed === 0
        ? {}
        : {
            failure: {
              message: `${failed} of ${passed + failed} test case(s) failed.`,
              hint: "Read the FAIL lines above. Fix the instructions, the grants or the case, then run nate test again.",
            },
          }),
    };
  },
};
