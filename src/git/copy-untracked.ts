import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { log } from "../util/logger.js";

/**
 * Copies untracked files from a worktree to the main project directory.
 * Creates parent directories as needed. Best-effort — logs but never throws.
 * Returns the list of files successfully copied.
 */
export function copyUntrackedFiles(
  worktreePath: string,
  projectDir: string,
  untrackedFiles: string[],
): string[] {
  if (untrackedFiles.length === 0) return [];

  log.info(
    `copyUntrackedFiles: copying ${untrackedFiles.length} untracked files from ${worktreePath} to ${projectDir}`,
  );
  const copied: string[] = [];

  for (const relPath of untrackedFiles) {
    const src = join(worktreePath, relPath);
    const dst = join(projectDir, relPath);

    try {
      mkdirSync(dirname(dst), { recursive: true });
      copyFileSync(src, dst);
      copied.push(relPath);
      log.debug(`copyUntrackedFiles: copied ${relPath}`);
    } catch (err) {
      log.warn(`copyUntrackedFiles: failed to copy ${relPath}: ${err}`);
    }
  }

  log.info(`copyUntrackedFiles: ${copied.length}/${untrackedFiles.length} files copied`);
  return copied;
}
