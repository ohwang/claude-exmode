import { readdirSync, statSync, rmSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { log } from "./logger.js";

const WORKTREE_BASE = join(homedir(), ".claude-exmode", "worktrees");
const ORPHAN_THRESHOLD_MS = 2 * 60 * 60 * 1000; // 2 hours

/**
 * Scans for orphaned worktree directories older than 2 hours and removes them.
 * All operations are best-effort — never throws.
 * No-op in Phase 1 (no worktrees created yet), but infrastructure is ready.
 */
export function cleanupOrphanedWorktrees(): void {
  try {
    let entries: string[];
    try {
      entries = readdirSync(WORKTREE_BASE);
    } catch {
      // Directory doesn't exist — nothing to clean
      return;
    }

    const now = Date.now();

    for (const entry of entries) {
      try {
        const fullPath = join(WORKTREE_BASE, entry);
        const stat = statSync(fullPath);

        if (!stat.isDirectory()) continue;
        if (now - stat.mtimeMs < ORPHAN_THRESHOLD_MS) continue;

        log.info(`cleanupOrphanedWorktrees: removing orphaned worktree ${fullPath}`);
        // Try git worktree remove first
        try {
          execFileSync("git", ["worktree", "remove", "--force", fullPath], {
            stdio: "ignore",
          });
        } catch {
          // Fall back to direct removal
          try {
            rmSync(fullPath, { recursive: true, force: true });
          } catch {
            // Best-effort
          }
        }
      } catch {
        // Best-effort — skip this entry
      }
    }
  } catch {
    // Never throw from cleanup
  }
}
