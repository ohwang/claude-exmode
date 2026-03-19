/**
 * ANSI escape sequence utilities — shared across rendering components.
 *
 * Handles CSI sequences (e.g. \x1b[31m, \x1b[38;2;255;0;0m), OSC sequences
 * (e.g. \x1b]8;;url\x1b\\), and other common escape forms.
 */

// Matches:
//  - CSI sequences: \x1b[ ... <letter>     (e.g. \x1b[31m, \x1b[2J, \x1b[1A)
//  - OSC sequences: \x1b] ... (ST|BEL)     (e.g. hyperlinks)
//  - Two-char escapes: \x1b followed by one char in [()#=]  (rare, e.g. \x1b(B)
// eslint-disable-next-line no-control-regex
const ANSI_FULL_RE = /\x1b(?:\[[0-9;?]*[a-zA-Z]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[()#=][A-Z0-9]?)/g;

/** Strip ALL ANSI escape sequences from a string. */
export function stripAnsi(s: string): string {
  return s.replace(ANSI_FULL_RE, "");
}

/** Return the visible (non-escape) character count of a string. */
export function visibleLength(s: string): number {
  return stripAnsi(s).length;
}

/**
 * Truncate a string to `maxVisible` visible characters while preserving ANSI
 * escape sequences. Appends a reset + "…" if truncation occurs.
 *
 * Handles CSI sequences (\x1b[...X) and OSC sequences (\x1b]...ST).
 */
export function truncateAnsi(s: string, maxVisible: number): string {
  let visible = 0;
  let i = 0;
  while (i < s.length && visible < maxVisible) {
    if (s[i] === "\x1b") {
      // CSI sequence: \x1b[ ... <letter>
      if (s[i + 1] === "[") {
        let j = i + 2;
        // Skip parameter bytes (digits, semicolons, question marks)
        while (j < s.length && /[0-9;?]/.test(s[j])) j++;
        // Skip the final byte (a letter)
        if (j < s.length && /[a-zA-Z]/.test(s[j])) j++;
        i = j;
        continue;
      }
      // OSC sequence: \x1b] ... (BEL | \x1b\\)
      if (s[i + 1] === "]") {
        let j = i + 2;
        while (j < s.length) {
          if (s[j] === "\x07") {
            j++;
            break;
          }
          if (s[j] === "\x1b" && s[j + 1] === "\\") {
            j += 2;
            break;
          }
          j++;
        }
        i = j;
        continue;
      }
      // Two-char escape (e.g. \x1b(B)
      i += 2;
      continue;
    }
    visible++;
    i++;
  }
  if (i >= s.length) return s; // no truncation needed
  return `${s.slice(0, i)}\x1b[0m…`;
}

/**
 * Word-wrap a string to `maxWidth` visible characters, properly handling
 * ANSI escape sequences. Preserves active ANSI state across line breaks
 * so colors/styles don't reset at wrap boundaries.
 */
export function wrapAnsi(line: string, maxWidth: number): string[] {
  if (maxWidth <= 0) return [line];
  const vis = visibleLength(line);
  if (vis <= maxWidth) return [line];

  const result: string[] = [];
  let currentLine = "";
  let currentVisible = 0;
  // Track active SGR sequences to re-apply after line breaks
  let activeStyles = "";
  let i = 0;

  while (i < line.length) {
    // Handle CSI sequences
    if (line[i] === "\x1b" && line[i + 1] === "[") {
      let j = i + 2;
      while (j < line.length && /[0-9;?]/.test(line[j])) j++;
      if (j < line.length && /[a-zA-Z]/.test(line[j])) j++;
      const seq = line.slice(i, j);
      currentLine += seq;

      // Track SGR (style) sequences so we can re-apply after wraps
      if (seq.endsWith("m")) {
        if (seq === "\x1b[0m" || seq === "\x1b[m") {
          activeStyles = ""; // reset clears all
        } else {
          activeStyles += seq;
        }
      }
      i = j;
      continue;
    }

    // Handle OSC sequences
    if (line[i] === "\x1b" && line[i + 1] === "]") {
      let j = i + 2;
      while (j < line.length) {
        if (line[j] === "\x07") {
          j++;
          break;
        }
        if (line[j] === "\x1b" && line[j + 1] === "\\") {
          j += 2;
          break;
        }
        j++;
      }
      currentLine += line.slice(i, j);
      i = j;
      continue;
    }

    // Visible character
    if (currentVisible >= maxWidth) {
      // Try to break at a space (look back up to 20 visible chars)
      let breakPos = -1;
      let visCount = 0;
      for (let k = currentLine.length - 1; k >= 0 && visCount < 20; k--) {
        if (
          currentLine[k] === " " &&
          !(currentLine[k - 1] === "\x1b" || currentLine[k - 1] === "[")
        ) {
          breakPos = k;
          break;
        }
        // Don't count ANSI bytes toward the look-back limit
        if (currentLine[k] !== "\x1b" && !(k > 0 && currentLine[k - 1] === "\x1b")) {
          visCount++;
        }
      }

      if (breakPos > 0) {
        result.push(`${currentLine.slice(0, breakPos)}\x1b[0m`);
        const remainder = currentLine.slice(breakPos).trimStart();
        currentLine = activeStyles + remainder;
        currentVisible = visibleLength(remainder);
      } else {
        result.push(`${currentLine}\x1b[0m`);
        currentLine = activeStyles;
        currentVisible = 0;
      }
    }

    currentLine += line[i];
    currentVisible++;
    i++;
  }

  if (currentLine) {
    result.push(currentLine);
  }

  return result;
}
