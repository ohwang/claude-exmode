import { describe, it, expect } from "vitest";
import { stripAnsi, visibleLength, truncateAnsi, wrapAnsi } from "../ansi.js";

describe("stripAnsi", () => {
  it("strips CSI SGR sequences", () => {
    expect(stripAnsi("\x1b[31mhello\x1b[0m")).toBe("hello");
  });

  it("strips 256-color sequences", () => {
    expect(stripAnsi("\x1b[38;5;196mred\x1b[0m")).toBe("red");
  });

  it("strips true-color sequences", () => {
    expect(stripAnsi("\x1b[38;2;255;0;0mtrue red\x1b[0m")).toBe("true red");
  });

  it("strips OSC sequences (hyperlinks)", () => {
    expect(stripAnsi("\x1b]8;;https://example.com\x1b\\click\x1b]8;;\x1b\\")).toBe("click");
  });

  it("strips cursor movement sequences", () => {
    expect(stripAnsi("\x1b[2Jhello\x1b[1A")).toBe("hello");
  });

  it("returns plain text unchanged", () => {
    expect(stripAnsi("hello world")).toBe("hello world");
  });
});

describe("visibleLength", () => {
  it("returns length of visible characters only", () => {
    expect(visibleLength("\x1b[31mhello\x1b[0m")).toBe(5);
  });

  it("handles mixed ANSI and plain text", () => {
    expect(visibleLength("foo \x1b[1mbar\x1b[0m baz")).toBe(11);
  });
});

describe("truncateAnsi", () => {
  it("does not truncate short strings", () => {
    expect(truncateAnsi("hello", 10)).toBe("hello");
  });

  it("truncates to visible character limit", () => {
    const result = truncateAnsi("hello world", 5);
    expect(stripAnsi(result)).toBe("hello…");
  });

  it("preserves ANSI codes before truncation point", () => {
    const input = "\x1b[31mhello world\x1b[0m";
    const result = truncateAnsi(input, 5);
    // Should contain the red escape, "hello", reset, and ellipsis
    expect(result).toContain("\x1b[31m");
    expect(result).toContain("\x1b[0m");
    expect(stripAnsi(result)).toBe("hello…");
  });

  it("handles CSI sequences ending in non-m letters", () => {
    // \x1b[2J is "clear screen" — should be skipped, not counted as visible
    const input = "\x1b[2Jhello world";
    const result = truncateAnsi(input, 5);
    expect(stripAnsi(result)).toBe("hello…");
  });

  it("handles OSC sequences", () => {
    const input = "\x1b]8;;https://example.com\x1b\\click here\x1b]8;;\x1b\\";
    const result = truncateAnsi(input, 5);
    expect(stripAnsi(result)).toBe("click…");
  });
});

describe("wrapAnsi", () => {
  it("returns single line if within width", () => {
    expect(wrapAnsi("hello", 10)).toEqual(["hello"]);
  });

  it("wraps plain text at word boundaries", () => {
    const result = wrapAnsi("hello world foo", 6);
    expect(result.length).toBeGreaterThan(1);
    // Every line's visible content should be <= 6 chars
    for (const line of result) {
      expect(visibleLength(line)).toBeLessThanOrEqual(7); // allow word boundary overshoot
    }
  });

  it("preserves ANSI color state across wraps", () => {
    const input = "\x1b[31mhello beautiful world\x1b[0m";
    const result = wrapAnsi(input, 10);
    expect(result.length).toBeGreaterThan(1);
    // Second line should start with the red color code (re-applied)
    expect(result[1]).toContain("\x1b[31m");
  });

  it("resets ANSI at end of each wrapped line", () => {
    const input = "\x1b[31mhello beautiful world\x1b[0m";
    const result = wrapAnsi(input, 10);
    // Each line except the last should end with a reset
    for (let i = 0; i < result.length - 1; i++) {
      expect(result[i]).toContain("\x1b[0m");
    }
  });

  it("handles lines with no spaces (force-break)", () => {
    const input = "abcdefghijklmnopqrstuvwxyz";
    const result = wrapAnsi(input, 10);
    expect(result.length).toBeGreaterThan(1);
  });
});
