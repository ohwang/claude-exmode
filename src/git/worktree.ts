import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const WORKTREE_BASE = "/tmp/claude-exmode-worktrees";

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

  execFileSync(
    "git",
    ["worktree", "add", "-b", a.branch, a.path, "HEAD"],
    { cwd: projectDir, stdio: "ignore" },
  );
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
  for (const wt of [pair.a, pair.b]) {
    try {
      execFileSync("git", ["worktree", "remove", "--force", wt.path], {
        cwd: projectDir,
        stdio: "ignore",
      });
    } catch {}
    try {
      execFileSync("git", ["branch", "-D", wt.branch], {
        cwd: projectDir,
        stdio: "ignore",
      });
    } catch {}
  }
  try {
    execFileSync("git", ["worktree", "prune"], {
      cwd: projectDir,
      stdio: "ignore",
    });
  } catch {}
}
