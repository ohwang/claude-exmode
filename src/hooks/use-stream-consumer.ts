import type { Query } from "@anthropic-ai/claude-agent-sdk";
import { useInput } from "ink";
import { useEffect, useRef, useState } from "react";
import { type DisplayLine, extractDisplay, isResult } from "../agent/fork-session.js";
import { StreamTextProcessor } from "../stream/text-processor.js";
import { log } from "../util/logger.js";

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

export function useStreamConsumer(opts: StreamConsumerOptions): StreamConsumerResult {
  const visibleLines = opts.visibleLines ?? 30;

  const [lines, setLines] = useState<DisplayLine[]>([]);
  const [partial, setPartial] = useState("");
  const [stats, setStats] = useState<StreamStats>({
    turns: 0,
    cost: 0,
    durationMs: 0,
    done: false,
    error: null,
    output: "",
    lastTool: "",
  });
  const [scroll, setScroll] = useState<number | null>(null);

  const outputBufRef = useRef(""); // full output for stats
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

    const processor = new StreamTextProcessor(contentWidthRef.current);

    /** Apply processor output to React state. */
    function applyOutput(output: {
      appendLines: DisplayLine[];
      updateLastLine?: DisplayLine;
      partial: string;
    }) {
      if (output.appendLines.length > 0) {
        setLines((prev) => {
          const total = prev.length + output.appendLines.length;
          if (total <= LINE_BUFFER_LIMIT) {
            return prev.concat(output.appendLines);
          }
          const keep = LINE_BUFFER_LIMIT - output.appendLines.length;
          return (keep > 0 ? prev.slice(-keep) : []).concat(
            output.appendLines.slice(-LINE_BUFFER_LIMIT),
          );
        });
      }
      if (output.updateLastLine) {
        const updatedLine = output.updateLastLine;
        setLines((prev) => {
          const updated = prev.slice();
          updated[updated.length - 1] = updatedLine;
          return updated;
        });
      }
      setPartial(output.partial);
    }

    /** Periodic flush of the text processor. */
    function flushTextBuffer() {
      // Force a processText with empty string to flush any buffered partial lines
      const output = processor.processText("");
      if (output.appendLines.length > 0 || output.partial) {
        applyOutput(output);
      }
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

        // Update processor's content width in case terminal was resized
        processor.contentWidth = contentWidthRef.current;

        if (msg.type !== "stream_event") {
          log.debug(
            `StreamConsumer[${opts.label}]: msg #${msgCount} type=${msg.type}${msg.type === "result" ? ` subtype=${(msg as any).subtype}` : ""}`,
          );
        }

        if (msg.type === "assistant") {
          turns++;
          // Flush text between turns
          if (turns > 1 && lastMsgType !== "assistant" && lastMsgType !== "stream_event") {
            applyOutput(processor.flushAll());
          }
        }
        if (msg.type !== "stream_event") lastMsgType = msg.type;

        const display = extractDisplay(msg);
        if (display.length > 0) displayCount++;

        for (const item of display) {
          if (item.style === "text") {
            outputBufRef.current += item.text;
            applyOutput(processor.processText(item.text));
          } else {
            if (item.style === "summary") {
              outputBufRef.current += `\n${item.text}\n`;
            }
            applyOutput(processor.processItem(item));
          }
        }

        if (isResult(msg)) {
          applyOutput(processor.flushAll());

          const result = msg as any;
          const finalStats: StreamStats = {
            turns: result.num_turns ?? turns,
            cost: result.total_cost_usd ?? 0,
            durationMs: result.duration_ms ?? Date.now() - startTime,
            done: true,
            error: result.is_error ? (result.errors?.[0] ?? "Unknown error") : null,
            output: outputBufRef.current.trim(),
            lastTool: processor.lastTool,
          };
          log.info(
            `StreamConsumer[${opts.label}]: completed — turns=${finalStats.turns}, cost=$${finalStats.cost.toFixed(2)}, output=${finalStats.output.length} chars, displayItems=${displayCount}, msgs=${msgCount}`,
          );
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
            lastTool: processor.lastTool,
          };
          setStats(current);
          onStatsRef.current?.(current);
        }
      }

      // Generator exhausted without result
      applyOutput(processor.flushAll());

      log.warn(
        `StreamConsumer[${opts.label}]: generator exhausted without result (${msgCount} msgs, ${displayCount} display items)`,
      );
      if (!cancelled) {
        const finalStats: StreamStats = {
          turns,
          cost: 0,
          durationMs: Date.now() - startTime,
          done: true,
          error: null,
          output: outputBufRef.current.trim(),
          lastTool: processor.lastTool,
        };
        setStats(finalStats);
        onStatsRef.current?.(finalStats);
        onDoneRef.current?.();
      }
    })().catch((err) => {
      log.error(`StreamConsumer[${opts.label}]: ${err.stack ?? err.message ?? err}`);
      const errorStats: StreamStats = {
        turns: 0,
        cost: 0,
        durationMs: Date.now() - startTime,
        done: true,
        error: String(err.message ?? err),
        output: outputBufRef.current.trim(),
        lastTool: processor.lastTool,
      };
      setStats(errorStats);
      onStatsRef.current?.(errorStats);
      onDoneRef.current?.();
    });

    return () => {
      cancelled = true;
      clearInterval(flushTimer);
    };
  }, [opts.label, opts.query]); // eslint-disable-line react-hooks/exhaustive-deps

  // Clamp scroll when content or viewport changes (e.g. on resize)
  const maxScrollForClamp = Math.max(0, lines.length - visibleLines);
  useEffect(() => {
    if (scroll != null) {
      setScroll((s) => (s != null ? Math.min(s, maxScrollForClamp) : s));
    }
  }, [maxScrollForClamp, scroll]);

  // Scroll — only active when focused and done
  useInput(
    (input, key) => {
      const maxSc = Math.max(0, lines.length - visibleLines);
      const current = scroll ?? maxSc;
      if (input === "j" || key.downArrow) setScroll(Math.min(current + 3, maxSc));
      if (input === "k" || key.upArrow) setScroll(Math.max(current - 3, 0));
      if (input === "d") setScroll(Math.min(current + visibleLines, maxSc));
      if (input === "u") setScroll(Math.max(current - visibleLines, 0));
      if (input === "g") setScroll(0);
      if (input === "G") setScroll(maxSc);
    },
    { isActive: (opts.focused ?? false) && stats.done },
  );

  // Compute visible slice
  const maxScroll = Math.max(0, lines.length - visibleLines);
  const scrollPos = scroll != null ? Math.min(scroll, maxScroll) : maxScroll;
  const visible = lines.slice(scrollPos, scrollPos + visibleLines);

  const scrollInfo =
    lines.length > visibleLines
      ? ` ${scrollPos + 1}-${Math.min(scrollPos + visibleLines, lines.length)}/${lines.length}`
      : "";

  return { stats, partial, visible, scrollInfo };
}

// --- Shared display helpers ---

export function styleColor(style: DisplayLine["style"]): string | undefined {
  switch (style) {
    case "summary":
      return "yellow";
    case "tool":
      return "cyan";
    case "status":
      return "magenta";
    default:
      return undefined;
  }
}
