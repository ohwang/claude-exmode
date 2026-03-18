import { execFileSync } from "node:child_process";
import { log } from "../util/logger.js";

/**
 * Creates a temporary commit capturing all uncommitted changes (staged + unstaged + untracked).
 * Returns true if a temp commit was created, false if working tree was clean.
 */
export function createTempCommit(cwd: string): boolean {
  log.info(`createTempCommit: staging all changes in ${cwd}`);
  execFileSync("git", ["add", "-A"], { cwd, stdio: "ignore" });

  const status = execFileSync("git", ["status", "--porcelain"], {
    cwd,
    encoding: "utf-8",
  });
  if (status.trim() === "") {
    log.info("createTempCommit: working tree clean, no temp commit needed");
    return false;
  }

  log.info("createTempCommit: creating temp commit");
  execFileSync(
    "git",
    ["commit", "-m", "claude-exmode: temp commit (will be reset)"],
    { cwd, stdio: "ignore" },
  );
  return true;
}

/**
 * Resets the temp commit, keeping all changes in the working tree as staged.
 */
export function resetTempCommit(cwd: string): void {
  log.info("resetTempCommit: resetting temp commit");
  execFileSync("git", ["reset", "--soft", "HEAD~1"], {
    cwd,
    stdio: "ignore",
  });
}
