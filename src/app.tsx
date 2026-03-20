import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { withFullScreen } from "fullscreen-ink";
import { Box, Text } from "ink";
import { CombineView } from "./components/combine-view.js";
import { Comparison } from "./components/comparison.js";
import { Diagnostic } from "./components/diagnostic.js";
import { Execution } from "./components/execution.js";
import { JudgeSetup } from "./components/judge-setup.js";
import { JudgeView } from "./components/judge-view.js";
import { KeyHint } from "./components/key-hint.js";
import { PromptReview } from "./components/prompt-review.js";
import { ZenEditorApp } from "./components/zen-editor.js";
import {
  type AppResult,
  type ComparisonSnapshot,
  useOrchestrator,
} from "./hooks/use-orchestrator.js";
import type { MarkerFile } from "./marker/protocol.js";
import type { ClaudeSession } from "./util/discover-session.js";
import { log } from "./util/logger.js";

const EXMODE_DIR = join(homedir(), ".claude-exmode");

// --- Exmode App (marker file exists) ---

interface AppProps {
  marker: MarkerFile;
  initialPrompts: { a: string; b: string };
  discoveredSession: ClaudeSession | null;
  onResult: (result: AppResult) => void;
  /** Restored snapshot when returning from judge criteria editing. */
  restoredSnapshot?: ComparisonSnapshot;
  /** Pre-loaded judge criteria text (after zen editor). */
  initialJudgeCriteria?: string;
  /** Which template was selected before editing. */
  initialJudgeSetupIndex?: number;
}

function App({
  marker,
  initialPrompts,
  discoveredSession,
  onResult,
  restoredSnapshot,
  initialJudgeCriteria,
  initialJudgeSetupIndex,
}: AppProps) {
  const {
    phase,
    prompts,
    handleA,
    handleB,
    finalStatsA,
    finalStatsB,
    diffA,
    diffB,
    judgeHandle,
    judgeResult,
    combineHandle,
    adoptionStatus,
    adoptionError,
    showDiagnostic,
    setShowDiagnostic,
    handleExecutionComplete,
    handleJudgeComplete,
    handleCombineComplete,
    judgeCriteria,
    judgeSetupIndex,
    handleJudgeLaunch,
    handleJudgeEdit,
    handleJudgeSetupCancel,
  } = useOrchestrator({
    marker,
    initialPrompts,
    onResult,
    restoredSnapshot,
    initialJudgeCriteria,
    initialJudgeSetupIndex,
  });

  return (
    <Box flexDirection="column" width="100%" height="100%">
      {/* Compact header — single line */}
      <Box>
        <Text bold color="cyan">
          exmode
        </Text>
        <Text dimColor> {marker.current_branch} </Text>
        {discoveredSession ? (
          <>
            <Text dimColor>({discoveredSession.sessionId.slice(0, 8)}</Text>
            <Text color="green"> pid={discoveredSession.pid}</Text>
            <Text dimColor>)</Text>
          </>
        ) : (
          <Text dimColor>({marker.parent_session_id.slice(0, 8)})</Text>
        )}
      </Box>

      {/* Phase content — takes all remaining space.
         Use display="none" instead of conditional rendering so that
         components (especially Execution with its stream consumers)
         stay mounted when the diagnostic overlay is shown. */}
      <Box flexDirection="column" flexGrow={1}>
        {showDiagnostic && (
          <Diagnostic
            marker={marker}
            discoveredSession={discoveredSession}
            onClose={() => setShowDiagnostic(false)}
          />
        )}

        <Box display={showDiagnostic ? "none" : "flex"} flexDirection="column" flexGrow={1}>
          {phase === "review" && <PromptReview prompts={prompts} />}

          {phase === "executing" && handleA && handleB && (
            <Execution handleA={handleA} handleB={handleB} onComplete={handleExecutionComplete} />
          )}

          {phase === "comparing" && finalStatsA && finalStatsB && diffA && diffB && (
            <Comparison
              statsA={finalStatsA}
              statsB={finalStatsB}
              diffA={diffA}
              diffB={diffB}
              judgeResult={judgeResult}
            />
          )}

          {phase === "judge-setup" && (
            <JudgeSetup
              initialCriteria={judgeCriteria ?? undefined}
              initialSelectedIndex={judgeSetupIndex}
              onLaunch={handleJudgeLaunch}
              onEdit={handleJudgeEdit}
              onCancel={handleJudgeSetupCancel}
            />
          )}

          {phase === "judging" && judgeHandle && (
            <JudgeView handle={judgeHandle} onComplete={handleJudgeComplete} />
          )}

          {phase === "combining" && combineHandle && (
            <CombineView handle={combineHandle} onComplete={handleCombineComplete} />
          )}

          {phase === "adopting" && (
            <Box>
              <Text>{adoptionStatus}</Text>
            </Box>
          )}

          {phase === "adopt-error" && adoptionError && (
            <Box flexDirection="column" paddingTop={1}>
              <Text color="red" bold>
                Adoption failed for {adoptionError.winner}
              </Text>
              <Box marginTop={1}>
                <Text wrap="wrap">{adoptionError.message}</Text>
              </Box>
              <Box marginTop={1} flexDirection="column">
                <Text dimColor>Worktrees are still intact:</Text>
                <Text> A: {adoptionError.worktreePathA}</Text>
                <Text> B: {adoptionError.worktreePathB}</Text>
              </Box>
            </Box>
          )}
        </Box>
      </Box>

      {/* Bottom bar — shortcuts (hidden when diagnostic is open, it has its own) */}
      {!showDiagnostic && <KeyHint phase={phase} />}
    </Box>
  );
}

// --- Exports ---

export async function runApp(
  marker: MarkerFile,
  discoveredSession?: ClaudeSession | null,
): Promise<string> {
  let prompts = { ...marker.prompts };
  let restoredSnapshot: ComparisonSnapshot | undefined;
  let initialJudgeCriteria: string | undefined;
  let initialJudgeSetupIndex: number | undefined;

  // eslint-disable-next-line no-constant-condition
  while (true) {
    let appResult: AppResult | null = null;

    const ink = withFullScreen(
      <App
        marker={marker}
        initialPrompts={prompts}
        discoveredSession={discoveredSession ?? null}
        onResult={(r) => (appResult = r)}
        restoredSnapshot={restoredSnapshot}
        initialJudgeCriteria={initialJudgeCriteria}
        initialJudgeSetupIndex={initialJudgeSetupIndex}
      />,
    );
    await ink.start();
    await ink.waitUntilExit();

    // Clear snapshot state so it's not reused on next iteration (unless set again below)
    restoredSnapshot = undefined;
    initialJudgeCriteria = undefined;
    initialJudgeSetupIndex = undefined;

    const result = appResult as AppResult | null;

    if (!result || result.type === "exit") {
      return result?.summary ?? "";
    }

    const { writeFileSync, mkdirSync } = await import("node:fs");
    mkdirSync(EXMODE_DIR, { recursive: true });

    if (result.type === "edit") {
      const which = result.which;
      prompts = { ...result.prompts };

      const tmpPath = join(EXMODE_DIR, `prompt-${which}.md`);
      writeFileSync(tmpPath, prompts[which], "utf-8");

      log.info(`Opening zen editor for prompt ${which.toUpperCase()}`);
      const zenInk = withFullScreen(
        <ZenEditorApp filePath={tmpPath} title={`Editing Prompt ${which.toUpperCase()}`} />,
      );
      await zenInk.start();
      await zenInk.waitUntilExit();

      try {
        const edited = readFileSync(tmpPath, "utf-8");
        prompts[which] = edited;
        log.info(`Prompt ${which.toUpperCase()} edited — ${edited.length} chars`);
      } catch {
        log.warn(`Failed to read back edited prompt ${which}`);
      }
    } else if (result.type === "edit-judge") {
      // Edit judge criteria via zen editor, then restart in judge-setup with snapshot
      const tmpPath = join(EXMODE_DIR, "judge-criteria.md");
      writeFileSync(tmpPath, result.criteria, "utf-8");

      log.info("Opening zen editor for judge criteria");
      const zenInk = withFullScreen(
        <ZenEditorApp filePath={tmpPath} title="Editing Judge Criteria" />,
      );
      await zenInk.start();
      await zenInk.waitUntilExit();

      let editedCriteria = result.criteria;
      try {
        editedCriteria = readFileSync(tmpPath, "utf-8");
        log.info(`Judge criteria edited — ${editedCriteria.length} chars`);
      } catch {
        log.warn("Failed to read back edited judge criteria");
      }

      // Restore state for next iteration
      prompts = { ...result.snapshot.prompts };
      restoredSnapshot = result.snapshot;
      initialJudgeCriteria = editedCriteria;
      initialJudgeSetupIndex = result.selectedIndex;
    }
  }
}

export async function runEditor(filePath: string): Promise<void> {
  const resolvedPath = resolve(filePath);
  const sizeBefore = statSync(resolvedPath, { throwIfNoEntry: false })?.size ?? -1;
  log.info(`runEditor: opening ${resolvedPath} (${sizeBefore} bytes)`);

  const ink = withFullScreen(<ZenEditorApp filePath={resolvedPath} title="Editing prompt" />);
  await ink.start();
  await ink.waitUntilExit();

  const sizeAfter = statSync(resolvedPath, { throwIfNoEntry: false })?.size ?? -1;
  log.info(`runEditor: closed — file is now ${sizeAfter} bytes (was ${sizeBefore})`);
  if (sizeBefore === sizeAfter) {
    log.warn("runEditor: file size unchanged — user may not have saved");
  }
}
