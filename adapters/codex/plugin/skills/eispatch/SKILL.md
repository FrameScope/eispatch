---
name: eispatch
description: >-
  Open the EISPATCH Visual Prompt Composer before executing a task in Codex.
  Use when the user invokes /eispatch or /dispatch, or asks to review or compose
  installed skills and MCPs before execution.
---

# EISPATCH Visual Prompt Composer (Codex)

1. Do NOT execute the underlying task yet.
2. Call `dispatch_compose` with `{"prompt": "<extracted prompt>"}`.
3. Provide the returned local composer URL to the user and wait for explicit **Approve → Dispatch** (or copy-and-submit from the composer UI).
