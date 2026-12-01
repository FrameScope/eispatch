---
name: eispatch
description: >-
  Open the EISPATCH Visual Prompt Composer before executing a task. Use when the
  user invokes /eispatch or /dispatch, or asks to review, configure, break down,
  or visually compose installed MCPs, skills, plugins, and subagents before execution.
---

# EISPATCH Visual Prompt Composer

When this skill is triggered for a user request:

1. **Do NOT execute the underlying task yet.**
2. Extract the user's core prompt (stripping `/eispatch`, `eispatch:`, `/dispatch`, or `dispatch:` if present).
3. Call the `dispatch_compose` MCP tool with `{"prompt": "<extracted prompt>"}`:
   - For **simple, single-goal prompts** (e.g., `"Create a calculator."`), omit `tasks` so EISPATCH opens in its clean single-prompt view.
   - For **complex, multi-part prompts** (e.g., building UI + backend + tests + deployment), you may optionally pass `tasks: [{"title": "...", "prompt": "..."}]` to suggest editable task sections using your existing host context—never execute any task yet.
4. Wait for the user to review or edit tasks, capabilities, and the final prompt, click **Approve**, and click **Dispatch** (which delivers the exact approved prompt into this same Antigravity session via `app.sendMessage()`).
