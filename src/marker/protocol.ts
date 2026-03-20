import { readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { log } from "../util/logger.js";

export const MARKER_FILENAME = ".claude-exmode-active.json";

function markerPath(): string {
  return join(process.cwd(), MARKER_FILENAME);
}

const STALE_THRESHOLD_MS = 60 * 60 * 1000; // 1 hour

/**
 * Raw marker file as written to disk by the skill.
 * Minimal — just prompts and timestamp. The binary resolves session/project/branch via PID walk.
 */
export interface RawMarkerFile {
  created_at: string;
  prompts: { a: string; b: string };
  options?: MarkerOptions;
}

export interface MarkerOptions {
  auto_approve?: boolean;
  test_command?: string;
  max_turns?: number;
  max_budget_usd?: number;
}

/**
 * Resolved marker — the internal type used throughout the app.
 * Session fields are populated by index.tsx from the discovered parent session (PID walk).
 */
export interface MarkerFile {
  created_at: string;
  parent_session_id: string;
  project_dir: string;
  current_branch: string;
  prompts: {
    a: string;
    b: string;
  };
  options?: MarkerOptions;
}

/**
 * Read and validate the raw marker file from disk.
 * Returns a partial marker — caller must resolve session fields before use.
 */
export function readMarker(): RawMarkerFile | null {
  const path = markerPath();
  log.debug(`readMarker: looking at ${path}`);

  let raw: string;
  try {
    raw = readFileSync(path, "utf-8");
  } catch {
    log.debug("readMarker: file not found");
    return null;
  }

  log.debug(`readMarker: file found, ${raw.length} bytes`);

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    log.warn(`readMarker: invalid JSON, deleting — ${e}`);
    deleteMarker();
    return null;
  }

  const marker = data as RawMarkerFile;

  // Validate prompts are non-empty strings
  if (
    !marker.prompts ||
    typeof marker.prompts.a !== "string" ||
    !marker.prompts.a.trim() ||
    typeof marker.prompts.b !== "string" ||
    !marker.prompts.b.trim()
  ) {
    log.warn("readMarker: prompts must be non-empty strings, deleting");
    deleteMarker();
    return null;
  }

  const createdAt = new Date(marker.created_at).getTime();
  if (Number.isNaN(createdAt) || Date.now() - createdAt > STALE_THRESHOLD_MS) {
    log.warn(`readMarker: stale or bad timestamp (${marker.created_at}), deleting`);
    deleteMarker();
    return null;
  }

  log.debug("readMarker: valid marker found");
  return marker;
}

/**
 * Resolve a raw marker into a full MarkerFile by filling in session fields
 * discovered via PID walk.
 */
export function resolveMarker(
  raw: RawMarkerFile,
  sessionId: string,
  projectDir: string,
  currentBranch: string,
): MarkerFile {
  return {
    created_at: raw.created_at,
    parent_session_id: sessionId,
    project_dir: projectDir,
    current_branch: currentBranch,
    prompts: raw.prompts,
    options: raw.options,
  };
}

export function deleteMarker(): void {
  try {
    unlinkSync(markerPath());
  } catch {
    // Best-effort
  }
}
