---
name: auto-fork-suggest
description: When Claude identifies two or more clearly viable approaches to a coding task and is about to choose one, suggest using /exmode to fork-and-compare them instead.
user_invocable: false
---

When you detect a decision point where you're considering two distinct
approaches to a task, suggest forking:

"I see two viable approaches here — want me to run `/exmode` to compare them
side by side?"

Trigger signals:
- You're about to say "I could do X or Y..."
- There's a genuine trade-off (not just implementation details)
- Both approaches are substantive enough to warrant parallel execution
- The task involves code changes (not just questions/explanations)

Do NOT suggest forking for:
- Trivial choices (variable naming, formatting)
- Cases where one approach is clearly superior
- Non-coding tasks
