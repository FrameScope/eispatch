---
name: eispatch
description: >-
  Open the EISPATCH Visual Prompt Composer before executing a task. Use when the
  user invokes /eispatch or /dispatch, or asks to review, configure, or visually
  compose installed MCPs, skills, plugins, and subagents before execution.
---

# EISPATCH Visual Prompt Composer

When this skill is triggered for a user request:

1. **Do NOT execute the underlying task yet.**
2. Extract the user's core prompt (stripping `/eispatch`, `eispatch:`, `/dispatch`, or `dispatch:` if present).
3. Call the `dispatch_compose` MCP tool with `{"prompt": "<extracted prompt>"}` so Antigravity opens the interactive **EISPATCH** visual prompt canvas inline or in the side pane.
4. Wait for the user to review capabilities, edit node instructions or the final prompt, click **Approve**, and click **Dispatch** (which delivers the approved prompt into this same Antigravity session via `app.sendMessage()`).
