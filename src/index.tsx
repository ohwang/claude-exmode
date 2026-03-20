import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { runApp, runEditor } from "./app.js";
import { deleteMarker, readMarker, resolveMarker } from "./marker/protocol.js";
import { cleanupOrphanedWorktrees } from "./util/cleanup.js";
import { discoverParentSession } from "./util/discover-session.js";
import { log } from "./util/logger.js";
import { runAllCleanups } from "./util/signal-cleanup.js";

// Catch any unhandled errors
process.on("uncaughtException", (err) => {
  log.error(`UNCAUGHT: ${err.stack ?? err.message}`);
  runAllCleanups();
  process.exit(1);
});
process.on("unhandledRejection", (reason) => {
  log.error(`UNHANDLED REJECTION: ${reason}`);
  runAllCleanups();
  process.exit(1);
});

// Clean up worktrees and temp commits on termination signals
process.on("SIGINT", () => {
  log.info("Received SIGINT — running cleanup");
  runAllCleanups();
  process.exit(130);
});
process.on("SIGTERM", () => {
  log.info("Received SIGTERM — running cleanup");
  runAllCleanups();
  process.exit(143);
});

log.info("--- session start ---");
log.info(`argv: ${process.argv.join(" ")}`);
log.info(`cwd: ${process.cwd()}`);
log.info(`EDITOR: ${process.env.EDITOR ?? "(not set)"}`);

// Discover parent Claude Code session via PID walk
const discoveredSession = discoverParentSession();
if (discoveredSession) {
  log.info(
    `Discovered parent session: ${discoveredSession.sessionId} (pid=${discoveredSession.pid}, cwd=${discoveredSession.cwd})`,
  );
} else {
  log.info("No parent Claude Code session discovered via PID walk");
}

// Best-effort cleanup of orphaned worktrees from previous crashed runs
cleanupOrphanedWorktrees();

// Get temp file path from argv (Claude Code passes it as the first argument)
const tempFile = process.argv[2];
if (!tempFile) {
  log.error("No temp file argument provided");
  console.error("Usage: claude-exmode <temp-file>");
  process.exit(1);
}

// Check for marker file
const rawMarker = readMarker();

if (!rawMarker) {
  // No marker — open embedded neovim to edit the prompt file
  log.info(`No marker file found — opening neovim editor for ${tempFile}`);
  await runEditor(tempFile);
  process.exit(0);
} else {
  deleteMarker();

  // Resolve session fields from discovered parent session
  if (!discoveredSession) {
    log.error("No parent session discovered via PID walk");
    console.error(
      "Error: Could not discover parent Claude Code session. Is this running inside Claude Code?",
    );
    process.exit(1);
  }

  const { sessionId, cwd: projectDir } = discoveredSession;
  let currentBranch: string;
  try {
    currentBranch = execFileSync("git", ["branch", "--show-current"], {
      cwd: projectDir,
      encoding: "utf-8",
      timeout: 3000,
    }).trim();
  } catch {
    currentBranch = "(unknown)";
  }

  const marker = resolveMarker(rawMarker, sessionId, projectDir, currentBranch);
  log.info(
    `Resolved marker — session=${marker.parent_session_id}, branch=${marker.current_branch}`,
  );
  log.info(`Prompt A: ${marker.prompts.a.slice(0, 100)}...`);
  log.info(`Prompt B: ${marker.prompts.b.slice(0, 100)}...`);

  try {
    const summary = await runApp(marker, discoveredSession);
    log.info(`App exited — summary length: ${summary.length}`);
    writeFileSync(tempFile, summary, "utf-8");
    process.exit(0);
  } catch (err: any) {
    log.error(`APP ERROR: ${err.stack ?? err.message ?? err}`);
    process.exit(1);
  }
}
