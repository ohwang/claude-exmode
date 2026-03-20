import { Box, Text, useInput } from "ink";
import { useEffect, useState } from "react";
import { useTerminalSize } from "../hooks/use-terminal-size.js";
import { JUDGE_TEMPLATES, type JudgeCriteria } from "../judge-criteria.js";

export interface JudgeSetupProps {
  /** Pre-loaded criteria text (e.g. after returning from zen editor). */
  initialCriteria?: string;
  /** Which template index was selected before editing. */
  initialSelectedIndex?: number;
  /** Called when user presses Enter to launch the judge. */
  onLaunch: (criteria: string) => void;
  /** Called when user presses 'e' to edit criteria in zen editor. */
  onEdit: (criteria: string, selectedIndex: number) => void;
  /** Called when user presses Esc to go back. */
  onCancel: () => void;
}

export function JudgeSetup({
  initialCriteria,
  initialSelectedIndex,
  onLaunch,
  onEdit,
  onCancel,
}: JudgeSetupProps) {
  const { width, height: rows } = useTerminalSize();
  const [selected, setSelected] = useState(initialSelectedIndex ?? 0);
  // Track whether user has customized the criteria (via edit or initial load)
  const [customCriteria, setCustomCriteria] = useState<string | null>(initialCriteria ?? null);
  const [previewScroll, setPreviewScroll] = useState(0);

  // The active criteria text: custom if edited, otherwise from selected template
  const activeCriteria = customCriteria ?? JUDGE_TEMPLATES[selected].prompt;

  // Preview lines for the criteria text
  const previewLines = activeCriteria.split("\n");

  // Layout: header(1) + template list(templates * 2 + 1 separator) + preview fills rest
  const templateListHeight = JUDGE_TEMPLATES.length * 2 + 1;
  const previewHeight = Math.max(rows - templateListHeight - 5, 6); // 5 = header + borders + hint
  const maxPreviewScroll = Math.max(0, previewLines.length - previewHeight);

  // Clamp scroll on resize
  useEffect(() => {
    setPreviewScroll((s) => Math.max(0, Math.min(s, maxPreviewScroll)));
  }, [maxPreviewScroll]);

  // Reset preview scroll when template changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset scroll intentionally when selected template changes
  useEffect(() => {
    if (!customCriteria) {
      setPreviewScroll(0);
    }
  }, [selected, customCriteria]);

  useInput((input, key) => {
    // Template selection via number keys
    if (input === "1") {
      setSelected(0);
      setCustomCriteria(null);
    } else if (input === "2") {
      setSelected(1);
      setCustomCriteria(null);
    } else if (input === "3") {
      setSelected(2);
      setCustomCriteria(null);
    }

    // Arrow key navigation for template list
    if (key.upArrow) {
      setSelected((s) => Math.max(0, s - 1));
      if (!customCriteria) setCustomCriteria(null); // keep synced
    }
    if (key.downArrow) {
      setSelected((s) => Math.min(JUDGE_TEMPLATES.length - 1, s + 1));
      if (!customCriteria) setCustomCriteria(null); // keep synced
    }

    // Preview scrolling
    if (input === "j") setPreviewScroll((s) => Math.min(s + 1, maxPreviewScroll));
    if (input === "k") setPreviewScroll((s) => Math.max(s - 1, 0));
    if (input === "d") setPreviewScroll((s) => Math.min(s + previewHeight, maxPreviewScroll));
    if (input === "u") setPreviewScroll((s) => Math.max(s - previewHeight, 0));
    if (input === "g") setPreviewScroll(0);
    if (input === "G") setPreviewScroll(maxPreviewScroll);

    // Actions
    if (key.return) {
      onLaunch(activeCriteria);
    }
    if (input === "e") {
      onEdit(activeCriteria, selected);
    }
    if (key.escape) {
      onCancel();
    }
  });

  const visiblePreview = previewLines.slice(previewScroll, previewScroll + previewHeight);
  const scrollInfo =
    previewLines.length > previewHeight
      ? ` ${previewScroll + 1}-${Math.min(previewScroll + previewHeight, previewLines.length)}/${previewLines.length}`
      : "";

  const contentWidth = Math.min(width - 4, 80); // cap for readability

  return (
    <Box flexDirection="column" flexGrow={1}>
      {/* Template list */}
      <Box flexDirection="column" paddingX={1}>
        <Text bold color="magenta">
          AI Judge — Select Evaluation Criteria
        </Text>
        <Box height={1} />

        {JUDGE_TEMPLATES.map((tmpl, i) => (
          <TemplateRow
            key={tmpl.id}
            template={tmpl}
            index={i}
            isSelected={i === selected}
            isCustomized={i === selected && customCriteria !== null}
          />
        ))}
      </Box>

      {/* Preview */}
      <Box flexDirection="column" flexGrow={1} paddingX={1} marginTop={1}>
        <Text dimColor>
          Preview{customCriteria !== null ? " (customized)" : ""}
          {scrollInfo}
        </Text>
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor={customCriteria !== null ? "yellow" : "magenta"}
          flexGrow={1}
          overflow="hidden"
        >
          {visiblePreview.map((line, i) => (
            <Text key={i} wrap="truncate">
              {line.slice(0, contentWidth)}
            </Text>
          ))}
        </Box>
      </Box>
    </Box>
  );
}

function TemplateRow({
  template,
  index,
  isSelected,
  isCustomized,
}: {
  template: JudgeCriteria;
  index: number;
  isSelected: boolean;
  isCustomized: boolean;
}) {
  const indicator = isSelected ? ">" : " ";
  const num = index + 1;

  return (
    <Box flexDirection="column">
      <Text>
        <Text color={isSelected ? "magenta" : undefined} bold={isSelected}>
          {indicator} {num}
          {"  "}
          {template.name}
          {isCustomized ? " (edited)" : ""}
        </Text>
      </Text>
      <Text dimColor>
        {"    "}
        {template.description}
      </Text>
    </Box>
  );
}
