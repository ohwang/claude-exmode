import { writeFileSync, readFileSync, unlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";

const PROMPT_A_PATH = "/tmp/claude-exmode-prompt-a.md";
const PROMPT_B_PATH = "/tmp/claude-exmode-prompt-b.md";

/**
 * Opens both prompts in nvim side-by-side for editing.
 * Blocks until nvim exits, then reads back the edited content.
 * Caller is responsible for managing alternate screen buffer and raw mode.
 */
export function editPrompts(prompts: {
  a: string;
  b: string;
}): { a: string; b: string } {
  // Write current prompts to temp files
  writeFileSync(PROMPT_A_PATH, prompts.a, "utf-8");
  writeFileSync(PROMPT_B_PATH, prompts.b, "utf-8");

  // Open nvim in vertical split mode
  const result = spawnSync("nvim", ["-O", PROMPT_A_PATH, PROMPT_B_PATH], {
    stdio: "inherit",
    shell: false,
  });

  // Read back edited prompts
  let a = prompts.a;
  let b = prompts.b;
  try {
    a = readFileSync(PROMPT_A_PATH, "utf-8");
  } catch {
    // Keep original on read failure
  }
  try {
    b = readFileSync(PROMPT_B_PATH, "utf-8");
  } catch {
    // Keep original on read failure
  }

  // Clean up temp files (best-effort)
  try { unlinkSync(PROMPT_A_PATH); } catch {}
  try { unlinkSync(PROMPT_B_PATH); } catch {}

  if (result.error) {
    // nvim not found or spawn failure — return originals
    return prompts;
  }

  return { a, b };
}
