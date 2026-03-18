import React from "react";
import { Box, Text } from "ink";

interface SplitPaneProps {
  left: React.ReactNode;
  right: React.ReactNode;
  leftTitle?: string;
  rightTitle?: string;
  leftBorderColor?: string;
  rightBorderColor?: string;
}

export function SplitPane({
  left,
  right,
  leftTitle,
  rightTitle,
  leftBorderColor = "blue",
  rightBorderColor = "green",
}: SplitPaneProps) {
  return (
    <Box flexDirection="row" gap={2} flexGrow={1}>
      <Box
        flexDirection="column"
        borderStyle="round"
        borderColor={leftBorderColor}
        paddingX={1}
        flexGrow={1}
        flexBasis={0}
      >
        {leftTitle && (
          <Text bold color={leftBorderColor}>
            {leftTitle}
          </Text>
        )}
        {left}
      </Box>
      <Box
        flexDirection="column"
        borderStyle="round"
        borderColor={rightBorderColor}
        paddingX={1}
        flexGrow={1}
        flexBasis={0}
      >
        {rightTitle && (
          <Text bold color={rightBorderColor}>
            {rightTitle}
          </Text>
        )}
        {right}
      </Box>
    </Box>
  );
}
