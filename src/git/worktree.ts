import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { log } from "../util/logger.js";

const WORKTREE_BASE = join(homedir(), ".claude-exmode", "worktrees");

export interface WorktreePair {
  a: { path: string; branch: string };
  b: { path: string; branch: string };
}

/**
 * Creates two worktrees from HEAD for approaches A and B.
 */
export function createWorktrees(
  projectDir: string,
  sessionId: string,
): WorktreePair {
  mkdirSync(WORKTREE_BASE, { recursive: true });

  const shortId = sessionId.slice(0, 8);
  const ts = Date.now();

  const a = {
    branch: `exmode/${shortId}/a-${ts}`,
    path: join(WORKTREE_BASE, `${shortId}-a-${ts}`),
  };
  const b = {
    branch: `exmode/${shortId}/b-${ts}`,
    path: join(WORKTREE_BASE, `${shortId}-b-${ts}`),
  };

  log.info(`createWorktrees: creating A at ${a.path} (branch ${a.branch})`);
  execFileSync(
    "git",
    ["worktree", "add", "-b", a.branch, a.path, "HEAD"],
    { cwd: projectDir, stdio: "ignore" },
  );

  log.info(`createWorktrees: creating B at ${b.path} (branch ${b.branch})`);
  execFileSync(
    "git",
    ["worktree", "add", "-b", b.branch, b.path, "HEAD"],
    { cwd: projectDir, stdio: "ignore" },
  );

  return { a, b };
}

/**
 * Removes both worktrees and their branches. Best-effort — never throws.
 */
export function cleanupWorktrees(
  projectDir: string,
  pair: WorktreePair,
): void {
  log.info("cleanupWorktrees: removing worktrees and branches");
  for (const wt of [pair.a, pair.b]) {
    try {
      execFileSync("git", ["worktree", "remove", "--force", wt.path], {
        cwd: projectDir,
        stdio: "ignore",
      });
      log.debug(`cleanupWorktrees: removed worktree ${wt.path}`);
    } catch (e) {
      log.warn(`cleanupWorktrees: failed to remove worktree ${wt.path}: ${e}`);
    }
    try {
      execFileSync("git", ["branch", "-D", wt.branch], {
        cwd: projectDir,
        stdio: "ignore",
      });
      log.debug(`cleanupWorktrees: deleted branch ${wt.branch}`);
    } catch (e) {
      log.warn(`cleanupWorktrees: failed to delete branch ${wt.branch}: ${e}`);
    }
  }
  try {
    execFileSync("git", ["worktree", "prune"], {
      cwd: projectDir,
      stdio: "ignore",
    });
  } catch {}
}
