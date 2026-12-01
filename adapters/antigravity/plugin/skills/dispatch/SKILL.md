---
name: dispatch
description: >-
  Open the DISPATCH Visual Prompt Composer before executing a task. Use when the
  user invokes /dispatch or asks to review, configure, or visually compose
  installed MCPs, skills, plugins, and subagents before execution.
---

# DISPATCH Visual Prompt Composer (Explicit Fallback Skill)

When this skill is triggered for a user request:

1. **Do NOT execute the underlying task yet.**
2. Extract the user's core prompt (stripping `/dispatch` or `dispatch:` if present).
3. Call the `dispatch_compose` MCP tool with `{"prompt": "<extracted prompt>"}` so Antigravity opens the interactive **DISPATCH Composer** node graph inline or in the side pane.
4. Wait for the user to edit capabilities, preview the compiled prompt, and click **Approve & Dispatch**, which dispatches the approved prompt into this same Antigravity session via `app.sendMessage()`.
