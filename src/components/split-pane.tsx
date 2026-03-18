import React from "react";
import { Box, Text, useStdout } from "ink";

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
  const { stdout } = useStdout();
  const width = stdout?.columns ?? 120;
  const paneWidth = Math.floor((width - 1) / 2);

  return (
    <Box flexDirection="row" gap={1} flexGrow={1} width={width}>
      <Box flexDirection="column" width={paneWidth}>
        {leftTitle && (
          <Text bold color={leftBorderColor}>
            {leftTitle}
          </Text>
        )}
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor={leftBorderColor}
          paddingX={1}
          flexGrow={1}
          overflow="hidden"
        >
          {left}
        </Box>
      </Box>
      <Box flexDirection="column" width={paneWidth}>
        {rightTitle && (
          <Text bold color={rightBorderColor}>
            {rightTitle}
          </Text>
        )}
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor={rightBorderColor}
          paddingX={1}
          flexGrow={1}
          overflow="hidden"
        >
          {right}
        </Box>
      </Box>
    </Box>
  );
}
