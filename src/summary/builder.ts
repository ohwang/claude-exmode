import type { JudgeResult } from "../components/judge-view.js";
import type { SessionStats } from "../components/session-stream.js";
import type { DiffStats } from "../git/diff.js";
import type { MergeResult } from "../git/merge.js";
import type { StreamStats } from "../hooks/use-stream-consumer.js";
import { formatDuration } from "../util/format.js";

interface BuildSummaryInput {
  winner: "A" | "B" | "combine";
  statsA: SessionStats;
  statsB: SessionStats;
  diffA: DiffStats;
  diffB: DiffStats;
  merge: MergeResult;
  promptA: string;
  promptB: string;
  judgeResult?: JudgeResult | null;
  /** Set when winner is "combine" */
  combineStats?: StreamStats | null;
}

export function buildSummary(input: BuildSummaryInput): string {
  if (input.winner === "combine") {
    return buildCombineSummary(input);
  }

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

  if (winStats.error) {
    lines.push(`> **Note:** The winning session encountered an error: ${winStats.error}`);
    lines.push("> Review the merged changes carefully.");
    lines.push("");
  }
  if (loseStats.error) {
    lines.push(`> Approach ${loser} errored: ${loseStats.error}`);
    lines.push("");
  }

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
    const truncated =
      loseStats.output.length > 2000
        ? `${loseStats.output.slice(0, 2000)}\n\n...(truncated)`
        : loseStats.output;
    lines.push(truncated);
  } else {
    lines.push("(no text output captured)");
  }
  lines.push("");

  // Diff summary
  if (winDiff.filesChanged > 0) {
    lines.push("### Diff Summary (Adopted)");
    let diffLine = `${winDiff.filesChanged} files changed, +${winDiff.insertions} insertions, -${winDiff.deletions} deletions`;
    if (winDiff.untrackedFiles.length > 0) {
      diffLine += ` (${winDiff.untrackedFiles.length} new untracked files copied)`;
    }
    lines.push(diffLine);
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
  lines.push(
    `| Metric | A${winner === "A" ? " (winner)" : ""} | B${winner === "B" ? " (winner)" : ""} |`,
  );
  lines.push("|--------|---|---|");
  lines.push(
    `| Status | ${statsA.error ? "error" : "done"} | ${statsB.error ? "error" : "done"} |`,
  );
  lines.push(`| Turns | ${statsA.turns} | ${statsB.turns} |`);
  lines.push(`| Cost | $${statsA.cost.toFixed(2)} | $${statsB.cost.toFixed(2)} |`);
  lines.push(
    `| Duration | ${formatDuration(statsA.durationMs)} | ${formatDuration(statsB.durationMs)} |`,
  );
  lines.push(`| Files changed | ${diffA.filesChanged} | ${diffB.filesChanged} |`);
  lines.push(
    `| Diff size | +${diffA.insertions}/-${diffA.deletions} | +${diffB.insertions}/-${diffB.deletions} |`,
  );
  lines.push("");

  // AI Judge analysis (if used)
  if (input.judgeResult?.reasoning) {
    lines.push("### AI Judge Analysis");
    if (input.judgeResult.recommendation) {
      lines.push(`**Judge recommended: Approach ${input.judgeResult.recommendation}**`);
      lines.push("");
    }
    // Truncate judge reasoning to avoid overwhelming context
    const reasoning =
      input.judgeResult.reasoning.length > 3000
        ? `${input.judgeResult.reasoning.slice(0, 3000)}\n\n...(truncated)`
        : input.judgeResult.reasoning;
    lines.push(reasoning);
    lines.push("");
  }

  lines.push("### Context for Continuation");
  lines.push(
    `The winning session's code changes are ${merge.success ? "now merged into your branch" : "NOT merged due to conflicts"}. The full output above provides context for continuing the conversation.`,
  );

  return lines.join("\n");
}

function buildCombineSummary(input: BuildSummaryInput): string {
  const { statsA, statsB, diffA, diffB, combineStats } = input;

  const lines: string[] = [
    "## Fork-and-Compare Result",
    "",
    "**Combined: Best of A + B** — A separate session merged the strengths of both approaches into the working tree.",
    "",
  ];

  // Combine session output — the main context
  if (combineStats?.output) {
    lines.push("### Combine Session Output");
    lines.push("");
    lines.push(combineStats.output);
    lines.push("");
  }

  // Both approaches' outputs (truncated)
  lines.push("### Approach A Output");
  lines.push("");
  if (statsA.output) {
    const truncated =
      statsA.output.length > 2000
        ? `${statsA.output.slice(0, 2000)}\n\n...(truncated)`
        : statsA.output;
    lines.push(truncated);
  } else {
    lines.push("(no text output captured)");
  }
  lines.push("");

  lines.push("### Approach B Output");
  lines.push("");
  if (statsB.output) {
    const truncated =
      statsB.output.length > 2000
        ? `${statsB.output.slice(0, 2000)}\n\n...(truncated)`
        : statsB.output;
    lines.push(truncated);
  } else {
    lines.push("(no text output captured)");
  }
  lines.push("");

  // Stats table — three columns
  lines.push("### Session Stats");
  lines.push("| Metric | A | B | Combine |");
  lines.push("|--------|---|---|---------|");
  lines.push(
    `| Status | ${statsA.error ? "error" : "done"} | ${statsB.error ? "error" : "done"} | ${combineStats?.error ? "error" : "done"} |`,
  );
  lines.push(`| Turns | ${statsA.turns} | ${statsB.turns} | ${combineStats?.turns ?? "—"} |`);
  lines.push(
    `| Cost | $${statsA.cost.toFixed(2)} | $${statsB.cost.toFixed(2)} | $${combineStats?.cost.toFixed(2) ?? "—"} |`,
  );
  lines.push(
    `| Duration | ${formatDuration(statsA.durationMs)} | ${formatDuration(statsB.durationMs)} | ${combineStats ? formatDuration(combineStats.durationMs) : "—"} |`,
  );
  lines.push(`| Files changed | ${diffA.filesChanged} | ${diffB.filesChanged} | — |`);
  lines.push(
    `| Diff size | +${diffA.insertions}/-${diffA.deletions} | +${diffB.insertions}/-${diffB.deletions} | — |`,
  );
  lines.push("");

  lines.push("### Context for Continuation");
  lines.push(
    "The combined changes from both approaches have been applied to your working tree. The combine session's output above explains what was merged and any decisions made.",
  );

  return lines.join("\n");
}
