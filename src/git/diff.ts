import { execFile } from "node:child_process";
import { log } from "../util/logger.js";

export interface DiffStats {
  filesChanged: number;
  insertions: number;
  deletions: number;
  diffStat: string;
  changedFiles: string[];
  /** Untracked files in the worktree (not committed). */
  untrackedFiles: string[];
  /** Files with uncommitted modifications in the worktree working tree. */
  dirtyFiles: string[];
}

/** Promise wrapper around execFile. Resolves to trimmed stdout, or fallback on error. */
function gitExec(args: string[], cwd: string, fallback: string = ""): Promise<string> {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, encoding: "utf-8" }, (err, stdout) => {
      if (err) {
        resolve(fallback);
      } else {
        resolve((stdout ?? "").trim());
      }
    });
  });
}

/**
 * Collects diff stats between a base commit and a worktree branch.
 * Runs git commands in parallel for speed.
 * @param baseSha - The base commit to diff against (defaults to HEAD).
 *   When worktrees are seeded from a stash, pass the seed commit SHA
 *   so the diff only shows session-added changes, not the seeded dirty state.
 */
export async function collectDiff(
  projectDir: string,
  branch: string,
  worktreePath?: string,
  baseSha?: string,
): Promise<DiffStats> {
  const base = baseSha ?? "HEAD";
  log.info(`collectDiff: comparing ${base}...${branch}`);

  const promises: [
    Promise<string>,
    Promise<string>,
    Promise<string>,
    Promise<string>,
    Promise<string>,
  ] = [
    gitExec(["diff", "--stat", `${base}...${branch}`], projectDir),
    gitExec(["diff", "--name-only", `${base}...${branch}`], projectDir),
    gitExec(["diff", "--numstat", `${base}...${branch}`], projectDir),
    worktreePath
      ? gitExec(["-C", worktreePath, "ls-files", "--others", "--exclude-standard"], worktreePath)
      : Promise.resolve(""),
    // Detect uncommitted (dirty) changes in the worktree working tree
    worktreePath
      ? gitExec(["-C", worktreePath, "diff", "--name-only"], worktreePath)
      : Promise.resolve(""),
  ];

  const [diffStat, nameOnlyRaw, numstatRaw, untrackedRaw, dirtyRaw] = await Promise.all(promises);

  const changedFiles = nameOnlyRaw ? nameOnlyRaw.split("\n") : [];

  let insertions = 0;
  let deletions = 0;
  if (numstatRaw) {
    for (const line of numstatRaw.split("\n")) {
      const [add, del] = line.split("\t");
      if (add !== "-") insertions += parseInt(add, 10) || 0;
      if (del !== "-") deletions += parseInt(del, 10) || 0;
    }
  }

  const untrackedFiles = untrackedRaw ? untrackedRaw.split("\n") : [];
  // Dirty files = uncommitted modifications (staged or unstaged) in the worktree.
  // Exclude files already in changedFiles or untrackedFiles to avoid double-counting.
  const committedSet = new Set([...changedFiles, ...untrackedFiles]);
  const dirtyFiles = dirtyRaw ? dirtyRaw.split("\n").filter((f) => f && !committedSet.has(f)) : [];

  const result: DiffStats = {
    filesChanged: changedFiles.length + untrackedFiles.length + dirtyFiles.length,
    insertions,
    deletions,
    diffStat,
    changedFiles: [...changedFiles, ...untrackedFiles, ...dirtyFiles],
    untrackedFiles,
    dirtyFiles,
  };

  log.info(
    `collectDiff: ${branch} — ${result.filesChanged} files (+${untrackedFiles.length} untracked, ${dirtyFiles.length} dirty), +${result.insertions}/-${result.deletions}`,
  );
  return result;
}
