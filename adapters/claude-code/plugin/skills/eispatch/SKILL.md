---
name: eispatch
description: >-
  Open the EISPATCH Visual Prompt Composer before executing a task in Claude Code.
  Use when the user invokes /eispatch or /dispatch, or asks to review or compose
  installed skills, subagents, plugins, and MCPs before execution.
---

# EISPATCH Visual Prompt Composer (Claude Code)

1. Do NOT execute the underlying task yet.
2. Call `dispatch_compose` with `{"prompt": "<extracted prompt>"}`.
3. Provide the returned local composer URL to the user and wait for explicit **Approve → Dispatch** (or copy-and-submit from the composer UI).
