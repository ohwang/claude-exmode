import { Box, Text } from "ink";
import React from "react";

export type Phase =
  | "review"
  | "executing"
  | "comparing"
  | "judge-setup"
  | "judging"
  | "combining"
  | "adopting"
  | "adopt-error";

const hints: Record<Phase, Array<{ key: string; label: string }>> = {
  review: [
    { key: "e", label: "Edit A" },
    { key: "E", label: "Edit B" },
    { key: "Enter", label: "Execute" },
    { key: "D", label: "Diagnostic" },
    { key: "Esc", label: "Abort" },
  ],
  executing: [
    { key: "j/k", label: "Scroll" },
    { key: "h/l", label: "Focus" },
    { key: "D", label: "Diagnostic" },
    { key: "Ctrl+C", label: "Interrupt" },
  ],
  comparing: [
    { key: "a", label: "Pick A" },
    { key: "b", label: "Pick B" },
    { key: "J", label: "AI Judge" },
    { key: "C", label: "Combine" },
    { key: "j/k", label: "Scroll" },
    { key: "d/u", label: "Page" },
    { key: "h/l", label: "Focus" },
    { key: "D", label: "Diagnostic" },
    { key: "Esc", label: "Abort" },
  ],
  "judge-setup": [
    { key: "1/2/3", label: "Select template" },
    { key: "e", label: "Edit criteria" },
    { key: "j/k", label: "Scroll preview" },
    { key: "Enter", label: "Launch judge" },
    { key: "D", label: "Diagnostic" },
    { key: "Esc", label: "Back" },
  ],
  combining: [
    { key: "j/k", label: "Scroll" },
    { key: "d/u", label: "Page" },
    { key: "Enter", label: "Accept" },
    { key: "D", label: "Diagnostic" },
    { key: "Ctrl+C", label: "Interrupt" },
  ],
  judging: [
    { key: "j/k", label: "Scroll" },
    { key: "d/u", label: "Page" },
    { key: "Enter", label: "Back to comparison" },
    { key: "D", label: "Diagnostic" },
    { key: "Ctrl+C", label: "Interrupt" },
  ],
  adopting: [],
  "adopt-error": [
    { key: "r", label: "Retry" },
    { key: "k", label: "Keep worktrees & exit" },
    { key: "q", label: "Cleanup & exit" },
  ],
};

interface KeyHintProps {
  phase: Phase;
}

export function KeyHint({ phase }: KeyHintProps) {
  const items = hints[phase];
  if (items.length === 0) return null;

  return (
    <Box>
      <Text dimColor>
        {items.map((item, i) => (
          <React.Fragment key={item.key}>
            {i > 0 && "  "}
            <Text bold>[{item.key}]</Text> {item.label}
          </React.Fragment>
        ))}
      </Text>
    </Box>
  );
}
