import { renderMarkdown } from "../util/markdown.js";
import type { DisplayLine } from "./display.js";

/** Output from a text processor operation. */
export interface TextProcessorOutput {
  /** New display lines to append to the buffer. */
  appendLines: DisplayLine[];
  /** If set, replace the last display line instead of appending (tool counter update). */
  updateLastLine?: DisplayLine;
  /** Partial text preview (last few lines of accumulated, unrendered text). */
  partial: string;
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
  const parts = [...counts.entries()].map(([name, count]) =>
    count > 1 ? `${name.toLowerCase()} ${count}` : name.toLowerCase(),
  );
  return parts.join(", ");
}

/**
 * Pure-logic text processor for SDK message streams.
 *
 * Handles:
 * - Incomplete line buffering (text arrives as arbitrary chunks)
 * - Markdown block accumulation with boundary detection
 * - Code fence tracking (``` blocks don't split on blank lines)
 * - Markdown rendering via marked-terminal
 * - Tool usage tracking with streak collapsing
 *
 * This class has no React dependencies and is fully testable.
 */
export class StreamTextProcessor {
  /** Incomplete line buffer (text before the next \n). */
  private textBuf = "";
  /** Accumulated text for the current markdown block. */
  private blockBuf = "";
  /** Whether we're inside a fenced code block. */
  private inCodeBlock = false;
  /** Tool usage counts for the current streak. */
  private toolCounts = new Map<string, number>();
  /** Whether we're in a consecutive tool streak. */
  private inToolStreak = false;
  /** The most recent tool name seen. */
  private _lastTool = "";
  /** Content width for markdown rendering. */
  private _contentWidth: number | undefined;

  constructor(contentWidth?: number) {
    this._contentWidth = contentWidth;
  }

  /** Get the latest tool name seen. */
  get lastTool(): string {
    return this._lastTool;
  }

  /** Update content width for markdown rendering. */
  set contentWidth(w: number | undefined) {
    this._contentWidth = w;
  }

  /**
   * Process incoming text content.
   * Text may contain zero, one, or multiple newlines — it arrives as
   * arbitrary chunks from the streaming SDK.
   */
  processText(text: string): TextProcessorOutput {
    this.textBuf += text;
    const lines: DisplayLine[] = [];

    if (this.textBuf.includes("\n")) {
      const parts = this.textBuf.split("\n");
      this.textBuf = parts.pop()!;
      for (const line of parts) {
        lines.push(...this.processTextLine(line));
      }
    }

    return { appendLines: lines, partial: this.computePartial() };
  }

  /**
   * Process a non-text display item (tool, summary, status).
   * Flushes any pending text before handling the item.
   */
  processItem(item: DisplayLine): TextProcessorOutput {
    const lines: DisplayLine[] = [];

    // Flush pending text + block before non-text items
    if (this.textBuf || this.blockBuf) {
      if (this.textBuf) {
        this.blockBuf += this.textBuf;
        this.textBuf = "";
      }
      lines.push(...this.renderBlock());
    }

    const toolName = getToolName(item);
    if (toolName) {
      this._lastTool = toolName;
      // Summary items are suppressed (not shown) but don't increment counts —
      // the [ToolName] from the assistant message already counted them.
      if (item.style === "summary") {
        return { appendLines: lines, partial: "" };
      }
      const toolResult = this.trackTool(toolName);
      return {
        appendLines: [...lines, ...toolResult.appendLines],
        updateLastLine: toolResult.updateLastLine,
        partial: "",
      };
    }

    if (item.style === "status" && item.text.startsWith("[system:")) {
      // Skip system subtype lines (e.g. [system: task_progress]) — noise
      return { appendLines: lines, partial: "" };
    }

    // Non-tool, non-system item: break tool streak and append
    this.inToolStreak = false;
    this.toolCounts.clear();
    lines.push(item);

    return { appendLines: lines, partial: "" };
  }

  /**
   * Flush all accumulated text — call on turn boundaries and stream end.
   * Closes any open code fences and renders the final block.
   */
  flushAll(): TextProcessorOutput {
    const lines: DisplayLine[] = [];

    // Flush incomplete line into block buffer
    if (this.textBuf.trim()) {
      this.blockBuf += this.textBuf;
    }
    this.textBuf = "";

    // Close unterminated code fences so the renderer doesn't choke
    if (this.inCodeBlock) {
      this.blockBuf += "\n```\n";
      this.inCodeBlock = false;
    }

    // Render accumulated block
    lines.push(...this.renderBlock());

    // Break tool streak
    this.inToolStreak = false;
    this.toolCounts.clear();

    return { appendLines: lines, partial: "" };
  }

  // --- Private helpers ---

  /** Process a completed text line — accumulate in block buffer, detect boundaries. */
  private processTextLine(lineText: string): DisplayLine[] {
    const lines: DisplayLine[] = [];

    // Track fenced code blocks
    if (lineText.trimStart().startsWith("```")) {
      this.inCodeBlock = !this.inCodeBlock;
    }

    if (lineText.trim() === "" && !this.inCodeBlock && this.blockBuf.trim()) {
      // Blank line outside code block = block boundary
      // Include trailing newline for proper rendering
      this.blockBuf += "\n";
      lines.push(...this.renderBlock());
      // Preserve blank line so paragraph spacing isn't swallowed
      lines.push({ text: " ", style: "text" as const });
    } else {
      // Flush before structural transitions (headings) so they don't
      // concatenate with the previous block when there's no blank line.
      if (!this.inCodeBlock && this.blockBuf.trim() && /^#{1,6}\s/.test(lineText)) {
        lines.push(...this.renderBlock());
      }
      // Accumulate line in block buffer
      this.blockBuf += `${lineText}\n`;
    }

    return lines;
  }

  /** Render the accumulated markdown block and return display lines. */
  private renderBlock(): DisplayLine[] {
    const blockText = this.blockBuf;
    this.blockBuf = "";

    if (!blockText.trim()) return [];

    if (this._contentWidth) {
      try {
        const rendered = renderMarkdown(blockText, this._contentWidth);
        return rendered.split("\n").map((text) => ({ text, style: "text" as const }));
      } catch {
        // Fall through to raw text on error
      }
    }

    // No contentWidth or render error — add raw lines
    return blockText
      .split("\n")
      .filter((s) => s.length > 0)
      .map((text) => ({ text, style: "text" as const }));
  }

  /** Track a tool use — returns either a new line to append or an update to the last line. */
  private trackTool(toolName: string): {
    appendLines: DisplayLine[];
    updateLastLine?: DisplayLine;
  } {
    if (!this.inToolStreak) {
      this.toolCounts.clear();
      this.inToolStreak = true;
    }
    this.toolCounts.set(toolName, (this.toolCounts.get(toolName) ?? 0) + 1);
    const counterLine: DisplayLine = { text: formatToolCounter(this.toolCounts), style: "tool" };

    if (this.toolCounts.size === 1 && this.toolCounts.get(toolName) === 1) {
      // First tool in a new streak — append
      return { appendLines: [counterLine] };
    }
    // Continuing a streak — update the last line
    return { appendLines: [], updateLastLine: counterLine };
  }

  /** Compute partial text preview (last 3 lines of unrendered text). */
  private computePartial(): string {
    const combined = this.blockBuf + this.textBuf;
    const previewLines = combined.split("\n");
    return previewLines.slice(-3).join("\n");
  }
}
