import { query, type Query } from "@anthropic-ai/claude-agent-sdk";
import { log } from "../util/logger.js";
import type { SessionStats } from "../components/session-stream.js";
import type { DiffStats } from "../git/diff.js";

export interface JudgeConfig {
  parentSessionId: string;
  projectDir: string;
  promptA: string;
  promptB: string;
  statsA: SessionStats;
  statsB: SessionStats;
  diffA: DiffStats;
  diffB: DiffStats;
  worktreePathA: string;
  worktreePathB: string;
}

export interface JudgeHandle {
  query: Query;
}

function formatStats(label: string, stats: SessionStats, diff: DiffStats): string {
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

function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
}

function buildJudgePrompt(config: JudgeConfig): string {
  const sections: string[] = [];

  sections.push(`You are acting as a judge in a fork-and-compare experiment. Two AI coding sessions were given different approaches to the same task and worked in parallel git worktrees. Your job is to review both approaches and provide a clear, informed recommendation on which one should be adopted.`);

  sections.push(`## The Two Approaches

**Approach A prompt:**
${config.promptA}

**Approach B prompt:**
${config.promptB}`);

  sections.push(`## Execution Results

**Approach A:**
${formatStats("A", config.statsA, config.diffA)}

**Approach B:**
${formatStats("B", config.statsB, config.diffB)}`);

  sections.push(`## Worktree Locations

The code for each approach is available for you to inspect:
- **Approach A worktree:** ${config.worktreePathA}
- **Approach B worktree:** ${config.worktreePathB}

You can and SHOULD read the actual changed files to make an informed comparison. Use the file paths above to inspect the code.`);

  if (config.diffA.changedFiles.length > 0) {
    sections.push(`### Approach A changed files (read these from ${config.worktreePathA}):
${config.diffA.changedFiles.map(f => `- ${f}`).join("\n")}`);
  }

  if (config.diffB.changedFiles.length > 0) {
    sections.push(`### Approach B changed files (read these from ${config.worktreePathB}):
${config.diffB.changedFiles.map(f => `- ${f}`).join("\n")}`);
  }

  sections.push(`## Session Outputs

**Approach A session output:**
${config.statsA.output ? config.statsA.output.slice(0, 4000) : "(no output captured)"}

**Approach B session output:**
${config.statsB.output ? config.statsB.output.slice(0, 4000) : "(no output captured)"}`);

  sections.push(`## Your Task

1. Read the changed files in both worktrees to understand what each approach actually did
2. Evaluate code quality, correctness, completeness, and maintainability
3. Consider the trade-offs: diff size, complexity, test coverage, edge cases
4. Provide a clear recommendation: **"RECOMMENDATION: A"** or **"RECOMMENDATION: B"** (on its own line)
5. Explain your reasoning concisely

Be direct and decisive. The user is waiting to pick a winner.`);

  return sections.join("\n\n");
}

/**
 * Launches a judge session that reviews both approaches and provides a recommendation.
 */
export function launchJudgeSession(config: JudgeConfig): JudgeHandle {
  const prompt = buildJudgePrompt(config);
  log.info(`launchJudgeSession: prompt length=${prompt.length}, worktreeA=${config.worktreePathA}, worktreeB=${config.worktreePathB}`);

  const q = query({
    prompt,
    options: {
      pathToClaudeCodeExecutable: "claude",
      resume: config.parentSessionId,
      forkSession: true,
      cwd: config.projectDir,
      additionalDirectories: [config.worktreePathA, config.worktreePathB],
      permissionMode: "bypassPermissions",
      includePartialMessages: true,
      stderr: (data: string) => {
        log.debug(`claude-stderr[judge]: ${data.trimEnd()}`);
      },
    },
  });

  log.info("launchJudgeSession: query created");
  return { query: q };
}
