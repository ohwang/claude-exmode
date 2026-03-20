import { execFileSync } from "node:child_process";
import { log } from "../util/logger.js";

export interface StashResult {
  stashed: boolean;
  /** HEAD SHA when stash was created. Used as reset target during adoption. */
  headSha: string;
}

/**
 * Stash all dirty state (staged + unstaged + untracked) without modifying commit history.
 * Returns whether anything was stashed and the HEAD SHA (which remains unchanged).
 */
export function stashDirtyState(cwd: string): StashResult {
  const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf-8" }).trim();

  const status = execFileSync("git", ["status", "--porcelain"], { cwd, encoding: "utf-8" }).trim();
  if (status === "") {
    log.info("stashDirtyState: working tree clean, nothing to stash");
    return { stashed: false, headSha };
  }

  log.info("stashDirtyState: stashing dirty state (including untracked)");
  execFileSync("git", ["stash", "push", "--include-untracked", "-m", "claude-exmode: temp stash"], {
    cwd,
    stdio: "ignore",
  });
  return { stashed: true, headSha };
}

/**
 * Pop the most recent stash entry, restoring dirty state to the working tree.
 * Returns true if pop succeeded, false if there were conflicts (stash is dropped either way).
 */
export function stashPop(cwd: string): boolean {
  try {
    execFileSync("git", ["stash", "pop"], { cwd, stdio: "ignore" });
    log.info("stashPop: restored dirty state");
    return true;
  } catch {
    // Conflicts during pop — the stash is partially applied but not dropped.
    // Drop it so it doesn't linger; conflicted files remain in working tree.
    log.warn("stashPop: conflicts during pop, dropping stash");
    try {
      execFileSync("git", ["stash", "drop"], { cwd, stdio: "ignore" });
    } catch {}
    return false;
  }
}

/**
 * Apply (not pop) the most recent stash entry into a worktree.
 * Stash is shared across all worktrees of the same repo.
 */
export function stashApply(cwd: string): void {
  log.info(`stashApply: applying stash in ${cwd}`);
  execFileSync("git", ["stash", "apply"], { cwd, stdio: "ignore" });
}

/**
 * Apply the top stash entry into a worktree and commit it, so the
 * session starts with the user's dirty state as tracked files.
 * Returns the SHA of the seed commit (used as diff baseline).
 */
export function seedWorktreeFromStash(worktreePath: string): string {
  stashApply(worktreePath);
  execFileSync("git", ["add", "-A"], { cwd: worktreePath, stdio: "ignore" });

  const status = execFileSync("git", ["status", "--porcelain"], {
    cwd: worktreePath,
    encoding: "utf-8",
  }).trim();
  if (status === "") {
    log.info("seedWorktreeFromStash: nothing to commit after stash apply");
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: worktreePath,
      encoding: "utf-8",
    }).trim();
  }

  execFileSync("git", ["commit", "--no-verify", "-m", "claude-exmode: seed dirty state"], {
    cwd: worktreePath,
    stdio: "ignore",
  });
  log.info("seedWorktreeFromStash: committed seeded dirty state");
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: worktreePath,
    encoding: "utf-8",
  }).trim();
}
