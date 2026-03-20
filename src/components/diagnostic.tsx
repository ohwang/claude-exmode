import { execSync } from "node:child_process";
import { homedir } from "node:os";
import { Box, Text, useInput } from "ink";
import { useEffect, useState } from "react";
import { useTerminalSize } from "../hooks/use-terminal-size.js";
import type { MarkerFile } from "../marker/protocol.js";
import type { ClaudeSession } from "../util/discover-session.js";
import { log } from "../util/logger.js";

interface DiagnosticProps {
  marker: MarkerFile;
  discoveredSession: ClaudeSession | null;
  onClose: () => void;
}

function safeExec(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf-8", timeout: 3000 }).trim();
  } catch {
    return "(unavailable)";
  }
}

function buildDiagnosticLines(
  marker: MarkerFile,
  discoveredSession: ClaudeSession | null,
  width: number,
): string[] {
  const lines: string[] = [];
  const sep = "─".repeat(Math.min(width - 4, 60));

  // --- Process ---
  lines.push("PROCESS");
  lines.push(sep);
  lines.push(`  PID:           ${process.pid}`);
  lines.push(`  Node:          ${process.version}`);
  lines.push(`  Platform:      ${process.platform} ${process.arch}`);
  lines.push(`  CWD:           ${process.cwd()}`);
  lines.push(`  argv:          ${process.argv.join(" ")}`);
  lines.push(`  Uptime:        ${Math.floor(process.uptime())}s`);
  lines.push(`  Memory (RSS):  ${Math.round(process.memoryUsage().rss / 1024 / 1024)}MB`);
  lines.push(`  Log file:      ${log.path}`);
  lines.push("");

  // --- Discovered Parent Session (via PID walk) ---
  lines.push("PARENT SESSION (discovered via PID walk)");
  lines.push(sep);
  if (discoveredSession) {
    lines.push(`  Session ID:    ${discoveredSession.sessionId}`);
    lines.push(`  Claude PID:    ${discoveredSession.pid}`);
    lines.push(`  Working Dir:   ${discoveredSession.cwd}`);
    lines.push(`  Started At:    ${new Date(discoveredSession.startedAt).toISOString()}`);
  } else {
    lines.push("  (not found — no Claude Code ancestor in process tree)");
  }
  lines.push("");

  // --- Terminal ---
  lines.push("TERMINAL");
  lines.push(sep);
  lines.push(`  Columns:       ${process.stdout.columns ?? "(unknown)"}`);
  lines.push(`  Rows:          ${process.stdout.rows ?? "(unknown)"}`);
  lines.push(`  TERM:          ${process.env.TERM ?? "(not set)"}`);
  lines.push(`  COLORTERM:     ${process.env.COLORTERM ?? "(not set)"}`);
  lines.push(`  LANG:          ${process.env.LANG ?? "(not set)"}`);
  lines.push(`  isTTY:         ${process.stdout.isTTY ?? false}`);
  lines.push("");

  // --- Marker / Session ---
  lines.push("SESSION (from marker file)");
  lines.push(sep);
  lines.push(`  Version:       ${marker.version}`);
  lines.push(`  Created:       ${marker.created_at}`);
  lines.push(`  Session ID:    ${marker.parent_session_id}`);
  lines.push(`  Project dir:   ${marker.project_dir}`);
  lines.push(`  Branch:        ${marker.current_branch}`);
  lines.push(`  Uncommitted:   ${marker.has_uncommitted}`);
  if (marker.options) {
    lines.push(`  Options:`);
    for (const [k, v] of Object.entries(marker.options)) {
      lines.push(`    ${k}: ${JSON.stringify(v)}`);
    }
  }
  lines.push("");

  // --- Prompts ---
  lines.push("PROMPTS");
  lines.push(sep);
  lines.push(
    `  A (${marker.prompts.a.length} chars): ${marker.prompts.a.slice(0, 120)}${marker.prompts.a.length > 120 ? "..." : ""}`,
  );
  lines.push(
    `  B (${marker.prompts.b.length} chars): ${marker.prompts.b.slice(0, 120)}${marker.prompts.b.length > 120 ? "..." : ""}`,
  );
  lines.push("");

  // --- Git ---
  lines.push("GIT");
  lines.push(sep);
  lines.push(`  Branch:        ${safeExec("git branch --show-current")}`);
  lines.push(`  HEAD:          ${safeExec("git rev-parse --short HEAD")}`);
  lines.push(`  Status:        ${safeExec("git status --porcelain | head -5") || "(clean)"}`);
  lines.push(
    `  Worktrees:     ${safeExec("git worktree list --porcelain | grep '^worktree' | wc -l").trim()}`,
  );
  lines.push("");

  // --- Exmode-specific env vars ---
  lines.push("EXMODE ENV VARS");
  lines.push(sep);
  const exmodeVars = [
    "CLAUDE_EXMODE_SESSION_ID",
    "CLAUDE_EXMODE_PROJECT_DIR",
    "EDITOR",
    "CLAUDE_EXMODE_ORIGINAL_EDITOR",
  ];
  for (const name of exmodeVars) {
    lines.push(`  ${name}=${process.env[name] ?? "(not set)"}`);
  }
  lines.push("");

  // --- Shell env vars ---
  lines.push("SHELL ENV VARS");
  lines.push(sep);
  const shellVars = [
    "SHELL",
    "HOME",
    "USER",
    "PATH",
    "PWD",
    "OLDPWD",
    "TMPDIR",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
  ];
  for (const name of shellVars) {
    const val = process.env[name];
    if (val) {
      // Truncate long values like PATH
      const display = val.length > 80 ? `${val.slice(0, 77)}...` : val;
      lines.push(`  ${name}=${display}`);
    }
  }
  lines.push("");

  // --- All other environment variables ---
  lines.push("ALL ENV VARS");
  lines.push(sep);
  const envKeys = Object.keys(process.env).sort();
  const alreadyShown = new Set([...exmodeVars, ...shellVars]);
  for (const key of envKeys) {
    if (alreadyShown.has(key)) continue;
    const val = process.env[key] ?? "";
    const display = val.length > 80 ? `${val.slice(0, 77)}...` : val;
    lines.push(`  ${key}=${display}`);
  }
  lines.push("");

  // --- Paths ---
  lines.push("PATHS");
  lines.push(sep);
  lines.push(`  Home:          ${homedir()}`);
  lines.push(`  Exmode dir:    ~/.claude-exmode`);
  lines.push(`  Claude CLI:    ${safeExec("which claude")}`);
  lines.push(`  Node:          ${process.execPath}`);

  return lines;
}

export function Diagnostic({ marker, discoveredSession, onClose }: DiagnosticProps) {
  const { width, height: rows } = useTerminalSize();
  const viewportHeight = rows - 4; // title + border + bottom hint

  const content = buildDiagnosticLines(marker, discoveredSession, width);
  const [scroll, setScroll] = useState(0);
  const maxScroll = Math.max(0, content.length - viewportHeight);

  // Clamp scroll when viewport changes (e.g. on resize)
  useEffect(() => {
    setScroll((s) => Math.max(0, Math.min(s, maxScroll)));
  }, [maxScroll]);

  useInput((input, key) => {
    if (input === "D" || key.escape) {
      onClose();
      return;
    }
    // Use fresh maxScroll inside callback to avoid stale closure
    const clamp = (v: number) => Math.max(0, Math.min(v, maxScroll));
    if (input === "j" || key.downArrow) setScroll((s) => clamp(s + 3));
    if (input === "k" || key.upArrow) setScroll((s) => clamp(s - 3));
    if (input === "d") setScroll((s) => clamp(s + viewportHeight));
    if (input === "u") setScroll((s) => clamp(s - viewportHeight));
    if (input === "g") setScroll(0);
    if (input === "G") setScroll(maxScroll);
  });

  const visible = content.slice(scroll, scroll + viewportHeight);
  const scrollInfo =
    content.length > viewportHeight
      ? ` ${scroll + 1}-${Math.min(scroll + viewportHeight, content.length)}/${content.length}`
      : "";

  return (
    <Box flexDirection="column" flexGrow={1}>
      <Text bold color="yellow">
        Diagnostic{scrollInfo}
      </Text>
      <Box
        flexDirection="column"
        borderStyle="round"
        borderColor="yellow"
        flexGrow={1}
        overflow="hidden"
      >
        {visible.map((line, i) => (
          <Text key={i}>{line}</Text>
        ))}
      </Box>
      <Box>
        <Text dimColor>
          <Text bold>[D/Esc]</Text> Close <Text bold>[j/k]</Text> Scroll <Text bold>[d/u]</Text>{" "}
          Page <Text bold>[g/G]</Text> Top/Bottom
        </Text>
      </Box>
    </Box>
  );
}
