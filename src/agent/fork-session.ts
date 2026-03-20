import { launchSession, type SessionHandle } from "./session.js";

export type { SessionHandle };

export interface ForkConfig {
  prompt: string;
  parentSessionId: string;
  projectDir: string;
  worktreePath: string;
  label: "A" | "B";
}

/**
 * Launches a forked Claude Code session in the given worktree.
 * Returns the SessionHandle for streaming events and interruption.
 */
export function launchForkedSession(config: ForkConfig): SessionHandle {
  const wrappedPrompt = `IMPORTANT: You are working in a git worktree at ${config.worktreePath}. All file edits and commands must target that directory, not the main project directory.\n\n${config.prompt}`;

  return launchSession({
    prompt: wrappedPrompt,
    label: config.label,
    parentSessionId: config.parentSessionId,
    projectDir: config.projectDir,
    additionalDirectories: [config.worktreePath],
  });
}
