# claude-exmode

Just-in-time A/B experiments for Claude Code.

Run two prompts in parallel, compare the results, and keep the winner — all without leaving your Claude Code session.

Use it to compare different approaches to a problem, test verbose vs. concise prompts, or try the same task with different constraints. Whatever you want to A/B test, `claude-exmode` runs both side-by-side in isolated git worktrees and merges your pick back into the working tree.

## Install

```bash
/plugin install claude-exmode
```

Or load locally for development:

```bash
claude --plugin-dir /path/to/claude-exmode
```

The plugin requires the [Claude Agent SDK](https://github.com/anthropics/claude-agent-sdk-typescript) (`@anthropic-ai/claude-agent-sdk`).

## Usage

In any Claude Code session:

```
/exmode
```

Describe two prompts, review them, and press **Ctrl+G** to launch the experiment.

## Requirements

- Claude Code with plugin support
- Node.js 20+
- Git

## Development

```bash
npm install
npm run build
npm run dev        # watch mode
npm test
```

## License

[MIT](LICENSE)
