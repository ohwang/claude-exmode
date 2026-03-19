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
 * Collects diff stats between HEAD and a worktree branch.
 * Runs git commands in parallel for speed.
 * If worktreePath is provided, also lists untracked files in the worktree.
 */
export async function collectDiff(projectDir: string, branch: string, worktreePath?: string): Promise<DiffStats> {
  log.info(`collectDiff: comparing HEAD...${branch}`);

  const promises: [Promise<string>, Promise<string>, Promise<string>, Promise<string>] = [
    gitExec(["diff", "--stat", `HEAD...${branch}`], projectDir),
    gitExec(["diff", "--name-only", `HEAD...${branch}`], projectDir),
    gitExec(["diff", "--numstat", `HEAD...${branch}`], projectDir),
    worktreePath
      ? gitExec(["-C", worktreePath, "ls-files", "--others", "--exclude-standard"], worktreePath)
      : Promise.resolve(""),
  ];

  const [diffStat, nameOnlyRaw, numstatRaw, untrackedRaw] = await Promise.all(promises);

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
