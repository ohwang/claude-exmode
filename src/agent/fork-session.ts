import { query, type Query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";

export interface ForkConfig {
  prompt: string;
  parentSessionId: string;
  cwd: string;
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
  const q = query({
    prompt: config.prompt,
    options: {
      resume: config.parentSessionId,
      forkSession: true,
      cwd: config.cwd,
      permissionMode: "bypassPermissions",
      includePartialMessages: true,
    },
  });

  return { query: q, label: config.label };
}

/** Extract displayable text from an SDKMessage. */
export function extractText(msg: SDKMessage): string | null {
  if (msg.type === "assistant") {
    const texts: string[] = [];
    for (const block of msg.message.content) {
      if (block.type === "text") {
        texts.push(block.text);
      } else if (block.type === "tool_use") {
        texts.push(`[tool: ${block.name}]`);
      }
    }
    return texts.join("\n") || null;
  }

  if (msg.type === "stream_event") {
    const event = msg.event;
    if (
      event.type === "content_block_delta" &&
      event.delta.type === "text_delta"
    ) {
      return event.delta.text;
    }
  }

  return null;
}

/** Check if a message is a result (session completed). */
export function isResult(
  msg: SDKMessage,
): msg is SDKMessage & { type: "result" } {
  return msg.type === "result";
}
