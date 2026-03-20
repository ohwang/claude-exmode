---
name: exmode
description: Fork the current session into two parallel approaches and compare results
user_invocable: true
---

# /exmode — Fork and Compare

You are helping the user run a fork-and-compare experiment using claude-exmode.

## Step 1: Collect Approach Descriptions

Ask the user to describe two approaches they want to compare. If they've already described them in the conversation, confirm your understanding and label them as Approach A and Approach B.

Each approach should be a clear, actionable prompt that a Claude Code session could execute independently.

**Important**: Preserve the user's original wording as closely as possible. You may fix typos and do light reformatting (e.g. adding markdown structure), but do NOT expand, elaborate, or significantly rewrite their prompts. The user's intent and phrasing should come through verbatim — these prompts are passed directly to independent sessions and the user can edit them in the TUI if they want further changes.

## Step 2: Write Marker File

Read the current timestamp:

```bash
date -u +"%Y-%m-%dT%H:%M:%S.000Z"
```

Use the **Write** tool to write `.claude-exmode-active.json` in the current working directory. The file must be valid JSON with this structure — replace all placeholders with actual values:

```json
{
  "created_at": "<exact output of the date command above>",
  "prompts": {
    "a": "<approach A prompt>",
    "b": "<approach B prompt>"
  }
}
```

The TUI binary automatically discovers the parent Claude Code session, project directory, and git branch via process-tree walking — these do not need to be in the marker file.

## Step 3: Instruct the User

Tell the user:

> The experiment is ready. Press **Ctrl+G** to launch the claude-exmode TUI. It will show you both approaches and let you run them in parallel.

## Interpreting Results

When you resume after the user returns from the TUI, you will see the result summary as the user's message. If it starts with `## Fork-and-Compare Result`:

- Acknowledge which approach won and summarize what it did
- Note key files changed so the user knows what to review
- If merge conflicts are reported, help the user resolve them
- **Do not re-do the work** — the code changes are already applied to the working tree
- Continue the conversation naturally, building on the winning approach's changes

If the message is empty or says "aborted", the user cancelled the experiment. Acknowledge this and ask how they'd like to proceed.
