import type { DiffStats } from "../git/diff.js";

/** Format a duration in milliseconds as a human-readable string (e.g. "5s", "2m 30s"). */
export function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
}

/** Shared stats used by both judge and combine prompts. */
export interface FormattableStats {
  turns: number;
  cost: number;
  durationMs: number;
  error: string | null;
}

/** Format session stats + diff into a multi-line summary for AI prompts. */
export function formatStats(stats: FormattableStats, diff: DiffStats): string {
  const lines = [
    `  Status: ${stats.error ? `ERROR — ${stats.error}` : "completed"}`,
    `  Turns: ${stats.turns}, Cost: $${stats.cost.toFixed(2)}, Duration: ${formatDuration(stats.durationMs)}`,
    `  Files changed: ${diff.filesChanged} (+${diff.insertions}/-${diff.deletions})`,
  ];
  if (diff.changedFiles.length > 0) {
    lines.push(`  Changed files: ${diff.changedFiles.join(", ")}`);
  }
  return lines.join("\n");
}
