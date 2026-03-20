import { Box, Text, useApp } from "ink";
import { NeovimEditor } from "neovim-ink";
import { useTerminalSize } from "../hooks/use-terminal-size.js";

interface ZenEditorProps {
  filePath: string;
  title: string;
}

export function ZenEditorApp({ filePath, title }: ZenEditorProps) {
  const { exit } = useApp();
  const { width, height } = useTerminalSize();

  const borderOverhead = 2;
  const editorWidth = Math.floor(width * 0.75);
  const editorHeight = Math.floor(height * 0.75);
  const outerWidth = editorWidth + borderOverhead;
  const outerHeight = editorHeight + borderOverhead;
  const padTop = Math.max(0, Math.floor((height - outerHeight - 1) / 2));
  const padLeft = Math.max(0, Math.floor((width - outerWidth) / 2));

  return (
    <Box width={width} height={height} flexDirection="column">
      <Box height={padTop} />
      <Box>
        <Box width={padLeft} />
        <Box flexDirection="column">
          <Box height={1}>
            <Text bold color="cyan">
              {title}
            </Text>
            <Text dimColor> — :wq to save, :q! to cancel</Text>
          </Box>
          <Box
            borderStyle="round"
            borderColor="cyan"
            flexDirection="column"
            width={outerWidth}
            height={outerHeight}
          >
            <NeovimEditor
              width={editorWidth}
              height={editorHeight}
              config={{
                file: filePath,
                showChrome: false,
                nvimArgs: ["--clean"],
                onExit: () => exit(),
              }}
            />
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
