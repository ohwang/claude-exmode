import React from "react";
import { Box, Text } from "ink";

export type Phase = "review" | "executing" | "comparing" | "judging" | "adopting";

const hints: Record<Phase, Array<{ key: string; label: string }>> = {
  review: [
    { key: "e", label: "Edit A" },
    { key: "E", label: "Edit B" },
    { key: "Enter", label: "Execute" },
    { key: "Esc", label: "Abort" },
  ],
  executing: [
    { key: "Ctrl+C", label: "Interrupt" },
  ],
  comparing: [
    { key: "a", label: "Pick A" },
    { key: "b", label: "Pick B" },
    { key: "J", label: "Ask AI Judge" },
    { key: "j/k", label: "Scroll" },
    { key: "h/l", label: "Focus pane" },
    { key: "Esc", label: "Abort" },
  ],
  judging: [
    { key: "Ctrl+C", label: "Interrupt" },
  ],
  adopting: [],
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
