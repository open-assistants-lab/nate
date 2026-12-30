import { spawn } from "node:child_process";
import { ProjectError } from "../core/errors.ts";

export interface DockerRun {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs docker with an argument list, never through a shell. `dir` is the working folder. */
export function runDocker(dir: string, args: string[]): Promise<DockerRun> {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on("error", () => reject(new ProjectError("Docker is not installed, or not on PATH.", {
      hint: "Install Docker and start it, then run this command again.",
    })));
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}
