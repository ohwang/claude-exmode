import { execFileSync } from "node:child_process";

/**
 * Creates a temporary commit capturing all uncommitted changes (staged + unstaged + untracked).
 * Returns true if a temp commit was created, false if working tree was clean.
 */
export function createTempCommit(cwd: string): boolean {
  // Stage everything
  execFileSync("git", ["add", "-A"], { cwd, stdio: "ignore" });

  // Check if there's anything to commit
  const status = execFileSync("git", ["status", "--porcelain"], {
    cwd,
    encoding: "utf-8",
  });
  if (status.trim() === "") return false;

  execFileSync(
    "git",
    ["commit", "-m", "claude-exmode: temp commit (will be reset)"],
    { cwd, stdio: "ignore" },
  );
  return true;
}

/**
 * Resets the temp commit, keeping all changes in the working tree as staged.
 * Call this after merging the winner to undo the temp commit layer.
 */
export function resetTempCommit(cwd: string): void {
  execFileSync("git", ["reset", "--soft", "HEAD~1"], {
    cwd,
    stdio: "ignore",
  });
}
