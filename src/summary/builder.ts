import type { SessionStats } from "../components/session-stream.js";
import type { DiffStats } from "../git/diff.js";
import type { MergeResult } from "../git/merge.js";

function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
}

interface BuildSummaryInput {
  winner: "A" | "B";
  statsA: SessionStats;
  statsB: SessionStats;
  diffA: DiffStats;
  diffB: DiffStats;
  merge: MergeResult;
  promptA: string;
  promptB: string;
}

export function buildSummary(input: BuildSummaryInput): string {
  const { winner, statsA, statsB, diffA, diffB, merge, promptA, promptB } = input;
  const winStats = winner === "A" ? statsA : statsB;
  const winDiff = winner === "A" ? diffA : diffB;
  const loseStats = winner === "A" ? statsB : statsA;
  const loser = winner === "A" ? "B" : "A";

  const lines: string[] = [
    "## Fork-and-Compare Result",
    "",
    `**Winner: Approach ${winner}** (${merge.success ? `adopted via ${merge.method}` : "merge failed — conflicts reported"})`,
    "",
  ];

  // Winner's full output — this is the key context for the parent session
  lines.push(`### Approach ${winner} Output`);
  lines.push("");
  if (winStats.output) {
    lines.push(winStats.output);
  } else {
    lines.push("(no text output captured)");
  }
  lines.push("");

  // Loser's output summary (shorter)
  lines.push(`### Approach ${loser} Output (not adopted)`);
  lines.push("");
  if (loseStats.output) {
    // Truncate to ~2000 chars to avoid overwhelming the context
    const truncated = loseStats.output.length > 2000
      ? loseStats.output.slice(0, 2000) + "\n\n...(truncated)"
      : loseStats.output;
    lines.push(truncated);
  } else {
    lines.push("(no text output captured)");
  }
  lines.push("");

  // Diff summary
  if (winDiff.filesChanged > 0) {
    lines.push("### Diff Summary (Adopted)");
    lines.push(`${winDiff.filesChanged} files changed, +${winDiff.insertions} insertions, -${winDiff.deletions} deletions`);
    if (winDiff.changedFiles.length > 0) {
      lines.push(`Key files: ${winDiff.changedFiles.slice(0, 10).join(", ")}`);
    }
    lines.push("");
  }

  // Adoption status
  lines.push("### Adoption Status");
  if (merge.success) {
    lines.push(`Merged via ${merge.method}. No conflicts.`);
  } else {
    lines.push("Merge failed due to conflicts.");
    if (merge.conflictFiles.length > 0) {
      lines.push(`Conflicting files: ${merge.conflictFiles.join(", ")}`);
    }
    lines.push("Please resolve conflicts manually.");
  }
  lines.push("");

  // Stats table
  lines.push("### Session Stats");
  lines.push(`| Metric | A${winner === "A" ? " (winner)" : ""} | B${winner === "B" ? " (winner)" : ""} |`);
  lines.push("|--------|---|---|");
  lines.push(`| Status | ${statsA.error ? "error" : "done"} | ${statsB.error ? "error" : "done"} |`);
  lines.push(`| Turns | ${statsA.turns} | ${statsB.turns} |`);
  lines.push(`| Cost | $${statsA.cost.toFixed(2)} | $${statsB.cost.toFixed(2)} |`);
  lines.push(`| Duration | ${formatDuration(statsA.durationMs)} | ${formatDuration(statsB.durationMs)} |`);
  lines.push(`| Files changed | ${diffA.filesChanged} | ${diffB.filesChanged} |`);
  lines.push(`| Diff size | +${diffA.insertions}/-${diffA.deletions} | +${diffB.insertions}/-${diffB.deletions} |`);
  lines.push("");

  lines.push("### Context for Continuation");
  lines.push(`The winning session's code changes are ${merge.success ? "now merged into your branch" : "NOT merged due to conflicts"}. The full output above provides context for continuing the conversation.`);

  return lines.join("\n");
}
