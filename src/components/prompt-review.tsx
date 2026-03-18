import React from "react";
import { Text } from "ink";
import { SplitPane } from "./split-pane.js";

interface PromptReviewProps {
  prompts: { a: string; b: string };
}

export function PromptReview({ prompts }: PromptReviewProps) {
  return (
    <SplitPane
      leftTitle="Approach A"
      rightTitle="Approach B"
      leftBorderColor="blue"
      rightBorderColor="green"
      left={<Text wrap="wrap">{prompts.a}</Text>}
      right={<Text wrap="wrap">{prompts.b}</Text>}
    />
  );
}
