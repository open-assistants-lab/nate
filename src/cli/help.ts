import type { Command, OptionSpec } from "./command.ts";

export const COMMON_OPTIONS: Record<string, OptionSpec> = {
  json: { type: "boolean", description: "Print one JSON object on stdout instead of text." },
  project: { type: "string", placeholder: "<dir>", description: "The business project folder. Default: search upwards from the current folder." },
  help: { type: "boolean", description: "Show this help." },
};

export function topHelp(commands: Record<string, Command>): string {
  const width = Math.max(...Object.keys(commands).map((name) => name.length));
  const rows = Object.entries(commands).map(([name, command]) => `  ${name.padEnd(width)}  ${command.summary}`);
  return [
    "nate: deploy AI assistants for a business, from the coding agent you already use.",
    "",
    "Usage: nate <command> [options]",
    "",
    "Commands:",
    ...rows,
    "",
    "Every command takes --json (one JSON object on stdout) and --project <dir>.",
    "Run nate <command> --help for its options and an example.",
    "Exit codes: 0 ok; 1 a check, test or answer failed; 2 wrong usage or a project error.",
    "",
  ].join("\n");
}

export function commandHelp(name: string, command: Command): string {
  const options = [...Object.entries(command.options ?? {}), ...Object.entries(COMMON_OPTIONS)];
  const rows = options.map(([flag, spec]) => {
    const placeholder = spec.type === "string" ? ` ${spec.placeholder ?? "<value>"}` : "";
    const repeat = spec.multiple === true ? " (repeatable)" : "";
    return `  --${flag}${placeholder}${repeat}\n      ${spec.description}`;
  });
  return [
    `Usage: nate ${name} ${command.usage}`.trimEnd(),
    "",
    command.summary,
    "",
    "Options:",
    ...rows,
    "",
    "Example:",
    `  ${command.example}`,
    "",
  ].join("\n");
}
