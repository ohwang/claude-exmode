import React, { useState, useEffect, useCallback } from "react";
import { Box, Text, useStdout, useInput } from "ink";
import type { SessionStats } from "./session-stream.js";
import type { DiffStats } from "../git/diff.js";
import type { JudgeResult } from "./judge-view.js";

interface ComparisonProps {
  statsA: SessionStats;
  statsB: SessionStats;
  diffA: DiffStats;
  diffB: DiffStats;
  judgeResult?: JudgeResult | null;
}

function buildPaneContent(stats: SessionStats, diff: DiffStats): string[] {
  const lines: string[] = [];

  if (stats.error) {
    lines.push("STATUS: ERROR");
    lines.push(`Error: ${stats.error}`);
    lines.push("");
  } else {
    lines.push("STATUS: Completed");
  }

  lines.push(`Turns: ${stats.turns}  Cost: $${stats.cost.toFixed(2)}  Duration: ${formatDuration(stats.durationMs)}`);

  if (diff.filesChanged > 0) {
    lines.push(`Files: ${diff.filesChanged} changed (+${diff.insertions}/-${diff.deletions})`);
  } else {
    lines.push("No files changed");
  }

  if (diff.changedFiles.length > 0) {
    lines.push("");
    lines.push("── Changed files ──");
    for (const f of diff.changedFiles) {
      lines.push(`  ${f}`);
    }
  }

  lines.push("");
  lines.push("── Session output ──");
  if (stats.output) {
    for (const line of stats.output.split("\n")) {
      lines.push(line);
    }
  } else {
    lines.push("(no output captured)");
  }

  return lines;
}

export function Comparison({ statsA, statsB, diffA, diffB, judgeResult }: ComparisonProps) {
  const { stdout } = useStdout();
  const width = stdout?.columns ?? 120;
  const rows = stdout?.rows ?? 40;
  const paneWidth = Math.floor((width - 1) / 2);
  const viewportHeight = Math.max(rows - 8, 10);

  const contentA = buildPaneContent(statsA, diffA);
  const contentB = buildPaneContent(statsB, diffB);

  const errorA = !!statsA.error;
  const errorB = !!statsB.error;
  const bothErrored = errorA && errorB;

  const [focus, setFocus] = useState<"A" | "B">("A");
  const [scrollA, setScrollA] = useState(0);
  const [scrollB, setScrollB] = useState(0);

  const maxScrollA = Math.max(0, contentA.length - viewportHeight);
  const maxScrollB = Math.max(0, contentB.length - viewportHeight);

  // Clamp helper
  const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max));

  // Enable SGR mouse reporting on mount, disable on unmount
  useEffect(() => {
    // Enable mouse tracking (SGR mode for extended coordinates)
    process.stdout.write("\x1b[?1000h"); // enable basic mouse
    process.stdout.write("\x1b[?1006h"); // enable SGR extended mode

    return () => {
      process.stdout.write("\x1b[?1006l");
      process.stdout.write("\x1b[?1000l");
    };
  }, []);

  // Parse mouse escape sequences from raw stdin
  useEffect(() => {
    const handleData = (data: Buffer) => {
      const str = data.toString("utf-8");

      // SGR mouse format: \x1b[<button;col;row[Mm]
      const sgrMatch = str.match(/\x1b\[<(\d+);(\d+);(\d+)([Mm])/);
      if (!sgrMatch) return;

      const button = parseInt(sgrMatch[1], 10);
      const col = parseInt(sgrMatch[2], 10);
      // const row = parseInt(sgrMatch[3], 10);
      const isRelease = sgrMatch[4] === "m";

      // Determine which pane based on column position
      const paneForCol: "A" | "B" = col <= paneWidth ? "A" : "B";

      // Scroll wheel: button 64 = wheel up, button 65 = wheel down
      if (button === 64 || button === 65) {
        const delta = button === 65 ? 3 : -3;
        if (paneForCol === "A") {
          setScrollA((s) => clamp(s + delta, maxScrollA));
          setFocus("A");
        } else {
          setScrollB((s) => clamp(s + delta, maxScrollB));
          setFocus("B");
        }
        return;
      }

      // Left click (button 0, on press not release) — set focus
      if (button === 0 && !isRelease) {
        setFocus(paneForCol);
      }
    };

    process.stdin.on("data", handleData);
    return () => {
      process.stdin.removeListener("data", handleData);
    };
  }, [paneWidth, maxScrollA, maxScrollB]);

  // Keyboard controls
  useInput((input, key) => {
    if (input === "h" || key.leftArrow) setFocus("A");
    if (input === "l" || key.rightArrow) setFocus("B");
    if (input === "\t") setFocus((f) => (f === "A" ? "B" : "A"));

    const setScroll = focus === "A" ? setScrollA : setScrollB;
    const maxScroll = focus === "A" ? maxScrollA : maxScrollB;

    if (input === "j" || key.downArrow) {
      setScroll((s) => clamp(s + 3, maxScroll));
    }
    if (input === "k" || key.upArrow) {
      setScroll((s) => clamp(s - 3, maxScroll));
    }
    if (input === "d") {
      setScroll((s) => clamp(s + viewportHeight, maxScroll));
    }
    if (input === "u") {
      setScroll((s) => clamp(s - viewportHeight, maxScroll));
    }
    if (input === "g") {
      setScroll(0);
    }
    if (input === "G") {
      setScroll(maxScroll);
    }
  });

  const visibleA = contentA.slice(scrollA, scrollA + viewportHeight);
  const visibleB = contentB.slice(scrollB, scrollB + viewportHeight);

  const scrollIndicatorA = contentA.length > viewportHeight
    ? ` (${scrollA + 1}-${Math.min(scrollA + viewportHeight, contentA.length)}/${contentA.length})`
    : "";
  const scrollIndicatorB = contentB.length > viewportHeight
    ? ` (${scrollB + 1}-${Math.min(scrollB + viewportHeight, contentB.length)}/${contentB.length})`
    : "";

  return (
    <Box flexDirection="column" flexGrow={1}>
      <Box marginBottom={1} flexDirection="column">
        <Box>
          <Text bold>Pick a winner — </Text>
          <Text dimColor>
            <Text bold>{focus === "A" ? "▸" : " "}</Text> A
            {"  "}
            <Text bold>{focus === "B" ? "▸" : " "}</Text> B
            {"  |  "}
            scroll/j/k  d/u page  click/h/l focus
          </Text>
        </Box>
        {bothErrored && (
          <Text color="red">Both sessions errored. Press Esc to abort.</Text>
        )}
        {errorA && !errorB && (
          <Text color="yellow">Approach A errored — Approach B may be the better pick.</Text>
        )}
        {errorB && !errorA && (
          <Text color="yellow">Approach B errored — Approach A may be the better pick.</Text>
        )}
      </Box>

      {judgeResult && judgeResult.done && (
        <Box marginBottom={1}>
          {judgeResult.error ? (
            <Text color="red">AI Judge errored: {judgeResult.error}</Text>
          ) : judgeResult.recommendation ? (
            <Text>
              <Text bold color="magenta">AI Judge recommends: Approach {judgeResult.recommendation}</Text>
              <Text dimColor> — press [a] or [b] to adopt</Text>
            </Text>
          ) : (
            <Text>
              <Text bold color="magenta">AI Judge completed</Text>
              <Text dimColor> — no clear recommendation extracted</Text>
            </Text>
          )}
        </Box>
      )}

      <Box flexDirection="row" gap={1} width={width}>
        <Box flexDirection="column" width={paneWidth}>
          <Text bold color={errorA ? "red" : "blue"}>
            Approach A{errorA ? " (ERROR)" : ""}{scrollIndicatorA}
          </Text>
          <Box
            flexDirection="column"
            borderStyle="round"
            borderColor={errorA ? "red" : focus === "A" ? "blue" : "gray"}
            paddingX={1}
            height={viewportHeight + 2}
            overflow="hidden"
          >
            {visibleA.map((line, i) => (
              <Text key={i} wrap="truncate">
                {line}
              </Text>
            ))}
          </Box>
        </Box>

        <Box flexDirection="column" width={paneWidth}>
          <Text bold color={errorB ? "red" : "green"}>
            Approach B{errorB ? " (ERROR)" : ""}{scrollIndicatorB}
          </Text>
          <Box
            flexDirection="column"
            borderStyle="round"
            borderColor={errorB ? "red" : focus === "B" ? "green" : "gray"}
            paddingX={1}
            height={viewportHeight + 2}
            overflow="hidden"
          >
            {visibleB.map((line, i) => (
              <Text key={i} wrap="truncate">
                {line}
              </Text>
            ))}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
}
