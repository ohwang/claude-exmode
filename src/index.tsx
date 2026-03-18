import { writeFileSync } from "node:fs";
import { cleanupOrphanedWorktrees } from "./util/cleanup.js";
import { readMarker, deleteMarker } from "./marker/protocol.js";
import { runApp, runNoMarker } from "./app.js";

// Best-effort cleanup of orphaned worktrees from previous crashed runs
cleanupOrphanedWorktrees();

// Get temp file path from argv (Claude Code passes it as the first argument)
const tempFile = process.argv[2];
if (!tempFile) {
  console.error("Usage: claude-exmode <temp-file>");
  process.exit(1);
}

// Check for marker file
const marker = readMarker();

if (!marker) {
  // No marker — show message and wait for keypress
  await runNoMarker();
  process.exit(0);
} else {
  // Fork mode: marker exists — delete it to prevent double-invocation
  deleteMarker();

  // Run the fullscreen TUI
  const summary = await runApp(marker);

  // Write summary to temp file for Claude Code to read back
  writeFileSync(tempFile, summary, "utf-8");

  process.exit(0);
}
