import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";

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
  let raw: string;
  try {
    raw = readFileSync(markerPath(), "utf-8");
  } catch {
    return null;
  }

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    deleteMarker();
    return null;
  }

  const marker = data as MarkerFile;

  if (marker.version !== 1) {
    deleteMarker();
    return null;
  }

  const createdAt = new Date(marker.created_at).getTime();
  if (Number.isNaN(createdAt) || Date.now() - createdAt > STALE_THRESHOLD_MS) {
    deleteMarker();
    return null;
  }

  return marker;
}

export function writeMarker(marker: MarkerFile): void {
  writeFileSync(markerPath(), JSON.stringify(marker, null, 2), "utf-8");
}

export function deleteMarker(): void {
  try {
    unlinkSync(markerPath());
  } catch {
    // Best-effort
  }
}
