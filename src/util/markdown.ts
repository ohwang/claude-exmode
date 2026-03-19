import { Marked } from "marked";
// @ts-expect-error — marked-terminal has no type declarations
import { markedTerminal } from "marked-terminal";

const MAX_CACHE_SIZE = 5;
const markedCache = new Map<number, Marked>();

function getMarked(width: number): Marked {
  let md = markedCache.get(width);
  if (md) {
    // Move to end for LRU ordering
    markedCache.delete(width);
    markedCache.set(width, md);
    return md;
  }

  const config = markedTerminal({ width, reflowText: true, tab: 2 });
  // Patch marked-terminal bug: its `text` renderer uses raw `.text` instead of
  // parsing inline tokens, so bold/italic/code inside tight list items is raw.
  const origText = config.renderer.text;
  config.renderer.text = function (
    this: { parser: { parseInline: (t: unknown[]) => string } },
    token: string | { text: string; tokens?: unknown[] },
  ) {
    if (typeof token === "object" && token.tokens) {
      const rendered = this.parser.parseInline(token.tokens);
      return origText.call(this, rendered);
    }
    return origText.call(this, token);
  };
  md = new Marked(config);

  // Evict oldest entry if cache is full
  if (markedCache.size >= MAX_CACHE_SIZE) {
    const oldest = markedCache.keys().next().value;
    if (oldest !== undefined) markedCache.delete(oldest);
  }

  markedCache.set(width, md);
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
