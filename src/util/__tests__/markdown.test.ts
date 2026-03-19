import { beforeEach, describe, expect, it } from "vitest";
import { clearMarkedCache, markedCacheSize, renderMarkdown } from "../markdown.js";

describe("renderMarkdown", () => {
  beforeEach(() => {
    clearMarkedCache();
  });

  it("renders markdown to ANSI text", () => {
    const result = renderMarkdown("**bold**", 80);
    expect(result).toBeTruthy();
    expect(result.length).toBeGreaterThan(0);
  });

  it("caches Marked instances by width", () => {
    expect(markedCacheSize()).toBe(0);

    renderMarkdown("hello", 80);
    expect(markedCacheSize()).toBe(1);

    // Same width — should reuse cached instance
    renderMarkdown("world", 80);
    expect(markedCacheSize()).toBe(1);

    // Different width — should create new instance
    renderMarkdown("hello", 60);
    expect(markedCacheSize()).toBe(2);
  });

  it("produces consistent output for same width", () => {
    const a = renderMarkdown("# Title\n\nParagraph text.", 80);
    const b = renderMarkdown("# Title\n\nParagraph text.", 80);
    expect(a).toBe(b);
  });

  it("clearMarkedCache resets the cache", () => {
    renderMarkdown("test", 80);
    renderMarkdown("test", 60);
    expect(markedCacheSize()).toBe(2);

    clearMarkedCache();
    expect(markedCacheSize()).toBe(0);
  });
});
