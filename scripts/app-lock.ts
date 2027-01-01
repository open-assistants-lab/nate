/** Resolves the generated apps' dependencies once, so every app Nate makes installs the same packages. Needs the npm registry. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP_DEPENDENCIES } from "../src/eve/app-dependencies.ts";

const dir = mkdtempSync(join(tmpdir(), "nate-lock-"));
try {
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "nate-app", private: true, engines: { node: ">=24" }, dependencies: APP_DEPENDENCIES }));
  execFileSync("npm", ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: dir, stdio: "inherit" });
  writeFileSync(new URL("../src/eve/app-lock.json", import.meta.url), readFileSync(join(dir, "package-lock.json")));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
