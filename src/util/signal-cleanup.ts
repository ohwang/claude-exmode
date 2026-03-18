/**
 * Global cleanup registry for signal handlers.
 *
 * Components register cleanup callbacks (e.g. worktree removal, temp commit reset)
 * and deregister them when cleanup happens normally. On SIGINT/SIGTERM, all
 * remaining callbacks fire to prevent orphaned resources.
 */

type CleanupFn = () => void;
const cleanups: CleanupFn[] = [];

/**
 * Register a cleanup function. Returns a deregister function.
 * Cleanup functions MUST be idempotent and MUST NOT throw.
 */
export function registerCleanup(fn: CleanupFn): () => void {
  cleanups.push(fn);
  return () => {
    const idx = cleanups.indexOf(fn);
    if (idx >= 0) cleanups.splice(idx, 1);
  };
}

/**
 * Run all registered cleanup functions (best-effort, never throws).
 * Called by signal handlers before process exit.
 */
export function runAllCleanups(): void {
  for (const fn of [...cleanups]) {
    try {
      fn();
    } catch {
      // Best-effort — never throw from cleanup
    }
  }
  cleanups.length = 0;
}
