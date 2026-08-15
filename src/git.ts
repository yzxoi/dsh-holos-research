import { spawn, spawnSync } from "node:child_process";

/**
 * Minimal git helpers replacing the original Bun.spawn / Bun.spawnSync calls.
 * All failures propagate to the caller; research_init treats git failures as
 * non-fatal (the init flow catches and warns).
 */

export interface SpawnResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

/** Run one git command to completion, capturing stdout/stderr. */
export function runGit(args: string[], cwd: string): Promise<SpawnResult> {
  return new Promise<SpawnResult>((resolve, reject) => {
    const child = spawn("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf-8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf-8");
    });
    child.on("error", reject);
    child.on("close", (exitCode) => resolve({ exitCode, stdout, stderr }));
  });
}

/** Run one git command synchronously, capturing stdout/stderr. */
export function runGitSync(args: string[], cwd: string): SpawnResult {
  const result = spawnSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"], encoding: "utf-8" });
  return {
    exitCode: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}
