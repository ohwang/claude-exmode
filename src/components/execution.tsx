import React, { useState, useCallback } from "react";
import { Box } from "ink";
import { SplitPane } from "./split-pane.js";
import { SessionStream, type SessionStats } from "./session-stream.js";
import { StatsBar } from "./stats-bar.js";
import type { SessionHandle } from "../agent/fork-session.js";

interface ExecutionProps {
  handleA: SessionHandle;
  handleB: SessionHandle;
  onComplete: (statsA: SessionStats, statsB: SessionStats) => void;
}

export function Execution({ handleA, handleB, onComplete }: ExecutionProps) {
  const [statsA, setStatsA] = useState<SessionStats | null>(null);
  const [statsB, setStatsB] = useState<SessionStats | null>(null);
  const [doneA, setDoneA] = useState(false);
  const [doneB, setDoneB] = useState(false);

  const handleDoneA = useCallback(() => setDoneA(true), []);
  const handleDoneB = useCallback(() => setDoneB(true), []);

  // Check if both are done (via refs to avoid stale closure)
  const checkComplete = useCallback(
    (which: "a" | "b", stats: SessionStats) => {
      if (which === "a") {
        setStatsA(stats);
        if (doneB && statsB) onComplete(stats, statsB);
      } else {
        setStatsB(stats);
        if (doneA && statsA) onComplete(statsA, stats);
      }
    },
    [doneA, doneB, statsA, statsB, onComplete],
  );

  // Use a simpler completion check via effect on done flags
  React.useEffect(() => {
    if (doneA && doneB && statsA && statsB) {
      onComplete(statsA, statsB);
    }
  }, [doneA, doneB, statsA, statsB, onComplete]);

  return (
    <Box flexDirection="column" flexGrow={1}>
      <SplitPane
        leftTitle="Approach A"
        rightTitle="Approach B"
        left={
          <SessionStream
            handle={handleA}
            onStats={setStatsA}
            onDone={handleDoneA}
          />
        }
        right={
          <SessionStream
            handle={handleB}
            onStats={setStatsB}
            onDone={handleDoneB}
          />
        }
      />
      <StatsBar a={statsA} b={statsB} />
    </Box>
  );
}
