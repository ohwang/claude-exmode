import { useState, useEffect, useRef } from "react";
import { useInput } from "ink";
import type { Query } from "@anthropic-ai/claude-agent-sdk";
import { extractDisplay, isResult, type DisplayLine } from "../agent/fork-session.js";
import { log } from "../util/logger.js";
import { renderMarkdown } from "../util/markdown.js";

const LINE_BUFFER_LIMIT = 300;
const FLUSH_INTERVAL_MS = 300;
const STATS_THROTTLE_MS = 200;

export interface StreamStats {
  turns: number;
  cost: number;
  durationMs: number;
  done: boolean;
  error: string | null;
  output: string;
  lastTool: string;
}

export interface StreamConsumerResult {
  stats: StreamStats;
  partial: string;
  visible: DisplayLine[];
  scrollInfo: string;
}

interface StreamConsumerOptions {
  query: Query;
  label: string;
  visibleLines?: number;
  /** When true and stream is done, enables j/k/d/u/g/G scroll keys. */
  focused?: boolean;
  /** Content width for markdown rendering. When set, renders blocks incrementally as they complete. */
  contentWidth?: number;
  /** Called on every stats update (each SDK message + final). */
  onStats?: (stats: StreamStats) => void;
  /** Called once when the stream finishes. */
  onDone?: () => void;
}

// --- Tool collapsing helpers ---

function getToolName(item: DisplayLine): string | null {
  if (item.style === "tool") {
    const match = item.text.match(/^\[(\w+)\]$/);
    return match ? match[1] : null;
  }
  if (item.style === "summary") {
    const match = item.text.match(/^(\w+)\s/);
    return match ? match[1] : null;
  }
  return null;
}

function formatToolCounter(counts: Map<string, number>): string {
  const parts = [...counts.entries()]
    .map(([name, count]) => (count > 1 ? `${name} x${count}` : name));
  return `[${parts.join(", ")}]`;
}

// --- Hook ---

export function useStreamConsumer(opts: StreamConsumerOptions): StreamConsumerResult {
  const visibleLines = opts.visibleLines ?? 30;

  const [lines, setLines] = useState<DisplayLine[]>([]);
  const [partial, setPartial] = useState("");
  const [stats, setStats] = useState<StreamStats>({
    turns: 0, cost: 0, durationMs: 0, done: false, error: null, output: "", lastTool: "",
  });
  const [scroll, setScroll] = useState<number | null>(null);

  const textBufRef = useRef("");        // incomplete line (before \n)
  const outputBufRef = useRef("");      // full output for stats
  const mdBlockBufRef = useRef("");     // accumulated text for current markdown block
  const inCodeBlockRef = useRef(false); // inside fenced code block
  const toolCountsRef = useRef<Map<string, number>>(new Map());
  const inToolStreakRef = useRef(false);
  const lastToolRef = useRef("");
  const contentWidthRef = useRef(opts.contentWidth);
  contentWidthRef.current = opts.contentWidth;

  // Keep callback refs fresh to avoid stale closures in the async consumer
  const onStatsRef = useRef(opts.onStats);
  const onDoneRef = useRef(opts.onDone);
  onStatsRef.current = opts.onStats;
  onDoneRef.current = opts.onDone;

  useEffect(() => {
    let cancelled = false;
    const startTime = Date.now();
    let lastStatsFlush = 0;

    /** Append lines to the display buffer, trimming to LINE_BUFFER_LIMIT. */
    function appendLines(newItems: DisplayLine[]) {
      setLines((prev) => {
        const total = prev.length + newItems.length;
        if (total <= LINE_BUFFER_LIMIT) {
          // Under limit — concat without slicing
          return prev.concat(newItems);
        }
        // Over limit — keep only the tail
        const keep = LINE_BUFFER_LIMIT - newItems.length;
        return (keep > 0 ? prev.slice(-keep) : []).concat(newItems.slice(-LINE_BUFFER_LIMIT));
      });
    }

    /** Render the accumulated markdown block and add to display lines. */
    function flushMdBlock() {
      const blockText = mdBlockBufRef.current;
      mdBlockBufRef.current = "";
      // Don't reset inCodeBlockRef here — it tracks state across blocks.
      // It's only toggled by ``` fences in processTextLine.

      if (!blockText.trim()) return;

      const cw = contentWidthRef.current;
      if (cw) {
        try {
          const rendered = renderMarkdown(blockText, cw);
          const renderedLines: DisplayLine[] = rendered
            .split("\n")
            .map((text) => ({ text, style: "text" as const }));
          appendLines(renderedLines);
          return;
        } catch {
          // Fall through to raw text on error
        }
      }

      // No contentWidth or render error — add raw lines
      const rawLines: DisplayLine[] = blockText
        .split("\n")
        .filter((s) => s.length > 0)
        .map((text) => ({ text, style: "text" as const }));
      appendLines(rawLines);
    }

    /** Process a completed text line — accumulate in block buffer, detect boundaries. */
    function processTextLine(lineText: string) {
      // Track fenced code blocks
      if (lineText.trimStart().startsWith("```")) {
        inCodeBlockRef.current = !inCodeBlockRef.current;
      }

      if (lineText.trim() === "" && !inCodeBlockRef.current && mdBlockBufRef.current.trim()) {
        // Blank line outside code block = block boundary
        // Include trailing newline in the block for proper rendering
        mdBlockBufRef.current += "\n";
        flushMdBlock();
        // Preserve the blank line so paragraph spacing isn't swallowed
        appendLines([{ text: " ", style: "text" as const }]);
      } else {
        // Flush before structural transitions (headings, HRs) so they don't
        // concatenate with the previous block when there's no blank line.
        if (
          !inCodeBlockRef.current &&
          mdBlockBufRef.current.trim() &&
          /^#{1,6}\s/.test(lineText)
        ) {
          flushMdBlock();
        }
        // Accumulate line in block buffer
        mdBlockBufRef.current += lineText + "\n";
      }
    }

    function flushTextBuffer() {
      const buf = textBufRef.current;
      if (!buf) return;
      const parts = buf.split("\n");
      if (parts.length > 1) {
        textBufRef.current = parts.pop()!;
        for (const line of parts) {
          processTextLine(line);
        }
      }
      // Partial = last few lines of accumulated text (shown as dim preview).
      // Only show the tail to avoid dumping raw markdown into the preview.
      const combined = mdBlockBufRef.current + textBufRef.current;
      const previewLines = combined.split("\n");
      const tail = previewLines.slice(-3).join("\n");
      setPartial(tail);
    }

    function addToolItem(toolName: string) {
      const counts = toolCountsRef.current;
      if (!inToolStreakRef.current) {
        counts.clear();
        inToolStreakRef.current = true;
      }
      counts.set(toolName, (counts.get(toolName) ?? 0) + 1);
      const counterText = formatToolCounter(counts);
      const counterLine: DisplayLine = { text: counterText, style: "tool" };

      if (counts.size === 1 && counts.get(toolName) === 1) {
        appendLines([counterLine]);
      } else {
        setLines((prev) => {
          const updated = prev.slice();
          updated[updated.length - 1] = counterLine;
          return updated;
        });
      }
    }

    /** Flush text buffer + markdown block, then break tool streak. */
    function flushAllText() {
      // Flush incomplete line into block buffer
      if (textBufRef.current.trim()) {
        mdBlockBufRef.current += textBufRef.current;
        textBufRef.current = "";
      }
      // If we're still inside a fenced code block when flushing everything,
      // close it so the markdown renderer doesn't choke on unterminated blocks.
      if (inCodeBlockRef.current) {
        mdBlockBufRef.current += "\n```\n";
        inCodeBlockRef.current = false;
      }
      // Render accumulated block
      flushMdBlock();
      setPartial("");
      inToolStreakRef.current = false;
      toolCountsRef.current.clear();
    }

    const flushTimer = setInterval(() => {
      if (!cancelled) flushTextBuffer();
    }, FLUSH_INTERVAL_MS);

    (async () => {
      let turns = 0;
      let msgCount = 0;
      let displayCount = 0;
      let lastMsgType = "";
      log.info(`StreamConsumer[${opts.label}]: starting`);

      for await (const msg of opts.query) {
        if (cancelled) break;
        msgCount++;

        if (msg.type !== "stream_event") {
          log.debug(`StreamConsumer[${opts.label}]: msg #${msgCount} type=${msg.type}${msg.type === "result" ? ` subtype=${(msg as any).subtype}` : ""}`);
        }

        if (msg.type === "assistant") {
          turns++;
          // Flush text between turns but don't add separator lines —
          // turn count is shown in the spinner/status bar instead.
          if (turns > 1 && lastMsgType !== "assistant" && lastMsgType !== "stream_event") {
            flushAllText();
          }
        }
        if (msg.type !== "stream_event") lastMsgType = msg.type;

        const display = extractDisplay(msg);
        if (display.length > 0) displayCount++;

        for (const item of display) {
          if (item.style === "text") {
            textBufRef.current += item.text;
            outputBufRef.current += item.text;
            if (textBufRef.current.includes("\n")) {
              const parts = textBufRef.current.split("\n");
              textBufRef.current = parts.pop()!;
              for (const line of parts) {
                processTextLine(line);
              }
            }
            // Show tail of accumulated text as preview
            const combined = mdBlockBufRef.current + textBufRef.current;
            const pLines = combined.split("\n");
            setPartial(pLines.slice(-3).join("\n"));
          } else {
            // Non-text item: flush all pending text + block through markdown
            if (textBufRef.current || mdBlockBufRef.current) {
              if (textBufRef.current) {
                mdBlockBufRef.current += textBufRef.current;
                textBufRef.current = "";
              }
              flushMdBlock();
              setPartial("");
            }
            if (item.style === "summary") {
              outputBufRef.current += `\n${item.text}\n`;
            }
            const toolName = getToolName(item);
            if (toolName) {
              // Track latest tool for the spinner but don't add display lines
              lastToolRef.current = toolName;
            } else if (item.style === "status" && item.text.startsWith("[system:")) {
              // Skip system subtype lines (e.g. [system: task_progress]) — noise
            } else {
              inToolStreakRef.current = false;
              toolCountsRef.current.clear();
              appendLines([item]);
            }
          }
        }

        if (isResult(msg)) {
          flushAllText();

          const result = msg as any;
          const finalStats: StreamStats = {
            turns: result.num_turns ?? turns,
            cost: result.total_cost_usd ?? 0,
            durationMs: result.duration_ms ?? Date.now() - startTime,
            done: true,
            error: result.is_error ? (result.errors?.[0] ?? "Unknown error") : null,
            output: outputBufRef.current.trim(),
            lastTool: lastToolRef.current,
          };
          log.info(`StreamConsumer[${opts.label}]: completed — turns=${finalStats.turns}, cost=$${finalStats.cost.toFixed(2)}, output=${finalStats.output.length} chars, displayItems=${displayCount}, msgs=${msgCount}`);
          setStats(finalStats);
          onStatsRef.current?.(finalStats);
          onDoneRef.current?.();
          return;
        }

        const now = Date.now();
        if (now - lastStatsFlush >= STATS_THROTTLE_MS) {
          lastStatsFlush = now;
          const current: StreamStats = {
            turns,
            cost: 0,
            durationMs: now - startTime,
            done: false,
            error: null,
            output: outputBufRef.current,
            lastTool: lastToolRef.current,
          };
          setStats(current);
          onStatsRef.current?.(current);
        }
      }

      // Generator exhausted without result
      flushAllText();

      log.warn(`StreamConsumer[${opts.label}]: generator exhausted without result (${msgCount} msgs, ${displayCount} display items)`);
      if (!cancelled) {
        const finalStats: StreamStats = {
          turns,
          cost: 0,
          durationMs: Date.now() - startTime,
          done: true,
          error: null,
          output: outputBufRef.current.trim(),
          lastTool: lastToolRef.current,
        };
        setStats(finalStats);
        onStatsRef.current?.(finalStats);
        onDoneRef.current?.();
      }
    })().catch((err) => {
      log.error(`StreamConsumer[${opts.label}]: ${err.stack ?? err.message ?? err}`);
      const errorStats: StreamStats = {
        turns: 0, cost: 0, durationMs: Date.now() - startTime,
        done: true, error: String(err.message ?? err),
        output: outputBufRef.current.trim(),
        lastTool: lastToolRef.current,
      };
      setStats(errorStats);
      onStatsRef.current?.(errorStats);
      onDoneRef.current?.();
    });

    return () => {
      cancelled = true;
      clearInterval(flushTimer);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Clamp scroll when content or viewport changes (e.g. on resize)
  const maxScrollForClamp = Math.max(0, lines.length - visibleLines);
  useEffect(() => {
    if (scroll != null) {
      setScroll((s) => s != null ? Math.min(s, maxScrollForClamp) : s);
    }
  }, [maxScrollForClamp]);

  // Scroll — only active when focused and done
  useInput((input, key) => {
    const maxSc = Math.max(0, lines.length - visibleLines);
    const current = scroll ?? maxSc;
    if (input === "j" || key.downArrow) setScroll(Math.min(current + 3, maxSc));
    if (input === "k" || key.upArrow) setScroll(Math.max(current - 3, 0));
    if (input === "d") setScroll(Math.min(current + visibleLines, maxSc));
    if (input === "u") setScroll(Math.max(current - visibleLines, 0));
    if (input === "g") setScroll(0);
    if (input === "G") setScroll(maxSc);
  }, { isActive: (opts.focused ?? false) && stats.done });

  // Compute visible slice
  const maxScroll = Math.max(0, lines.length - visibleLines);
  const scrollPos = scroll != null ? Math.min(scroll, maxScroll) : maxScroll;
  const visible = lines.slice(scrollPos, scrollPos + visibleLines);

  const scrollInfo = lines.length > visibleLines
    ? ` ${scrollPos + 1}-${Math.min(scrollPos + visibleLines, lines.length)}/${lines.length}`
    : "";

  return { stats, partial, visible, scrollInfo };
}

// --- Shared display helpers ---

export function styleColor(style: DisplayLine["style"]): string | undefined {
  switch (style) {
    case "summary": return "yellow";
    case "tool": return "cyan";
    case "status": return "magenta";
    default: return undefined;
  }
}

export function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
}
