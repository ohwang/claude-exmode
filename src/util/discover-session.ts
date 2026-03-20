import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { log } from "./logger.js";

export interface ClaudeSession {
  pid: number;
  sessionId: string;
  cwd: string;
  startedAt: number;
}

const SESSIONS_DIR = join(homedir(), ".claude", "sessions");

/**
 * Walk the process tree from the current PID upward, checking each ancestor
 * for a matching Claude Code session file in ~/.claude/sessions/<pid>.json.
 * Returns the first match found (closest ancestor), or null.
 */
export function discoverParentSession(): ClaudeSession | null {
  let pid: number;
  try {
    pid = getParentPid(process.pid);
  } catch {
    log.debug("discoverParentSession: failed to get initial PPID");
    return null;
  }

  // Walk up to 20 levels (more than enough to find Claude Code)
  for (let depth = 0; depth < 20 && pid > 1; depth++) {
    const sessionFile = join(SESSIONS_DIR, `${pid}.json`);
    try {
      const raw = readFileSync(sessionFile, "utf-8");
      const data = JSON.parse(raw) as ClaudeSession;
      if (data.sessionId && data.cwd) {
        log.info(
          `discoverParentSession: found at depth ${depth}, pid=${pid}, session=${data.sessionId}`,
        );
        return data;
      }
    } catch {
      // No session file for this PID — keep walking
    }

    try {
      pid = getParentPid(pid);
    } catch {
      break;
    }
  }

  log.debug("discoverParentSession: no Claude Code ancestor found");
  return null;
}

function getParentPid(pid: number): number {
  const raw = execSync(`ps -o ppid= -p ${pid}`, {
    encoding: "utf-8",
    timeout: 2000,
  }).trim();
  const ppid = Number.parseInt(raw, 10);
  if (Number.isNaN(ppid) || ppid <= 0) {
    throw new Error(`Invalid PPID: ${raw}`);
  }
  return ppid;
}
