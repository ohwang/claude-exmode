import { Box, useInput } from "ink";
import React, { useCallback, useState } from "react";
import type { SessionHandle } from "../agent/fork-session.js";
import { formatDuration } from "../util/format.js";
import { type SessionStats, SessionStream } from "./session-stream.js";
import { SplitPane } from "./split-pane.js";

function formatFooter(s: SessionStats): string {
  const dur = formatDuration(s.durationMs);
  const cost = s.cost > 0 ? ` | $${s.cost.toFixed(2)}` : "";
  const status = s.error ? "ERROR" : "DONE";
  return `${s.turns} turns | ${dur}${cost} · ${status}`;
}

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
  const [focus, setFocus] = useState<"A" | "B">("A");

  const handleDoneA = useCallback(() => setDoneA(true), []);
  const handleDoneB = useCallback(() => setDoneB(true), []);

  // Use a simpler completion check via effect on done flags
  React.useEffect(() => {
    if (doneA && doneB && statsA && statsB) {
      onComplete(statsA, statsB);
    }
  }, [doneA, doneB, statsA, statsB, onComplete]);

  // Focus switching — active once at least one session is done
  useInput(
    (input, key) => {
      if (input === "h" || key.leftArrow) setFocus("A");
      if (input === "l" || key.rightArrow) setFocus("B");
      if (input === "\t") setFocus((f) => (f === "A" ? "B" : "A"));
    },
    { isActive: doneA || doneB },
  );

  const scrollActive = doneA || doneB;

  return (
    <Box flexDirection="column" flexGrow={1}>
      <SplitPane
        leftTitle={scrollActive && doneA ? `${focus === "A" ? "▸ " : ""}Prompt A` : "Prompt A"}
        rightTitle={scrollActive && doneB ? `${focus === "B" ? "▸ " : ""}Prompt B` : "Prompt B"}
        leftFooter={doneA && statsA ? formatFooter(statsA) : undefined}
        rightFooter={doneB && statsB ? formatFooter(statsB) : undefined}
        leftBorderColor={scrollActive && focus !== "A" ? "gray" : "blue"}
        rightBorderColor={scrollActive && focus !== "B" ? "gray" : "green"}
        left={
          <SessionStream
            handle={handleA}
            onStats={setStatsA}
            onDone={handleDoneA}
            focused={focus === "A"}
          />
        }
        right={
          <SessionStream
            handle={handleB}
            onStats={setStatsB}
            onDone={handleDoneB}
            focused={focus === "B"}
          />
        }
      />
    </Box>
  );
}
