import { query, type Query } from "@anthropic-ai/claude-agent-sdk";
import { log } from "../util/logger.js";
import type { SessionStats } from "../components/session-stream.js";
import type { DiffStats } from "../git/diff.js";

export interface CombineConfig {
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

export interface CombineHandle {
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

function buildCombinePrompt(config: CombineConfig): string {
  const sections: string[] = [];

  sections.push(`You are combining the results of two parallel AI coding sessions that tackled the same task with different approaches. Both approaches produced useful work, and the user wants the best parts of both incorporated into the project.

Your job is to:
1. Read the changed files in both worktrees to understand what each approach did
2. Identify the strengths and complementary aspects of each approach
3. Apply the combined result to the MAIN PROJECT DIRECTORY (your current working directory: ${config.projectDir})
4. Resolve any conflicts or overlaps between the two approaches intelligently

IMPORTANT: You must write your changes to the main project directory (${config.projectDir}), NOT to either worktree. The worktrees are READ-ONLY references for you to inspect.`);

  sections.push(`## The Two Approaches

**Prompt A:**
${config.promptA}

**Prompt B:**
${config.promptB}`);

  sections.push(`## Execution Results

**Approach A:**
${formatStats("A", config.statsA, config.diffA)}

**Approach B:**
${formatStats("B", config.statsB, config.diffB)}`);

  sections.push(`## Worktree Locations

Read the code changes from each approach:
- **Approach A worktree:** ${config.worktreePathA}
- **Approach B worktree:** ${config.worktreePathB}

Read the actual files to understand what each approach changed.`);

  if (config.diffA.changedFiles.length > 0) {
    sections.push(`### Approach A changed files (read from ${config.worktreePathA}):
${config.diffA.changedFiles.map(f => `- ${f}`).join("\n")}`);
  }

  if (config.diffB.changedFiles.length > 0) {
    sections.push(`### Approach B changed files (read from ${config.worktreePathB}):
${config.diffB.changedFiles.map(f => `- ${f}`).join("\n")}`);
  }

  sections.push(`## Session Outputs

**Approach A session output:**
${config.statsA.output ? config.statsA.output.slice(0, 4000) : "(no output captured)"}

**Approach B session output:**
${config.statsB.output ? config.statsB.output.slice(0, 4000) : "(no output captured)"}`);

  sections.push(`## Instructions

1. Read all changed files in both worktrees
2. For files changed by only one approach: apply those changes to the main project
3. For files changed by both approaches: merge the changes intelligently, keeping the best of each
4. For new files created by either approach: copy them to the main project
5. After applying changes, briefly summarize what was combined and any decisions you made

Write all changes to ${config.projectDir}. Be thorough — the user expects a complete combined result.`);

  return sections.join("\n\n");
}

/**
 * Launches a session that combines the best parts of both approaches
 * into the main project directory.
 */
export function launchCombineSession(config: CombineConfig): CombineHandle {
  const prompt = buildCombinePrompt(config);
  log.info(`launchCombineSession: prompt length=${prompt.length}, worktreeA=${config.worktreePathA}, worktreeB=${config.worktreePathB}`);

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
        log.debug(`claude-stderr[combine]: ${data.trimEnd()}`);
      },
    },
  });

  log.info("launchCombineSession: query created");
  return { query: q };
}
