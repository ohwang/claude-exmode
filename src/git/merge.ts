import { execFileSync } from "node:child_process";
import { log } from "../util/logger.js";

export interface MergeResult {
  success: boolean;
  method: "fast-forward" | "merge" | "none";
  conflictFiles: string[];
}

/**
 * Three-tier merge strategy: fast-forward → regular merge → abort on conflict.
 */
/** Returns the current HEAD SHA. */
export function getHead(cwd: string): string {
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf-8" }).trim();
}

/** Soft-resets HEAD to the given SHA, leaving all changes staged. */
export function softResetTo(cwd: string, sha: string): void {
  log.info(`softResetTo: resetting to ${sha}`);
  execFileSync("git", ["reset", "--soft", sha], { cwd, stdio: "ignore" });
}

export function mergeWinner(projectDir: string, branch: string, label: string): MergeResult {
  // Tier 1: fast-forward
  log.info(`mergeWinner: attempting fast-forward merge of ${branch}`);
  try {
    execFileSync("git", ["merge", "--ff-only", branch], {
      cwd: projectDir,
      encoding: "utf-8",
      stdio: "pipe",
    });
    log.info("mergeWinner: fast-forward succeeded");
    return { success: true, method: "fast-forward", conflictFiles: [] };
  } catch {
    log.info("mergeWinner: fast-forward failed, trying regular merge");
  }

  // Tier 2: regular merge
  try {
    execFileSync("git", ["merge", branch, "-m", `Merge exmode winner: ${label}`], {
      cwd: projectDir,
      encoding: "utf-8",
      stdio: "pipe",
    });
    log.info("mergeWinner: regular merge succeeded");
    return { success: true, method: "merge", conflictFiles: [] };
  } catch {
    log.warn("mergeWinner: merge conflict detected");
  }

  // Tier 3: abort and report conflicts
  let conflictFiles: string[] = [];
  try {
    const status = execFileSync("git", ["status", "--porcelain"], {
      cwd: projectDir,
      encoding: "utf-8",
    });
    conflictFiles = status
      .split("\n")
      .filter((l) => l.startsWith("UU") || l.startsWith("AA") || l.startsWith("DD"))
      .map((l) => l.slice(3).trim());
  } catch {}

  try {
    execFileSync("git", ["merge", "--abort"], {
      cwd: projectDir,
      stdio: "ignore",
    });
    log.info("mergeWinner: merge aborted");
  } catch {}

  return { success: false, method: "none", conflictFiles };
}
