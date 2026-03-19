import { Box, Text, useInput } from "ink";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DiffStats } from "../git/diff.js";
import { useTerminalSize } from "../hooks/use-terminal-size.js";
import { truncateAnsi, visibleLength, wrapAnsi } from "../util/ansi.js";
import { formatDuration } from "../util/format.js";
import { renderMarkdown } from "../util/markdown.js";
import type { JudgeResult } from "./judge-view.js";
import type { SessionStats } from "./session-stream.js";
import { TopBorder } from "./split-pane.js";

interface ComparisonProps {
  statsA: SessionStats;
  statsB: SessionStats;
  diffA: DiffStats;
  diffB: DiffStats;
  judgeResult?: JudgeResult | null;
}

/** ANSI-aware word-wrap: splits text into lines that fit within maxWidth visible characters. */
function wrapLines(text: string, maxWidth: number): string[] {
  const result: string[] = [];
  for (const line of text.split("\n")) {
    if (visibleLength(line) <= maxWidth) {
      result.push(line);
    } else {
      result.push(...wrapAnsi(line, maxWidth));
    }
  }
  return result;
}

function buildPaneContent(stats: SessionStats, diff: DiffStats, contentWidth: number): string[] {
  const lines: string[] = [];

  // --- Stats header ---
  if (stats.error) {
    lines.push("✗ ERROR");
    lines.push(...wrapLines(`  ${stats.error}`, contentWidth));
  } else if (stats.done) {
    lines.push(
      `✓ Done — ${stats.turns} turns | $${stats.cost.toFixed(2)} | ${formatDuration(stats.durationMs)}`,
    );
  } else {
    lines.push(`… ${stats.turns} turns | ${formatDuration(stats.durationMs)}`);
  }

  // --- File changes ---
  const trackedCount =
    diff.filesChanged - diff.untrackedFiles.length - (diff.dirtyFiles?.length ?? 0);
  if (diff.filesChanged > 0) {
    let fileLine = `  ${diff.filesChanged} file${diff.filesChanged !== 1 ? "s" : ""} changed (+${diff.insertions}/-${diff.deletions})`;
    if (diff.untrackedFiles.length > 0) {
      fileLine += `, ${diff.untrackedFiles.length} new`;
    }
    if (diff.dirtyFiles?.length) {
      fileLine += `, ${diff.dirtyFiles.length} uncommitted`;
    }
    lines.push(fileLine);
  } else {
    lines.push("  No files changed");
  }
  lines.push("");

  if (trackedCount > 0) {
    lines.push("── Changed files ──");
    const skipSet = new Set([...diff.untrackedFiles, ...(diff.dirtyFiles ?? [])]);
    for (const f of diff.changedFiles) {
      if (!skipSet.has(f)) {
        lines.push(`  ${f}`);
      }
    }
    lines.push("");
  }
  if (diff.untrackedFiles.length > 0) {
    lines.push("── New files ──");
    for (const f of diff.untrackedFiles) {
      lines.push(`  ${f}`);
    }
    lines.push("");
  }
  if (diff.dirtyFiles?.length) {
    lines.push("── Uncommitted ──");
    for (const f of diff.dirtyFiles) {
      lines.push(`  ${f}`);
    }
    lines.push("");
  }

  // --- Session output ---
  lines.push("── Output ──");
  if (stats.output) {
    try {
      const rendered = renderMarkdown(stats.output, contentWidth);
      lines.push(...rendered.split("\n"));
    } catch {
      // Fallback to raw text on rendering error
      for (const rawLine of stats.output.split("\n")) {
        lines.push(...wrapLines(rawLine, contentWidth));
      }
    }
  } else {
    lines.push("  (no output captured)");
  }

  return lines;
}

export function Comparison({ statsA, statsB, diffA, diffB, judgeResult }: ComparisonProps) {
  const { width, height: rows } = useTerminalSize();
  const paneWidth = Math.floor((width - 1) / 2);
  // border: 2 cols each side = 4 total for border chars
  const contentWidth = paneWidth - 4;
  // header (1) + border top+bottom (2) + bottom bar (1) + judge banner (judge ? 1 : 0) + error banner
  // title is now embedded in the border top line, so no separate title row
  const errorA = !!statsA.error;
  const errorB = !!statsB.error;
  const bothErrored = errorA && errorB;
  const hasJudge = judgeResult?.done;
  const headerRows = 1 + (hasJudge ? 1 : 0) + (errorA || errorB ? 1 : 0) + 1;
  const viewportHeight = Math.max(rows - headerRows - 2, 10); // -2 for border top/bottom

  // Memoize expensive markdown rendering — only recompute when inputs change
  const contentA = useMemo(
    () => buildPaneContent(statsA, diffA, contentWidth),
    [statsA, diffA, contentWidth],
  );
  const contentB = useMemo(
    () => buildPaneContent(statsB, diffB, contentWidth),
    [statsB, diffB, contentWidth],
  );

  const [focus, setFocus] = useState<"A" | "B">("A");
  const [scrollA, setScrollA] = useState(0);
  const [scrollB, setScrollB] = useState(0);

  const maxScrollA = Math.max(0, contentA.length - viewportHeight);
  const maxScrollB = Math.max(0, contentB.length - viewportHeight);

  // Keep scroll bounds in refs so the mouse handler doesn't need to be recreated on every scroll
  const maxScrollARef = useRef(maxScrollA);
  const maxScrollBRef = useRef(maxScrollB);
  const paneWidthRef = useRef(paneWidth);
  maxScrollARef.current = maxScrollA;
  maxScrollBRef.current = maxScrollB;
  paneWidthRef.current = paneWidth;

  const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max));

  // Clamp scroll positions when viewport or content changes (e.g. on resize)
  useEffect(() => {
    setScrollA((s) => clamp(s, maxScrollA));
    setScrollB((s) => clamp(s, maxScrollB));
  }, [maxScrollA, maxScrollB, clamp]);

  // Enable SGR mouse reporting — runs once on mount
  useEffect(() => {
    process.stdout.write("\x1b[?1000h");
    process.stdout.write("\x1b[?1006h");
    return () => {
      process.stdout.write("\x1b[?1006l");
      process.stdout.write("\x1b[?1000l");
    };
  }, []);

  // Mouse handling — stable listener, reads scroll bounds from refs
  useEffect(() => {
    const handleData = (data: Buffer) => {
      const str = data.toString("utf-8");
      const sgrMatch = str.match(/\x1b\[<(\d+);(\d+);(\d+)([Mm])/);
      if (!sgrMatch) return;

      const button = parseInt(sgrMatch[1], 10);
      const col = parseInt(sgrMatch[2], 10);
      const isRelease = sgrMatch[4] === "m";
      const paneForCol: "A" | "B" = col <= paneWidthRef.current ? "A" : "B";

      if (button === 64 || button === 65) {
        const delta = button === 65 ? 3 : -3;
        if (paneForCol === "A") {
          setScrollA((s) => clamp(s + delta, maxScrollARef.current));
          setFocus("A");
        } else {
          setScrollB((s) => clamp(s + delta, maxScrollBRef.current));
          setFocus("B");
        }
        return;
      }

      if (button === 0 && !isRelease) {
        setFocus(paneForCol);
      }
    };

    process.stdin.on("data", handleData);
    return () => {
      process.stdin.removeListener("data", handleData);
    };
  }, [clamp]);

  // Keyboard
  useInput((input, key) => {
    if (input === "h" || key.leftArrow) setFocus("A");
    if (input === "l" || key.rightArrow) setFocus("B");
    if (input === "\t") setFocus((f) => (f === "A" ? "B" : "A"));

    const setScroll = focus === "A" ? setScrollA : setScrollB;
    const maxScroll = focus === "A" ? maxScrollA : maxScrollB;

    if (input === "j" || key.downArrow) setScroll((s) => clamp(s + 3, maxScroll));
    if (input === "k" || key.upArrow) setScroll((s) => clamp(s - 3, maxScroll));
    if (input === "d") setScroll((s) => clamp(s + viewportHeight, maxScroll));
    if (input === "u") setScroll((s) => clamp(s - viewportHeight, maxScroll));
    if (input === "g") setScroll(0);
    if (input === "G") setScroll(maxScroll);
  });

  const visibleA = contentA.slice(scrollA, scrollA + viewportHeight);
  const visibleB = contentB.slice(scrollB, scrollB + viewportHeight);

  const scrollInfoA =
    contentA.length > viewportHeight
      ? ` ${scrollA + 1}-${Math.min(scrollA + viewportHeight, contentA.length)}/${contentA.length}`
      : "";
  const scrollInfoB =
    contentB.length > viewportHeight
      ? ` ${scrollB + 1}-${Math.min(scrollB + viewportHeight, contentB.length)}/${contentB.length}`
      : "";

  return (
    <Box flexDirection="column" flexGrow={1}>
      {/* Error/judge banners — only when relevant */}
      {bothErrored && <Text color="red">Both sessions errored. Press Esc to abort.</Text>}
      {errorA && !errorB && (
        <Text color="yellow">Prompt A errored — B may be the better pick.</Text>
      )}
      {errorB && !errorA && (
        <Text color="yellow">Prompt B errored — A may be the better pick.</Text>
      )}

      {hasJudge &&
        (judgeResult!.error ? (
          <Text color="red">AI Judge errored: {judgeResult!.error}</Text>
        ) : judgeResult!.recommendation ? (
          <Text>
            <Text bold color="magenta">
              AI Judge recommends: {judgeResult!.recommendation}
            </Text>
          </Text>
        ) : (
          <Text color="magenta">AI Judge: no clear recommendation</Text>
        ))}

      {/* Panes */}
      <Box flexDirection="row" gap={1} width={width} flexGrow={1}>
        <Box flexDirection="column" width={paneWidth} flexGrow={1}>
          <TopBorder
            title={`${focus === "A" ? "▸ " : ""}Prompt A${errorA ? " ERR" : ""}${scrollInfoA}`}
            width={paneWidth}
            color={errorA ? "red" : focus === "A" ? "blue" : "gray"}
          />
          <Box
            flexDirection="column"
            borderStyle="round"
            borderTop={false}
            borderColor={errorA ? "red" : focus === "A" ? "blue" : "gray"}
            height={viewportHeight + 1}
            overflow="hidden"
          >
            {visibleA.map((line, i) => (
              <Text key={i}>{truncateAnsi(line, contentWidth)}</Text>
            ))}
          </Box>
        </Box>

        <Box flexDirection="column" width={paneWidth} flexGrow={1}>
          <TopBorder
            title={`${focus === "B" ? "▸ " : ""}Prompt B${errorB ? " ERR" : ""}${scrollInfoB}`}
            width={paneWidth}
            color={errorB ? "red" : focus === "B" ? "green" : "gray"}
          />
          <Box
            flexDirection="column"
            borderStyle="round"
            borderTop={false}
            borderColor={errorB ? "red" : focus === "B" ? "green" : "gray"}
            height={viewportHeight + 1}
            overflow="hidden"
          >
            {visibleB.map((line, i) => (
              <Text key={i}>{truncateAnsi(line, contentWidth)}</Text>
            ))}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
