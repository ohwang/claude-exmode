import { execFileSync } from "node:child_process";
import { log } from "../util/logger.js";

export interface DiffStats {
  filesChanged: number;
  insertions: number;
  deletions: number;
  diffStat: string;
  changedFiles: string[];
  /** Untracked files in the worktree (not committed). */
  untrackedFiles: string[];
}

/**
 * Collects diff stats between HEAD and a worktree branch.
 * If worktreePath is provided, also lists untracked files in the worktree.
 */
export function collectDiff(projectDir: string, branch: string, worktreePath?: string): DiffStats {
  log.info(`collectDiff: comparing HEAD...${branch}`);

  let diffStat = "";
  try {
    diffStat = execFileSync(
      "git",
      ["diff", "--stat", `HEAD...${branch}`],
      { cwd: projectDir, encoding: "utf-8" },
    ).trim();
  } catch {
    log.warn(`collectDiff: git diff --stat failed for ${branch}`);
  }

  let changedFiles: string[] = [];
  try {
    const raw = execFileSync(
      "git",
      ["diff", "--name-only", `HEAD...${branch}`],
      { cwd: projectDir, encoding: "utf-8" },
    ).trim();
    changedFiles = raw ? raw.split("\n") : [];
  } catch {
    log.warn(`collectDiff: git diff --name-only failed for ${branch}`);
  }

  let insertions = 0;
  let deletions = 0;
  try {
    const numstat = execFileSync(
      "git",
      ["diff", "--numstat", `HEAD...${branch}`],
      { cwd: projectDir, encoding: "utf-8" },
    ).trim();
    for (const line of numstat.split("\n")) {
      const [add, del] = line.split("\t");
      if (add !== "-") insertions += parseInt(add, 10) || 0;
      if (del !== "-") deletions += parseInt(del, 10) || 0;
    }
  } catch {}

  // List untracked files in the worktree
  let untrackedFiles: string[] = [];
  if (worktreePath) {
    try {
      const raw = execFileSync(
        "git",
        ["-C", worktreePath, "ls-files", "--others", "--exclude-standard"],
        { encoding: "utf-8" },
      ).trim();
      untrackedFiles = raw ? raw.split("\n") : [];
    } catch {
      log.warn(`collectDiff: failed to list untracked files in ${worktreePath}`);
    }
  }

  const result: DiffStats = {
    filesChanged: changedFiles.length + untrackedFiles.length,
    insertions,
    deletions,
    diffStat,
    changedFiles: [...changedFiles, ...untrackedFiles],
    untrackedFiles,
  };

  log.info(`collectDiff: ${branch} — ${result.filesChanged} files (+${untrackedFiles.length} untracked), +${result.insertions}/-${result.deletions}`);
  return result;
}
