import type { CliIo } from "./io.ts";

export interface OptionSpec {
  type: "string" | "boolean";
  /** The option may be given more than once; its values are collected in order. */
  multiple?: boolean;
  description: string;
  /** Shown in help, for example `<file>`. */
  placeholder?: string;
}

export interface ArgSpec {
  name: string;
  optional?: boolean;
  /** Takes every remaining word, joined with spaces. Must be the last argument. */
  rest?: boolean;
}

/** What went wrong, in the shape `--json` prints. */
export interface Failure {
  message: string;
  file?: string;
  hint?: string;
}

export interface Outcome {
  /** Shown without --json. */
  lines?: string[];
  /** Added to the JSON object. Must never hold a secret. */
  data?: Record<string, unknown>;
  /** The next command to run, printed as `Next:` and as `next` in JSON. Only after a change. */
  next?: string;
  /** Set when the command ran but did not succeed. Exit code 1. */
  failure?: Failure;
}

export interface Context {
  io: CliIo;
  cwd: string;
  json: boolean;
  env: Record<string, string | undefined>;
  /** Progress goes to stderr, so stdout holds only the result. */
  progress(line: string): void;
}

export interface Command {
  summary: string;
  /** The arguments and main options after the command name, for example `<system> --spec <file>`. */
  usage: string;
  /** One runnable example, starting with `nate <command>`. */
  example: string;
  options?: Record<string, OptionSpec>;
  args?: ArgSpec[];
  run(args: Args, ctx: Context): Promise<Outcome>;
}

/** A mistake in how the command was called. Exit code 2. */
export class UsageError extends Error {
  readonly hint?: string;

  constructor(message: string, hint?: string) {
    super(message);
    this.name = "UsageError";
    this.hint = hint;
  }
}

/** The parsed arguments of one command, read by name. */
export class Args {
  readonly #command: string;
  readonly #options: Record<string, string | boolean | (string | boolean)[] | undefined>;
  readonly #positionals: Record<string, string | undefined>;

  constructor(
    command: string,
    options: Record<string, string | boolean | (string | boolean)[] | undefined>,
    positionals: Record<string, string | undefined>,
  ) {
    this.#command = command;
    this.#options = options;
    this.#positionals = positionals;
  }

  string(name: string): string | undefined {
    const value = this.#options[name];
    return typeof value === "string" ? value : undefined;
  }

  /** A string option that must be given. */
  required(name: string): string {
    const value = this.string(name);
    if (value === undefined || value === "") {
      throw new UsageError(`--${name} is required.`, `Give it as --${name} <value>. See nate ${this.#command} --help.`);
    }
    return value;
  }

  strings(name: string): string[] {
    const value = this.#options[name];
    if (value === undefined) return [];
    return (Array.isArray(value) ? value : [value]).filter((item): item is string => typeof item === "string");
  }

  flag(name: string): boolean {
    return this.#options[name] === true;
  }

  /** A positional argument that must be given. */
  arg(name: string): string {
    const value = this.#positionals[name];
    if (value === undefined || value === "") throw new UsageError(`${name} is required.`, `See nate ${this.#command} --help.`);
    return value;
  }

  optionalArg(name: string): string | undefined {
    return this.#positionals[name];
  }
}
