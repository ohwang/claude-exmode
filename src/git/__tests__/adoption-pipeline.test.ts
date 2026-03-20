import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commitWorktreeChanges } from "../commit-worktree.js";
import { copyUntrackedFiles } from "../copy-untracked.js";
import { collectDiff } from "../diff.js";
import { getHead, mergeWinner, softResetTo } from "../merge.js";
import { seedWorktreeFromStash, stashDirtyState, stashPop } from "../stash.js";

/** Creates a temp git repo with an initial commit. */
function createTestRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "exmode-test-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@test.com"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir, stdio: "ignore" });
  writeFileSync(join(dir, "initial.txt"), "initial content\n");
  execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "initial"], { cwd: dir, stdio: "ignore" });
  return dir;
}

/** Creates a worktree branch simulating what createWorktrees does. */
function createWorktree(projectDir: string, branch: string): string {
  const wtPath = mkdtempSync(join(tmpdir(), "exmode-wt-"));
  rmSync(wtPath, { recursive: true }); // git worktree add needs a non-existing path
  execFileSync("git", ["worktree", "add", "-b", branch, wtPath, "HEAD"], {
    cwd: projectDir,
    stdio: "ignore",
  });
  return wtPath;
}

function cleanupWorktree(projectDir: string, wtPath: string, branch: string) {
  try {
    execFileSync("git", ["worktree", "remove", "--force", wtPath], {
      cwd: projectDir,
      stdio: "ignore",
    });
  } catch {}
  try {
    execFileSync("git", ["branch", "-D", branch], { cwd: projectDir, stdio: "ignore" });
  } catch {}
  try {
    execFileSync("git", ["worktree", "prune"], { cwd: projectDir, stdio: "ignore" });
  } catch {}
}

describe("adoption pipeline", () => {
  let repoDir: string;

  beforeEach(() => {
    repoDir = createTestRepo();
  });

  afterEach(() => {
    rmSync(repoDir, { recursive: true, force: true });
  });

  it("detects tracked file changes in a worktree branch", async () => {
    const branch = "exmode/test/a";
    const wtPath = createWorktree(repoDir, branch);

    try {
      // Simulate a forked session modifying a tracked file
      writeFileSync(join(wtPath, "initial.txt"), "modified content\n");
      execFileSync("git", ["add", "."], { cwd: wtPath, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "modify file"], { cwd: wtPath, stdio: "ignore" });

      const diff = await collectDiff(repoDir, branch, wtPath);
      expect(diff.filesChanged).toBe(1);
      expect(diff.changedFiles).toContain("initial.txt");
      expect(diff.insertions).toBeGreaterThan(0);
    } finally {
      cleanupWorktree(repoDir, wtPath, branch);
    }
  });

  it("detects untracked files in a worktree", async () => {
    const branch = "exmode/test/a";
    const wtPath = createWorktree(repoDir, branch);

    try {
      // Simulate a forked session creating a new file without git-adding it
      writeFileSync(join(wtPath, "research-survey.md"), "# Research\nSome findings\n");

      const diff = await collectDiff(repoDir, branch, wtPath);
      expect(diff.untrackedFiles).toContain("research-survey.md");
      expect(diff.filesChanged).toBe(1);
      expect(diff.changedFiles).toContain("research-survey.md");
    } finally {
      cleanupWorktree(repoDir, wtPath, branch);
    }
  });

  it("detects both tracked and untracked changes together", async () => {
    const branch = "exmode/test/a";
    const wtPath = createWorktree(repoDir, branch);

    try {
      // Modify a tracked file and commit
      writeFileSync(join(wtPath, "initial.txt"), "modified\n");
      execFileSync("git", ["add", "."], { cwd: wtPath, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "edit"], { cwd: wtPath, stdio: "ignore" });

      // Create an untracked file
      writeFileSync(join(wtPath, "new-file.txt"), "hello\n");

      const diff = await collectDiff(repoDir, branch, wtPath);
      expect(diff.filesChanged).toBe(2);
      expect(diff.changedFiles).toContain("initial.txt");
      expect(diff.changedFiles).toContain("new-file.txt");
      expect(diff.untrackedFiles).toEqual(["new-file.txt"]);
    } finally {
      cleanupWorktree(repoDir, wtPath, branch);
    }
  });

  it("copies untracked files from worktree to project dir", async () => {
    const branch = "exmode/test/a";
    const wtPath = createWorktree(repoDir, branch);

    try {
      // Create untracked files including one in a subdirectory
      writeFileSync(join(wtPath, "report.md"), "# Report\n");
      mkdirSync(join(wtPath, "docs"), { recursive: true });
      writeFileSync(join(wtPath, "docs", "notes.md"), "notes\n");

      const diff = await collectDiff(repoDir, branch, wtPath);
      const copied = copyUntrackedFiles(wtPath, repoDir, diff.untrackedFiles);

      expect(copied).toContain("report.md");
      expect(copied).toContain("docs/notes.md");
      expect(readFileSync(join(repoDir, "report.md"), "utf-8")).toBe("# Report\n");
      expect(readFileSync(join(repoDir, "docs", "notes.md"), "utf-8")).toBe("notes\n");
    } finally {
      cleanupWorktree(repoDir, wtPath, branch);
      // Clean up copied files
      try {
        rmSync(join(repoDir, "report.md"));
      } catch {}
      try {
        rmSync(join(repoDir, "docs"), { recursive: true });
      } catch {}
    }
  });

  it("merges tracked changes via fast-forward", () => {
    const branch = "exmode/test/a";
    const wtPath = createWorktree(repoDir, branch);

    try {
      writeFileSync(join(wtPath, "initial.txt"), "modified\n");
      execFileSync("git", ["add", "."], { cwd: wtPath, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "edit"], { cwd: wtPath, stdio: "ignore" });

      const result = mergeWinner(repoDir, branch, "A");
      expect(result.success).toBe(true);
      expect(result.method).toBe("fast-forward");

      // Verify the change is in main
      const content = readFileSync(join(repoDir, "initial.txt"), "utf-8");
      expect(content).toBe("modified\n");
    } finally {
      cleanupWorktree(repoDir, wtPath, branch);
    }
  });

  it("falls back to regular merge when fast-forward is not possible", () => {
    const branch = "exmode/test/a";
    const wtPath = createWorktree(repoDir, branch);

    try {
      // Create a commit on main so fast-forward is impossible
      writeFileSync(join(repoDir, "other.txt"), "main change\n");
      execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "main diverges"], { cwd: repoDir, stdio: "ignore" });

      // Create a commit on the worktree branch
      writeFileSync(join(wtPath, "initial.txt"), "worktree change\n");
      execFileSync("git", ["add", "."], { cwd: wtPath, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "branch edit"], { cwd: wtPath, stdio: "ignore" });

      const result = mergeWinner(repoDir, branch, "A");
      expect(result.success).toBe(true);
      expect(result.method).toBe("merge");
    } finally {
      cleanupWorktree(repoDir, wtPath, branch);
    }
  });

  it("reports conflicts when both sides edit the same file", () => {
    const branch = "exmode/test/a";
    const wtPath = createWorktree(repoDir, branch);

    try {
      // Edit same file on main
      writeFileSync(join(repoDir, "initial.txt"), "main version\n");
      execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "main edit"], { cwd: repoDir, stdio: "ignore" });

      // Edit same file on branch
      writeFileSync(join(wtPath, "initial.txt"), "branch version\n");
      execFileSync("git", ["add", "."], { cwd: wtPath, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "branch edit"], { cwd: wtPath, stdio: "ignore" });

      const result = mergeWinner(repoDir, branch, "A");
      expect(result.success).toBe(false);
      expect(result.method).toBe("none");
      expect(result.conflictFiles).toContain("initial.txt");
    } finally {
      cleanupWorktree(repoDir, wtPath, branch);
    }
  });

  it("stash captures dirty state and pop restores it", () => {
    // Make uncommitted changes
    writeFileSync(join(repoDir, "dirty.txt"), "uncommitted\n");

    const result = stashDirtyState(repoDir);
    expect(result.stashed).toBe(true);

    // Verify working tree is clean after stash
    const status = execFileSync("git", ["status", "--porcelain"], {
      cwd: repoDir,
      encoding: "utf-8",
    }).trim();
    expect(status).toBe("");

    // Pop and verify changes are back
    stashPop(repoDir);
    expect(existsSync(join(repoDir, "dirty.txt"))).toBe(true);
  });

  it("stash is no-op on clean working tree", () => {
    const result = stashDirtyState(repoDir);
    expect(result.stashed).toBe(false);
  });

  it("seedWorktreeFromStash applies stash and commits in worktree", () => {
    // Create dirty state and stash it
    writeFileSync(join(repoDir, "wip.txt"), "work in progress\n");
    const result = stashDirtyState(repoDir);
    expect(result.stashed).toBe(true);

    // Create worktree from clean HEAD
    const branch = "exmode/test/seed";
    const wtPath = createWorktree(repoDir, branch);

    try {
      const seedSha = seedWorktreeFromStash(wtPath);
      expect(seedSha).toBeTruthy();

      // Worktree should have the dirty file committed
      expect(existsSync(join(wtPath, "wip.txt"))).toBe(true);
      expect(readFileSync(join(wtPath, "wip.txt"), "utf-8")).toBe("work in progress\n");

      // Working tree in worktree should be clean (everything committed)
      const wtStatus = execFileSync("git", ["status", "--porcelain"], {
        cwd: wtPath,
        encoding: "utf-8",
      }).trim();
      expect(wtStatus).toBe("");

      // Pop stash on main to restore
      stashPop(repoDir);
      expect(existsSync(join(repoDir, "wip.txt"))).toBe(true);
    } finally {
      cleanupWorktree(repoDir, wtPath, branch);
    }
  });

  describe("full adoption pipeline", () => {
    it("end-to-end: tracked changes are merged and worktree cleaned up", async () => {
      const branchA = "exmode/test/a";
      const branchB = "exmode/test/b";
      const wtA = createWorktree(repoDir, branchA);
      const wtB = createWorktree(repoDir, branchB);

      try {
        // Session A: modifies a file
        writeFileSync(join(wtA, "initial.txt"), "approach A\n");
        execFileSync("git", ["add", "."], { cwd: wtA, stdio: "ignore" });
        execFileSync("git", ["commit", "-m", "A's changes"], { cwd: wtA, stdio: "ignore" });

        // Session B: creates a new file
        writeFileSync(join(wtB, "new-feature.ts"), "export const x = 1;\n");
        execFileSync("git", ["add", "."], { cwd: wtB, stdio: "ignore" });
        execFileSync("git", ["commit", "-m", "B's changes"], { cwd: wtB, stdio: "ignore" });

        // Collect diffs
        const [diffA, diffB] = await Promise.all([
          collectDiff(repoDir, branchA, wtA),
          collectDiff(repoDir, branchB, wtB),
        ]);
        expect(diffA.filesChanged).toBe(1);
        expect(diffB.filesChanged).toBe(1);

        // Pick winner A — merge
        const merge = mergeWinner(repoDir, branchA, "A");
        expect(merge.success).toBe(true);

        // Verify A's changes landed
        expect(readFileSync(join(repoDir, "initial.txt"), "utf-8")).toBe("approach A\n");
        // Verify B's changes did NOT land
        expect(existsSync(join(repoDir, "new-feature.ts"))).toBe(false);
      } finally {
        cleanupWorktree(repoDir, wtA, branchA);
        cleanupWorktree(repoDir, wtB, branchB);
      }
    });

    it("end-to-end: untracked files from winner are copied before cleanup", async () => {
      const branchA = "exmode/test/a";
      const wtA = createWorktree(repoDir, branchA);

      try {
        // Session A creates untracked files (never git-added)
        writeFileSync(join(wtA, "research-survey.md"), "# Survey\nFindings here\n");
        mkdirSync(join(wtA, "output"), { recursive: true });
        writeFileSync(join(wtA, "output", "results.json"), '{"score": 42}\n');

        // Collect diff — should see untracked files
        const diff = await collectDiff(repoDir, branchA, wtA);
        expect(diff.untrackedFiles).toContain("research-survey.md");
        expect(diff.untrackedFiles).toContain("output/results.json");
        expect(diff.filesChanged).toBe(2);

        // Merge (nothing committed, so no git changes)
        const _merge = mergeWinner(repoDir, branchA, "A");

        // Copy untracked files BEFORE cleanup (this is the critical step)
        copyUntrackedFiles(wtA, repoDir, diff.untrackedFiles);

        // Now cleanup the worktree
        cleanupWorktree(repoDir, wtA, branchA);

        // Verify untracked files survived cleanup
        expect(existsSync(join(repoDir, "research-survey.md"))).toBe(true);
        expect(readFileSync(join(repoDir, "research-survey.md"), "utf-8")).toBe(
          "# Survey\nFindings here\n",
        );
        expect(existsSync(join(repoDir, "output", "results.json"))).toBe(true);
        expect(readFileSync(join(repoDir, "output", "results.json"), "utf-8")).toBe(
          '{"score": 42}\n',
        );
      } finally {
        // Clean up any remaining state
        try {
          cleanupWorktree(repoDir, wtA, branchA);
        } catch {}
        try {
          rmSync(join(repoDir, "research-survey.md"));
        } catch {}
        try {
          rmSync(join(repoDir, "output"), { recursive: true });
        } catch {}
      }
    });

    it("end-to-end: dirty worktree changes are committed before merge", async () => {
      const branchA = "exmode/test/a";
      const wtA = createWorktree(repoDir, branchA);

      try {
        // Session A modifies tracked files WITHOUT committing (dirty files)
        writeFileSync(join(wtA, "initial.txt"), "dirty change from session\n");
        // Session A also creates an untracked file
        writeFileSync(join(wtA, "new-hook.ts"), "export const hook = true;\n");

        // Before fix: dirty files would be lost. After fix: commitWorktreeChanges saves them.
        const committed = commitWorktreeChanges(wtA);
        expect(committed).toBe(true);

        // Now merge should pick up the committed changes
        const merge = mergeWinner(repoDir, branchA, "A");
        expect(merge.success).toBe(true);

        // Verify both dirty and untracked files landed in the main repo
        expect(readFileSync(join(repoDir, "initial.txt"), "utf-8")).toBe(
          "dirty change from session\n",
        );
        expect(readFileSync(join(repoDir, "new-hook.ts"), "utf-8")).toBe(
          "export const hook = true;\n",
        );
      } finally {
        cleanupWorktree(repoDir, wtA, branchA);
        try {
          rmSync(join(repoDir, "new-hook.ts"));
        } catch {}
      }
    });

    it("end-to-end: commitWorktreeChanges is no-op when all changes are already committed", () => {
      const branchA = "exmode/test/a";
      const wtA = createWorktree(repoDir, branchA);

      try {
        // Session A commits its own changes (well-behaved session)
        writeFileSync(join(wtA, "initial.txt"), "committed change\n");
        execFileSync("git", ["add", "."], { cwd: wtA, stdio: "ignore" });
        execFileSync("git", ["commit", "-m", "session commit"], { cwd: wtA, stdio: "ignore" });

        // commitWorktreeChanges should return false (nothing to commit)
        const committed = commitWorktreeChanges(wtA);
        expect(committed).toBe(false);

        // Merge still works
        const merge = mergeWinner(repoDir, branchA, "A");
        expect(merge.success).toBe(true);
        expect(readFileSync(join(repoDir, "initial.txt"), "utf-8")).toBe("committed change\n");
      } finally {
        cleanupWorktree(repoDir, wtA, branchA);
      }
    });

    it("end-to-end: soft-reset after merge leaves changes uncommitted", () => {
      const branchA = "exmode/test/a";
      const wtA = createWorktree(repoDir, branchA);

      try {
        const headBefore = getHead(repoDir);

        // Session makes changes (some committed, some dirty)
        writeFileSync(join(wtA, "initial.txt"), "session edit\n");
        writeFileSync(join(wtA, "new-file.ts"), "export const x = 1;\n");
        commitWorktreeChanges(wtA);

        const merge = mergeWinner(repoDir, branchA, "A");
        expect(merge.success).toBe(true);

        // Soft-reset: changes should be staged, no new commits
        softResetTo(repoDir, headBefore);

        // HEAD should be back where it was
        expect(getHead(repoDir)).toBe(headBefore);

        // Changes should be in working tree
        expect(readFileSync(join(repoDir, "initial.txt"), "utf-8")).toBe("session edit\n");
        expect(readFileSync(join(repoDir, "new-file.ts"), "utf-8")).toBe("export const x = 1;\n");

        // But no new commits in the log
        const log = execFileSync("git", ["log", "--oneline", "-3"], {
          cwd: repoDir,
          encoding: "utf-8",
        });
        expect(log).not.toContain("claude-exmode");
        expect(log).not.toContain("session");
      } finally {
        cleanupWorktree(repoDir, wtA, branchA);
      }
    });

    it("preserves external commits made on main while exmode is running", () => {
      // The stash-based flow never modifies main's commit history,
      // so external commits are naturally preserved.

      // Step 1: dirty state → stash
      writeFileSync(join(repoDir, "wip.txt"), "work in progress\n");
      const stashResult = stashDirtyState(repoDir);
      expect(stashResult.stashed).toBe(true);
      const cleanHead = stashResult.headSha;

      // Step 2: create worktree, seed with stash, pop stash on main
      const branchA = "exmode/test/a";
      const wtA = createWorktree(repoDir, branchA);

      try {
        seedWorktreeFromStash(wtA);
        stashPop(repoDir); // main is back to original state

        // Step 3: external commits on main (simulating another claude session)
        // First stash dirty state to allow commits
        execFileSync("git", ["stash", "push", "--include-untracked"], {
          cwd: repoDir,
          stdio: "ignore",
        });
        writeFileSync(join(repoDir, "external1.txt"), "external change 1\n");
        execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "ignore" });
        execFileSync("git", ["commit", "-m", "external commit 1"], {
          cwd: repoDir,
          stdio: "ignore",
        });
        writeFileSync(join(repoDir, "external2.txt"), "external change 2\n");
        execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "ignore" });
        execFileSync("git", ["commit", "-m", "external commit 2"], {
          cwd: repoDir,
          stdio: "ignore",
        });
        execFileSync("git", ["stash", "pop"], { cwd: repoDir, stdio: "ignore" });

        // Step 4: worktree session makes changes
        writeFileSync(join(wtA, "initial.txt"), "worktree change\n");
        commitWorktreeChanges(wtA);

        // Step 5: adoption flow (mirrors new adoptWinner in app.tsx)
        const preAdoptStash = stashDirtyState(repoDir);
        const headBefore = getHead(repoDir);
        const merge = mergeWinner(repoDir, branchA, "A");
        expect(merge.success).toBe(true);

        if (merge.success) {
          softResetTo(repoDir, headBefore);
        }
        if (preAdoptStash.stashed) {
          stashPop(repoDir);
        }

        // Step 6: verify correctness
        // All file changes must be present
        expect(existsSync(join(repoDir, "wip.txt"))).toBe(true);
        expect(existsSync(join(repoDir, "external1.txt"))).toBe(true);
        expect(existsSync(join(repoDir, "external2.txt"))).toBe(true);
        expect(readFileSync(join(repoDir, "initial.txt"), "utf-8")).toBe("worktree change\n");

        // External commits are preserved as real commits
        const logOutput = execFileSync("git", ["log", "--oneline"], {
          cwd: repoDir,
          encoding: "utf-8",
        });
        expect(logOutput).toContain("external commit 1");
        expect(logOutput).toContain("external commit 2");

        // No exmode temp commit in history
        expect(logOutput).not.toContain("temp commit");
      } finally {
        cleanupWorktree(repoDir, wtA, branchA);
      }
    });

    it("end-to-end: stash-based adoption preserves dirty state and session changes", () => {
      // User has uncommitted changes
      writeFileSync(join(repoDir, "wip.txt"), "work in progress\n");

      // Stash dirty state, create worktree, seed, pop
      const stashResult = stashDirtyState(repoDir);
      expect(stashResult.stashed).toBe(true);

      const branchA = "exmode/test/a";
      const wtA = createWorktree(repoDir, branchA);

      try {
        seedWorktreeFromStash(wtA);
        stashPop(repoDir);

        // Session makes changes in worktree
        writeFileSync(join(wtA, "initial.txt"), "session edit\n");
        commitWorktreeChanges(wtA);

        // Adoption: stash, merge, soft-reset, pop
        const preAdoptStash = stashDirtyState(repoDir);
        const headBefore = getHead(repoDir);
        const merge = mergeWinner(repoDir, branchA, "A");
        expect(merge.success).toBe(true);

        softResetTo(repoDir, headBefore);
        if (preAdoptStash.stashed) {
          stashPop(repoDir);
        }

        // Both user's WIP and session changes present
        expect(existsSync(join(repoDir, "wip.txt"))).toBe(true);
        expect(readFileSync(join(repoDir, "initial.txt"), "utf-8")).toBe("session edit\n");

        // No exmode commits in history
        const logOutput = execFileSync("git", ["log", "--oneline", "-3"], {
          cwd: repoDir,
          encoding: "utf-8",
        });
        expect(logOutput).not.toContain("claude-exmode");
      } finally {
        cleanupWorktree(repoDir, wtA, branchA);
      }
    });

    it("end-to-end: clean working tree skips stash entirely", () => {
      // No dirty state — stash should be skipped
      const stashResult = stashDirtyState(repoDir);
      expect(stashResult.stashed).toBe(false);

      const branchA = "exmode/test/a";
      const wtA = createWorktree(repoDir, branchA);

      try {
        // Session makes changes
        writeFileSync(join(wtA, "feature.ts"), "new feature\n");
        execFileSync("git", ["add", "."], { cwd: wtA, stdio: "ignore" });
        execFileSync("git", ["commit", "-m", "feature"], { cwd: wtA, stdio: "ignore" });

        // Adoption — no stash needed
        const headBefore = getHead(repoDir);
        const merge = mergeWinner(repoDir, branchA, "A");
        expect(merge.success).toBe(true);

        softResetTo(repoDir, headBefore);

        expect(existsSync(join(repoDir, "feature.ts"))).toBe(true);
        expect(readFileSync(join(repoDir, "feature.ts"), "utf-8")).toBe("new feature\n");
      } finally {
        cleanupWorktree(repoDir, wtA, branchA);
      }
    });
  });
});
