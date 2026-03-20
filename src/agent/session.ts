import { type Query, query } from "@anthropic-ai/claude-agent-sdk";
import { log } from "../util/logger.js";

export interface SessionHandle {
  query: Query;
  label: string;
}

export interface LaunchSessionConfig {
  prompt: string;
  label: string;
  parentSessionId: string;
  projectDir: string;
  additionalDirectories: string[];
}

/**
 * Launches a forked Claude Code session with the standard options.
 * This is the single source of truth for query() invocation — all session
 * types (fork A/B, judge, combine) go through here.
 */
export function launchSession(config: LaunchSessionConfig): SessionHandle {
  log.info(
    `launchSession[${config.label}]: projectDir=${config.projectDir}, dirs=${config.additionalDirectories.join(",")}`,
  );
  log.info(
    `launchSession[${config.label}]: resuming session ${config.parentSessionId}, forkSession=true`,
  );
  log.debug(`launchSession[${config.label}]: prompt=${config.prompt.slice(0, 200)}...`);

  const q = query({
    prompt: config.prompt,
    options: {
      pathToClaudeCodeExecutable: "claude",
      resume: config.parentSessionId,
      forkSession: true,
      cwd: config.projectDir,
      additionalDirectories: config.additionalDirectories,
      permissionMode: "bypassPermissions",
      includePartialMessages: true,
      stderr: (data: string) => {
        log.debug(`claude-stderr[${config.label}]: ${data.trimEnd()}`);
      },
    },
  });

  log.info(`launchSession[${config.label}]: query created`);
  return { query: q, label: config.label };
}
