/**
 * CLI entrypoint for testing the TUI without Claude Code.
 *
 * Usage:
 *   node dist/cli.mjs edit [file]        — Test single-file neovim editing
 *   node dist/cli.mjs zen-edit [file]    — Test centered zen-mode neovim editing
 *   node dist/cli.mjs review             — Test two-prompt review UI with dummy prompts
 *   node dist/cli.mjs review --prompts "prompt A" "prompt B"
 */

import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withFullScreen } from "fullscreen-ink";
import { Box, Text, useApp } from "ink";
import { NeovimEditor } from "neovim-ink";
import { runApp, runEditor } from "./app.js";
import { useTerminalSize } from "./hooks/use-terminal-size.js";
import type { MarkerFile } from "./marker/protocol.js";
import { log } from "./util/logger.js";

process.on("uncaughtException", (err) => {
  log.error(`UNCAUGHT: ${err.stack ?? err.message}`);
  process.exit(1);
});
process.on("unhandledRejection", (reason) => {
  log.error(`UNHANDLED REJECTION: ${reason}`);
  process.exit(1);
});

const args = process.argv.slice(2);
const command = args[0];

if (!command || command === "--help" || command === "-h") {
  console.log(`claude-exmode CLI (testing)

Usage:
  cli edit [file]                          Open embedded neovim editor
  cli review                               Two-prompt review with dummy prompts
  cli review --prompts "A prompt" "B prompt"  Custom prompts
`);
  process.exit(0);
}

if (command === "edit") {
  const file = args[1] || join(tmpdir(), "claude-exmode-test.md");
  if (!args[1]) {
    writeFileSync(
      file,
      "# Test prompt\n\nEdit this file to test the embedded neovim editor.\n",
      "utf-8",
    );
  }
  log.info(`CLI: edit mode — file=${file}`);
  await runEditor(file);
  console.log(`File saved at: ${file}`);
  process.exit(0);
}

if (command === "zen-edit") {
  const file = args[1] || join(tmpdir(), "claude-exmode-zen-test.md");
  if (!args[1]) {
    writeFileSync(
      file,
      "# Zen Mode Test\n\nThis editor should be centered at 75% of screen.\n",
      "utf-8",
    );
  }
  log.info(`CLI: zen-edit mode — file=${file}`);

  function ZenEditor({ filePath }: { filePath: string }) {
    const { exit } = useApp();
    const { width, height } = useTerminalSize();

    const borderOverhead = 2;
    const editorWidth = Math.floor(width * 0.75);
    const editorHeight = Math.floor(height * 0.75);
    const outerWidth = editorWidth + borderOverhead;
    const outerHeight = editorHeight + borderOverhead;
    const padTop = Math.max(0, Math.floor((height - outerHeight - 1) / 2));
    const padLeft = Math.max(0, Math.floor((width - outerWidth) / 2));

    return (
      <Box width={width} height={height} flexDirection="column">
        <Box height={padTop} />
        <Box>
          <Box width={padLeft} />
          <Box flexDirection="column">
            <Box height={1}>
              <Text bold color="cyan">
                Zen Mode Editor
              </Text>
              <Text dimColor> — :wq to save, :q! to cancel</Text>
            </Box>
            <Box
              borderStyle="round"
              borderColor="cyan"
              flexDirection="column"
              width={outerWidth}
              height={outerHeight}
            >
              <NeovimEditor
                width={editorWidth}
                height={editorHeight}
                config={{
                  file: filePath,
                  showChrome: false,
                  nvimArgs: ["--clean"],
                  onExit: () => exit(),
                }}
              />
            </Box>
          </Box>
        </Box>
      </Box>
    );
  }

  const ink = withFullScreen(<ZenEditor filePath={file} />);
  await ink.start();
  await ink.waitUntilExit();
  console.log(`File saved at: ${file}`);
  process.exit(0);
}

if (command === "review") {
  let promptA =
    "Refactor the auth module to use a middleware pattern with Express-style next() chaining.";
  let promptB = "Rewrite the auth module from scratch using decorators and a class-based approach.";

  const promptsIdx = args.indexOf("--prompts");
  if (promptsIdx !== -1) {
    promptA = args[promptsIdx + 1] || promptA;
    promptB = args[promptsIdx + 2] || promptB;
  }

  const marker: MarkerFile = {
    version: 1,
    created_at: new Date().toISOString(),
    parent_session_id: "test-session-00000000",
    project_dir: process.cwd(),
    current_branch: "main",
    has_uncommitted: false,
    prompts: { a: promptA, b: promptB },
  };

  log.info(
    `CLI: review mode — promptA="${promptA.slice(0, 60)}...", promptB="${promptB.slice(0, 60)}..."`,
  );
  const summary = await runApp(marker);

  if (summary) {
    console.log("\n--- Summary ---");
    console.log(summary);
  } else {
    console.log("\n(aborted)");
  }
  process.exit(0);
}

console.error(`Unknown command: ${command}`);
process.exit(1);
