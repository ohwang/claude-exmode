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

## Step 2: Gather Git State

Run these commands to capture the current git state:

```bash
git branch --show-current
```

```bash
git status --porcelain
```

## Step 3: Read Environment and Timestamp

Read the session metadata and current timestamp:

```bash
echo "SESSION_ID: $CLAUDE_EXMODE_SESSION_ID"
echo "PROJECT_DIR: $CLAUDE_EXMODE_PROJECT_DIR"
date -u +"%Y-%m-%dT%H:%M:%S.000Z"
```

Use the output of the `date` command as the `created_at` value in the marker file. Do NOT guess the time — you must use this exact output.

If `CLAUDE_EXMODE_SESSION_ID` is empty, tell the user that the claude-exmode plugin may not be installed or the session hook hasn't run. They should check that the plugin is installed and restart the session.

## Step 4: Write Marker File

Use the **Write** tool to write `.claude-exmode-active.json` in the current working directory. The file must be valid JSON with this structure — replace all placeholders with actual values:

```json
{
  "version": 1,
  "created_at": "<exact output of the date command from Step 3>",
  "parent_session_id": "<CLAUDE_EXMODE_SESSION_ID>",
  "project_dir": "<CLAUDE_EXMODE_PROJECT_DIR>",
  "current_branch": "<output of git branch --show-current>",
  "has_uncommitted": <true if git status --porcelain had output, false otherwise>,
  "prompts": {
    "a": "<approach A prompt>",
    "b": "<approach B prompt>"
  }
}
```

## Step 5: Instruct the User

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
