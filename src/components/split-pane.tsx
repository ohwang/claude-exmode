import { Box, Text } from "ink";
import type React from "react";
import { useTerminalSize } from "../hooks/use-terminal-size.js";
import { visibleLength } from "../util/ansi.js";

interface SplitPaneProps {
  left: React.ReactNode;
  right: React.ReactNode;
  leftTitle?: string;
  rightTitle?: string;
  leftFooter?: string;
  rightFooter?: string;
  leftBorderColor?: string;
  rightBorderColor?: string;
}

export function TopBorder({
  title,
  width,
  color,
}: {
  title: string;
  width: number;
  color: string;
}) {
  // ╭─ Title ──────────╮
  const prefix = "╭─ ";
  const suffix = "╮";
  const afterTitle = " ";
  const fillLen = Math.max(
    0,
    width - prefix.length - visibleLength(title) - afterTitle.length - suffix.length,
  );
  return (
    <Text color={color}>
      {prefix}
      <Text bold>{title}</Text>
      {afterTitle}
      {"─".repeat(fillLen)}
      {suffix}
    </Text>
  );
}

function BottomBorder({ footer, width, color }: { footer: string; width: number; color: string }) {
  // ╰────── footer ─╯
  const prefix = "╰";
  const suffix = "╯";
  const beforeFooter = " ";
  const afterFooter = " ─";
  const fillLen = Math.max(
    0,
    width -
      prefix.length -
      suffix.length -
      beforeFooter.length -
      visibleLength(footer) -
      afterFooter.length,
  );
  return (
    <Text color={color}>
      {prefix}
      {"─".repeat(fillLen)}
      {beforeFooter}
      <Text dimColor>{footer}</Text>
      {afterFooter}
      {suffix}
    </Text>
  );
}

export function SplitPane({
  left,
  right,
  leftTitle,
  rightTitle,
  leftFooter,
  rightFooter,
  leftBorderColor = "blue",
  rightBorderColor = "green",
}: SplitPaneProps) {
  const { width } = useTerminalSize();
  const paneWidth = Math.floor((width - 1) / 2);

  return (
    <Box flexDirection="row" gap={1} flexGrow={1} width={width}>
      <Box flexDirection="column" width={paneWidth} flexGrow={1}>
        {leftTitle && <TopBorder title={leftTitle} width={paneWidth} color={leftBorderColor} />}
        <Box
          flexDirection="column"
          borderStyle="round"
          borderTop={!leftTitle}
          borderBottom={!leftFooter}
          borderColor={leftBorderColor}
          flexGrow={1}
          overflow="hidden"
        >
          {left}
        </Box>
        {leftFooter && (
          <BottomBorder footer={leftFooter} width={paneWidth} color={leftBorderColor} />
        )}
      </Box>
      <Box flexDirection="column" width={paneWidth} flexGrow={1}>
        {rightTitle && <TopBorder title={rightTitle} width={paneWidth} color={rightBorderColor} />}
        <Box
          flexDirection="column"
          borderStyle="round"
          borderTop={!rightTitle}
          borderBottom={!rightFooter}
          borderColor={rightBorderColor}
          flexGrow={1}
          overflow="hidden"
        >
          {right}
        </Box>
        {rightFooter && (
          <BottomBorder footer={rightFooter} width={paneWidth} color={rightBorderColor} />
        )}
      </Box>
    </Box>
  );
}
