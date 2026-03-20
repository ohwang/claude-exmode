import { describe, expect, it } from "vitest";
import type { DisplayLine } from "../display.js";
import { StreamTextProcessor } from "../text-processor.js";

/** Helper: collect all appendLines from a sequence of operations. */
function collectLines(outputs: { appendLines: DisplayLine[] }[]): DisplayLine[] {
  return outputs.flatMap((o) => o.appendLines);
}

/** Helper: get text content from display lines. */
function texts(lines: DisplayLine[]): string[] {
  return lines.map((l) => l.text);
}

describe("StreamTextProcessor", () => {
  // -------------------------------------------------------------------
  // Text buffering — incomplete lines
  // -------------------------------------------------------------------

  describe("text buffering", () => {
    it("buffers text without newlines as partial", () => {
      const proc = new StreamTextProcessor();
      const out = proc.processText("hello wor");
      expect(out.appendLines).toEqual([]);
      expect(out.partial).toBe("hello wor");
    });

    it("processes complete lines on newline", () => {
      const proc = new StreamTextProcessor();
      const out = proc.processText("hello\n");
      // Line goes into block buffer, not yet rendered (no block boundary)
      expect(out.partial).toContain("hello");
    });

    it("handles multiple lines in a single chunk", () => {
      const proc = new StreamTextProcessor();
      proc.processText("line one\nline two\nline three\n");
      const flush = proc.flushAll();
      const allText = texts(flush.appendLines).join("\n");
      expect(allText).toContain("line one");
      expect(allText).toContain("line two");
      expect(allText).toContain("line three");
    });

    it("joins text across multiple processText calls", () => {
      const proc = new StreamTextProcessor();
      proc.processText("hel");
      proc.processText("lo wo");
      proc.processText("rld\n");
      const flush = proc.flushAll();
      const allText = texts(flush.appendLines).join("\n");
      expect(allText).toContain("hello world");
    });
  });

  // -------------------------------------------------------------------
  // Markdown block boundaries
  // -------------------------------------------------------------------

  describe("block boundaries", () => {
    it("flushes block on blank line", () => {
      const proc = new StreamTextProcessor();
      const out1 = proc.processText("paragraph one\n");
      const out2 = proc.processText("\n"); // blank line = boundary
      // Should have rendered paragraph one
      const lines = collectLines([out1, out2]);
      expect(lines.length).toBeGreaterThan(0);
    });

    it("preserves blank line as spacing after block flush", () => {
      const proc = new StreamTextProcessor();
      proc.processText("paragraph one\n");
      const out = proc.processText("\n");
      // Last appended line should be the spacing blank
      const last = out.appendLines[out.appendLines.length - 1];
      expect(last.text).toBe(" ");
      expect(last.style).toBe("text");
    });

    it("flushes before heading transitions", () => {
      const proc = new StreamTextProcessor();
      proc.processText("some text\n");
      const out = proc.processText("## Heading\n");
      // Should have flushed "some text" before starting the heading block
      const lines = collectLines([out]);
      expect(lines.length).toBeGreaterThan(0);
    });

    it("does not flush on blank lines inside code blocks", () => {
      const proc = new StreamTextProcessor();
      const out1 = proc.processText("```\n");
      const out2 = proc.processText("code line\n");
      const out3 = proc.processText("\n"); // blank line inside code fence
      const out4 = proc.processText("more code\n");
      const _out5 = proc.processText("```\n");
      // No block boundary was triggered inside the fence
      const midLines = collectLines([out1, out2, out3, out4]);
      // All lines inside code block should still be buffered, not rendered
      // (no block boundary triggered by the blank line)
      expect(midLines).toEqual([]);
      // After closing fence, content is still in block buffer
      const flush = proc.flushAll();
      const allText = texts(flush.appendLines).join("\n");
      expect(allText).toContain("code line");
      expect(allText).toContain("more code");
    });
  });

  // -------------------------------------------------------------------
  // Code fence tracking
  // -------------------------------------------------------------------

  describe("code fence tracking", () => {
    it("tracks opening and closing fences", () => {
      const proc = new StreamTextProcessor();
      proc.processText("before\n\n");
      proc.processText("```js\nconst x = 1;\n```\n");
      const flush = proc.flushAll();
      const allText = texts(flush.appendLines).join("\n");
      expect(allText).toContain("const x = 1");
    });

    it("closes unterminated code fences on flushAll", () => {
      const proc = new StreamTextProcessor();
      proc.processText("```\nunterminated code\n");
      // flushAll should close the fence so markdown doesn't choke
      const flush = proc.flushAll();
      expect(flush.appendLines.length).toBeGreaterThan(0);
      // Should contain the code content
      const allText = texts(flush.appendLines).join("\n");
      expect(allText).toContain("unterminated code");
    });

    it("handles indented code fences", () => {
      const proc = new StreamTextProcessor();
      proc.processText("  ```\n  indented\n  ```\n");
      const flush = proc.flushAll();
      const allText = texts(flush.appendLines).join("\n");
      expect(allText).toContain("indented");
    });
  });

  // -------------------------------------------------------------------
  // Raw text mode (no contentWidth)
  // -------------------------------------------------------------------

  describe("raw text mode (no contentWidth)", () => {
    it("outputs raw lines when contentWidth is not set", () => {
      const proc = new StreamTextProcessor(); // no contentWidth
      proc.processText("hello world\n");
      const flush = proc.flushAll();
      expect(flush.appendLines).toEqual([{ text: "hello world", style: "text" }]);
    });

    it("filters empty lines in raw mode", () => {
      const proc = new StreamTextProcessor();
      proc.processText("line one\n\n");
      const flush = proc.flushAll();
      // The blank line triggers a block boundary, so "line one" is flushed
      // The remaining block buffer is empty, so flushAll adds nothing more
      const allLines = flush.appendLines.filter((l) => l.text.trim() !== "");
      expect(allLines.length).toBe(0); // "line one" was already flushed by the blank line
    });
  });

  // -------------------------------------------------------------------
  // Markdown rendering (with contentWidth)
  // -------------------------------------------------------------------

  describe("markdown rendering", () => {
    it("renders markdown when contentWidth is set", () => {
      const proc = new StreamTextProcessor(80);
      proc.processText("**bold text**\n");
      const flush = proc.flushAll();
      // Rendered markdown should contain ANSI bold codes or the text itself
      const allText = texts(flush.appendLines).join("\n");
      expect(allText).toContain("bold text");
    });

    it("renders lists", () => {
      const proc = new StreamTextProcessor(80);
      proc.processText("- item one\n- item two\n");
      const flush = proc.flushAll();
      const allText = texts(flush.appendLines).join("\n");
      expect(allText).toContain("item one");
      expect(allText).toContain("item two");
    });

    it("falls back to raw text on render error", () => {
      // We can't easily trigger a render error, but we can verify
      // the raw text path works with contentWidth = 0 (edge case)
      const proc = new StreamTextProcessor(1);
      proc.processText("hello\n");
      const flush = proc.flushAll();
      expect(flush.appendLines.length).toBeGreaterThan(0);
    });
  });

  // -------------------------------------------------------------------
  // Tool tracking
  // -------------------------------------------------------------------

  describe("tool tracking", () => {
    it("starts a new tool streak", () => {
      const proc = new StreamTextProcessor();
      const out = proc.processItem({ text: "[Read]", style: "tool" });
      expect(out.appendLines).toHaveLength(1);
      expect(out.appendLines[0].text).toBe("read");
      expect(out.appendLines[0].style).toBe("tool");
      expect(out.updateLastLine).toBeUndefined();
    });

    it("updates counter on consecutive tools", () => {
      const proc = new StreamTextProcessor();
      proc.processItem({ text: "[Read]", style: "tool" });
      const out2 = proc.processItem({ text: "[Read]", style: "tool" });
      expect(out2.appendLines).toHaveLength(0);
      expect(out2.updateLastLine).toBeDefined();
      expect(out2.updateLastLine!.text).toBe("read 2");
    });

    it("tracks multiple tool types in a streak", () => {
      const proc = new StreamTextProcessor();
      proc.processItem({ text: "[Read]", style: "tool" });
      proc.processItem({ text: "[Read]", style: "tool" });
      const out3 = proc.processItem({ text: "[Write]", style: "tool" });
      expect(out3.updateLastLine!.text).toBe("read 2, write");
    });

    it("resets streak on non-tool items", () => {
      const proc = new StreamTextProcessor();
      proc.processItem({ text: "[Read]", style: "tool" });
      proc.processItem({ text: "[Read]", style: "tool" });
      // Non-tool item breaks the streak
      proc.processItem({ text: "some output", style: "text" });
      // Start new streak
      const out = proc.processItem({ text: "[Write]", style: "tool" });
      expect(out.appendLines).toHaveLength(1);
      expect(out.appendLines[0].text).toBe("write");
      expect(out.updateLastLine).toBeUndefined();
    });

    it("tracks lastTool", () => {
      const proc = new StreamTextProcessor();
      expect(proc.lastTool).toBe("");
      proc.processItem({ text: "[Read]", style: "tool" });
      expect(proc.lastTool).toBe("Read");
      proc.processItem({ text: "[Write]", style: "tool" });
      expect(proc.lastTool).toBe("Write");
    });

    it("recognizes summary-style tool names without double-counting", () => {
      const proc = new StreamTextProcessor();
      // Tool use from assistant message
      proc.processItem({ text: "[Read]", style: "tool" });
      // Summary from tool_use_summary — should not increment count
      const out = proc.processItem({ text: "Read /path/to/file", style: "summary" });
      expect(proc.lastTool).toBe("Read");
      // Counter should still show "read" (count 1), not "read 2"
      expect(out.appendLines).toHaveLength(0);
      expect(out.updateLastLine).toBeUndefined();
    });

    it("skips system status messages", () => {
      const proc = new StreamTextProcessor();
      const out = proc.processItem({ text: "[system: task_progress]", style: "status" });
      expect(out.appendLines).toHaveLength(0);
    });

    it("passes through non-system status messages", () => {
      const proc = new StreamTextProcessor();
      const out = proc.processItem({ text: "Session started", style: "status" });
      expect(out.appendLines).toHaveLength(1);
      expect(out.appendLines[0].text).toBe("Session started");
    });
  });

  // -------------------------------------------------------------------
  // flushAll
  // -------------------------------------------------------------------

  describe("flushAll", () => {
    it("flushes incomplete text buffer", () => {
      const proc = new StreamTextProcessor();
      proc.processText("incomplete line without newline");
      const flush = proc.flushAll();
      const allText = texts(flush.appendLines).join("\n");
      expect(allText).toContain("incomplete line without newline");
    });

    it("clears partial on flush", () => {
      const proc = new StreamTextProcessor();
      proc.processText("some text");
      expect(proc.processText("").partial).toBe("some text");
      const flush = proc.flushAll();
      expect(flush.partial).toBe("");
    });

    it("breaks tool streak on flush", () => {
      const proc = new StreamTextProcessor();
      proc.processItem({ text: "[Read]", style: "tool" });
      proc.processItem({ text: "[Read]", style: "tool" });
      proc.flushAll();
      // Next tool should start a new streak
      const out = proc.processItem({ text: "[Read]", style: "tool" });
      expect(out.appendLines).toHaveLength(1);
      expect(out.appendLines[0].text).toBe("read");
    });

    it("is idempotent when called multiple times", () => {
      const proc = new StreamTextProcessor();
      proc.processText("hello\n");
      const flush1 = proc.flushAll();
      const flush2 = proc.flushAll();
      expect(flush1.appendLines.length).toBeGreaterThan(0);
      expect(flush2.appendLines).toEqual([]);
    });
  });

  // -------------------------------------------------------------------
  // Mixed operations
  // -------------------------------------------------------------------

  describe("mixed text and tool operations", () => {
    it("flushes text before processing tool items", () => {
      const proc = new StreamTextProcessor();
      proc.processText("some output\n");
      const out = proc.processItem({ text: "[Read]", style: "tool" });
      // The text should have been flushed
      const textLines = out.appendLines.filter((l) => l.style === "text");
      expect(textLines.length).toBeGreaterThan(0);
    });

    it("handles interleaved text and tools", () => {
      const proc = new StreamTextProcessor();
      // Text → tool → text → tool → flush
      const out1 = proc.processText("first output\n");
      const out2 = proc.processItem({ text: "[Read]", style: "tool" });
      const out3 = proc.processText("second output\n");
      const out4 = proc.processItem({ text: "[Write]", style: "tool" });
      const out5 = proc.flushAll();
      // Collect all text lines across all operations
      const allTextLines = collectLines([out1, out2, out3, out4, out5]).filter(
        (l) => l.style === "text",
      );
      const allText = texts(allTextLines).join("\n");
      expect(allText).toContain("first output");
      expect(allText).toContain("second output");
    });

    it("handles summary items with output tracking", () => {
      const proc = new StreamTextProcessor();
      proc.processText("some text\n");
      const _out = proc.processItem({
        text: "Read /path/to/file.ts",
        style: "summary",
      });
      // Summary is a tool-like item, so text should be flushed
      expect(proc.lastTool).toBe("Read");
    });
  });

  // -------------------------------------------------------------------
  // Content width updates
  // -------------------------------------------------------------------

  describe("content width", () => {
    it("can update content width dynamically", () => {
      const proc = new StreamTextProcessor(80);
      proc.contentWidth = 40;
      proc.processText("**bold**\n");
      const flush = proc.flushAll();
      // Should still render markdown (just at different width)
      expect(flush.appendLines.length).toBeGreaterThan(0);
    });

    it("switches to raw mode when width is cleared", () => {
      const proc = new StreamTextProcessor(80);
      proc.contentWidth = undefined;
      proc.processText("hello world\n");
      const flush = proc.flushAll();
      expect(flush.appendLines).toEqual([{ text: "hello world", style: "text" }]);
    });
  });
});
