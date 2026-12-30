/** Where a command reads and writes. Tests pass their own; the real CLI passes the process streams. */
export interface Sink {
  write(text: string): unknown;
}

export interface CliIo {
  stdout: Sink;
  stderr: Sink;
  stdin: AsyncIterable<string | Buffer>;
  cwd: string;
  env: Record<string, string | undefined>;
}

export function processIo(): CliIo {
  return {
    stdout: process.stdout,
    stderr: process.stderr,
    stdin: process.stdin,
    cwd: process.cwd(),
    env: process.env,
  };
}
