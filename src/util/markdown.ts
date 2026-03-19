import { Marked } from "marked";
// @ts-expect-error — marked-terminal has no type declarations
import { markedTerminal } from "marked-terminal";

/**
 * Render a markdown string to ANSI-formatted terminal text.
 * Returns a string with embedded ANSI codes suitable for Ink's <Text>.
 */
export function renderMarkdown(text: string, width: number): string {
  const md = new Marked(
    markedTerminal({
      width,
      reflowText: true,
      tab: 2,
    }),
  );
  const result = md.parse(text) as string;
  // Trim trailing whitespace/newlines from the rendered output
  return result.trimEnd();
}
