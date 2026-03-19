import { query, type Query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { log } from "../util/logger.js";

export interface ForkConfig {
  prompt: string;
  parentSessionId: string;
  projectDir: string;
  worktreePath: string;
  label: "A" | "B";
}

export interface SessionHandle {
  query: Query;
  label: "A" | "B";
}

/**
 * Launches a forked Claude Code session in the given worktree.
 * Returns the Query handle for streaming events and interruption.
 */
export function launchForkedSession(config: ForkConfig): SessionHandle {
  log.info(`launchForkedSession: label=${config.label}, projectDir=${config.projectDir}, worktree=${config.worktreePath}`);
  log.info(`launchForkedSession: resuming session ${config.parentSessionId}, forkSession=true`);
  log.debug(`launchForkedSession: prompt=${config.prompt.slice(0, 200)}...`);

  // cwd must be the original project dir so the session can be found.
  // The worktree is passed as additionalDirectories and referenced in the prompt.
  const wrappedPrompt = `IMPORTANT: You are working in a git worktree at ${config.worktreePath}. All file edits and commands must target that directory, not the main project directory.\n\n${config.prompt}`;

  const q = query({
    prompt: wrappedPrompt,
    options: {
      pathToClaudeCodeExecutable: "claude",
      resume: config.parentSessionId,
      forkSession: true,
      cwd: config.projectDir,
      additionalDirectories: [config.worktreePath],
      permissionMode: "bypassPermissions",
      includePartialMessages: true,
      stderr: (data: string) => {
        log.debug(`claude-stderr[${config.label}]: ${data.trimEnd()}`);
      },
    },
  });

  log.info(`launchForkedSession: query created for ${config.label}`);
  return { query: q, label: config.label };
}

export interface DisplayLine {
  text: string;
  style: "text" | "tool" | "summary" | "status";
}

/** Truncate a string to maxLen, appending "…" if truncated. */
function truncate(s: string, maxLen: number): string {
  return s.length > maxLen ? s.slice(0, maxLen - 1) + "…" : s;
}

/** Extract displayable lines from an SDKMessage, mimicking Claude Code's output style. */
export function extractDisplay(msg: SDKMessage): DisplayLine[] {
  const m = msg as any;

  // tool_use_summary — compact tool descriptions like Claude Code shows
  if (msg.type === "tool_use_summary") {
    // Summaries can be multi-line; take the first line only for the display
    const firstLine = (m.summary ?? "").split("\n")[0];
    return [{ text: truncate(firstLine, 200), style: "summary" }];
  }

  // Assistant message — only extract tool references.
  // Text blocks are skipped because includePartialMessages streams them
  // via stream_event deltas; emitting them again here would duplicate output.
  if (msg.type === "assistant") {
    const lines: DisplayLine[] = [];
    for (const block of msg.message.content) {
      if (block.type === "tool_use") {
        const toolName = block.name ?? "tool";
        lines.push({ text: `[${toolName}]`, style: "tool" });
      }
    }
    return lines;
  }

  // Streaming text deltas
  if (msg.type === "stream_event") {
    const event = (msg as any).event;
    if (
      event?.type === "content_block_delta" &&
      event.delta?.type === "text_delta"
    ) {
      return [{ text: event.delta.text, style: "text" }];
    }
  }

  // system messages
  if (msg.type === "system") {
    if (m.subtype === "init") {
      return [{ text: `Session started (model: ${m.model ?? "unknown"})`, style: "status" }];
    }
    // Mid-stream system messages (reconnection, config changes, etc.)
    if (m.message) {
      return [{ text: truncate(String(m.message), 200), style: "status" }];
    }
    if (m.subtype) {
      return [{ text: `[system: ${m.subtype}]`, style: "status" }];
    }
  }

  return [];
}

/** Check if a message is a result (session completed). */
export function isResult(
  msg: SDKMessage,
): msg is SDKMessage & { type: "result" } {
  return msg.type === "result";
}
