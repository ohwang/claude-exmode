import { execFileSync } from "node:child_process";
import { log } from "../util/logger.js";

/**
 * Commits all uncommitted changes (staged, unstaged, and untracked) in a worktree
 * so they can be picked up by `git merge`. Returns true if a commit was created.
 */
export function commitWorktreeChanges(worktreePath: string): boolean {
  log.info(`commitWorktreeChanges: staging all changes in ${worktreePath}`);
  execFileSync("git", ["add", "-A"], { cwd: worktreePath, stdio: "ignore" });

  const status = execFileSync("git", ["status", "--porcelain"], {
    cwd: worktreePath,
    encoding: "utf-8",
  });

  if (status.trim() === "") {
    log.info("commitWorktreeChanges: no uncommitted changes to commit");
    return false;
  }

  log.info("commitWorktreeChanges: committing worktree changes");
  try {
    execFileSync(
      "git",
      ["commit", "--no-verify", "-m", "claude-exmode: commit uncommitted worktree changes"],
      {
        cwd: worktreePath,
        encoding: "utf-8",
      },
    );
  } catch (err: unknown) {
    const stderr = (err as { stderr?: string }).stderr ?? String(err);
    log.error(`commitWorktreeChanges: git commit failed — ${stderr}`);
    throw err;
  }
  return true;
}
