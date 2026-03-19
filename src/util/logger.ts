import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const LOG_DIR = join(homedir(), ".claude-exmode", "logs");
const LOG_FILE = join(LOG_DIR, "exmode.log");

// Ensure log directory exists on module load
try {
  mkdirSync(LOG_DIR, { recursive: true });
} catch {}

function write(level: string, msg: string): void {
  try {
    const ts = new Date().toISOString();
    appendFileSync(LOG_FILE, `[${ts}] [${level}] ${msg}\n`);
  } catch {}
}

export const log = {
  info: (msg: string) => write("INFO", msg),
  warn: (msg: string) => write("WARN", msg),
  error: (msg: string) => write("ERROR", msg),
  debug: (msg: string) => write("DEBUG", msg),

  /** Log the full path so the user knows where to look. */
  get path(): string {
    return LOG_FILE;
  },
};
