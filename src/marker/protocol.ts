import { readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { log } from "../util/logger.js";

export const MARKER_FILENAME = ".claude-exmode-active.json";

function markerPath(): string {
  return join(process.cwd(), MARKER_FILENAME);
}

const STALE_THRESHOLD_MS = 60 * 60 * 1000; // 1 hour

export interface MarkerFile {
  version: 1;
  created_at: string;
  parent_session_id: string;
  project_dir: string;
  current_branch: string;
  has_uncommitted: boolean;
  prompts: {
    a: string;
    b: string;
  };
  options?: {
    auto_approve?: boolean;
    test_command?: string;
    max_turns?: number;
    max_budget_usd?: number;
  };
}

export function readMarker(): MarkerFile | null {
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

  const marker = data as MarkerFile;

  if (marker.version !== 1) {
    log.warn(`readMarker: wrong version (${marker.version}), deleting`);
    deleteMarker();
    return null;
  }

  // Validate required fields
  if (
    typeof marker.parent_session_id !== "string" ||
    !marker.parent_session_id ||
    typeof marker.project_dir !== "string" ||
    !marker.project_dir
  ) {
    log.warn("readMarker: missing required fields (parent_session_id or project_dir), deleting");
    deleteMarker();
    return null;
  }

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

export function deleteMarker(): void {
  try {
    unlinkSync(markerPath());
  } catch {
    // Best-effort
  }
}
