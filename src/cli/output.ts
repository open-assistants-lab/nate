import { ProjectError } from "../core/errors.ts";
import { UsageError, type Failure, type Outcome } from "./command.ts";
import type { CliIo } from "./io.ts";

/** Prints a command's outcome and returns its exit code: 0 for success, 1 when the command ran but failed. */
export function emitOutcome(outcome: Outcome, json: boolean, io: CliIo): number {
  const { failure, data = {}, next } = outcome;
  if (json) {
    const body = {
      ok: failure === undefined,
      ...(failure === undefined ? {} : { error: failure }),
      ...data,
      ...(failure === undefined && next !== undefined ? { next } : {}),
    };
    io.stdout.write(`${JSON.stringify(body)}\n`);
  } else {
    for (const line of outcome.lines ?? []) io.stdout.write(`${line}\n`);
    if (failure !== undefined) io.stderr.write(describe(failure));
    else if (next !== undefined) io.stdout.write(`Next: ${next}\n`);
  }
  return failure === undefined ? 0 : 1;
}

/** Prints an error raised while running a command. Exit code 2: a usage or project error. */
export function reportError(error: unknown, json: boolean, io: CliIo): number {
  const failure = toFailure(error);
  if (json) {
    io.stdout.write(`${JSON.stringify({ ok: false, error: failure })}\n`);
  } else {
    io.stderr.write(describe(failure));
    if (io.env.NATE_DEBUG === "1" && error instanceof Error && error.stack !== undefined) {
      io.stderr.write(`${error.stack}\n`);
    }
  }
  return 2;
}

function toFailure(error: unknown): Failure {
  if (error instanceof UsageError) return { message: error.message, ...(error.hint === undefined ? {} : { hint: error.hint }) };
  if (error instanceof ProjectError) {
    return {
      message: error.message,
      ...(error.file === undefined ? {} : { file: error.file }),
      ...(error.hint === undefined ? {} : { hint: error.hint }),
    };
  }
  return { message: error instanceof Error ? error.message : String(error) };
}

function describe(failure: Failure): string {
  const lines = [`Error: ${failure.message}`];
  if (failure.file !== undefined) lines.push(`File: ${failure.file}`);
  if (failure.hint !== undefined) lines.push(`Hint: ${failure.hint}`);
  return `${lines.join("\n")}\n`;
}
