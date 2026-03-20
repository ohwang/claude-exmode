/**
 * Built-in judge evaluation templates.
 *
 * Each template provides a different lens for comparing two approaches.
 * The `prompt` text fully replaces the "Your Task" section in the judge prompt.
 */

export interface JudgeCriteria {
  id: string;
  name: string;
  description: string;
  prompt: string;
}

export const JUDGE_TEMPLATES: JudgeCriteria[] = [
  {
    id: "quality",
    name: "Quality Showdown",
    description: "Best overall code quality wins",
    prompt: `## Your Task

1. Read the changed files in both worktrees to understand what each approach actually did
2. Evaluate code quality, correctness, completeness, and maintainability
3. Consider the trade-offs: diff size, complexity, test coverage, edge cases
4. Provide a clear recommendation: **"RECOMMENDATION: A"** or **"RECOMMENDATION: B"** (on its own line)
5. Explain your reasoning concisely

Be direct and decisive. The user is waiting to pick a winner.`,
  },
  {
    id: "angles",
    name: "Explore Angles",
    description: "Critique different approaches on their own merits",
    prompt: `## Your Task

These two approaches may take fundamentally different angles on the problem. Do NOT simply pick the "better" one — understand what each approach uniquely brings to the table.

1. Read the changed files in both worktrees carefully
2. For each approach, identify its strategy: what angle does it take? What trade-offs does it make? What does it unlock that the other doesn't?
3. Assess where each approach shines and where it falls short
4. Consider which approach is more creative, insightful, or opens up better future possibilities
5. Provide a clear recommendation: **"RECOMMENDATION: A"** or **"RECOMMENDATION: B"** (on its own line)
6. Explain what each approach does well and why you favor your recommendation

Value originality and strategic thinking, not just conventional code quality metrics.`,
  },
  {
    id: "stability",
    name: "Stability First",
    description: "Prioritize reliability and robustness over features",
    prompt: `## Your Task

Evaluate both approaches with a strong bias toward reliability and robustness. Feature count matters less than confidence that the code works correctly under real-world conditions.

1. Read the changed files in both worktrees
2. Check error handling: does the code handle edge cases, invalid inputs, and failure modes gracefully?
3. Look for defensive coding: null checks, boundary conditions, type safety, resource cleanup
4. Assess test coverage: which approach has better tests, or is more testable?
5. Consider simplicity: simpler code is more reliable — penalize unnecessary complexity and cleverness
6. Provide a clear recommendation: **"RECOMMENDATION: A"** or **"RECOMMENDATION: B"** (on its own line)
7. Explain your reasoning, emphasizing reliability concerns

When in doubt, prefer the approach that is less likely to break in production.`,
  },
];

/** Get the default template (Quality Showdown). */
export function getDefaultCriteria(): JudgeCriteria {
  return JUDGE_TEMPLATES[0];
}
