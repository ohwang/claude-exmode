import { Marked } from "marked";
// @ts-expect-error — marked-terminal has no type declarations
import { markedTerminal } from "marked-terminal";

const markedCache = new Map<number, Marked>();

function getMarked(width: number): Marked {
  let md = markedCache.get(width);
  if (!md) {
    md = new Marked(markedTerminal({ width, reflowText: true, tab: 2 }));
    markedCache.set(width, md);
  }
  return md;
}

/**
 * Render a markdown string to ANSI-formatted terminal text.
 * Returns a string with embedded ANSI codes suitable for Ink's <Text>.
 */
export function renderMarkdown(text: string, width: number): string {
  const md = getMarked(width);
  const result = md.parse(text) as string;
  return result.trimEnd();
}

/** Clear the Marked instance cache (for testing). */
export function clearMarkedCache(): void {
  markedCache.clear();
}

/** Get the number of cached Marked instances (for testing). */
export function markedCacheSize(): number {
  return markedCache.size;
}
