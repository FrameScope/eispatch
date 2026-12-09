<p align="center">
  <img src="./assets/eispatch-logo.svg" alt="EISPATCH Forward E logo" width="64" height="64" />
</p>

<p align="center">
  <img src="./assets/eispatch-launch.webp" alt="EISPATCH — Better prompts. More control. Less complexity. By FrameWire.io." width="960" />
</p>

<h1 align="center">EISPATCH</h1>

<p align="center">
  <strong>Easy Dispatch — Visual Prompt Composer for Agentic Coding Hosts</strong>
</p>

<p align="center">
  Discover installed MCPs, skills, plugins, and subagents · Compose an editable capability graph · Approve and dispatch into your active session
</p>

<p align="center">
  <a href="https://eispatch.framewire.io"><strong>Official Documentation</strong></a> · <a href="https://eispatch.framewire.io/quickstart">Quickstart</a> · <a href="https://framewire.io">By FrameWire.io</a>
</p>

[![M8ven Score](https://m8ven.ai/badge/mcp/framescope-eispatch-ptn73c?v=02622b3f648a4ca48668de32ee4c0549)](https://m8ven.ai/mcp/framescope-eispatch-ptn73c?s=readme)

---

## Overview

**EISPATCH** is a lightweight, zero-dependency visual prompt orchestration layer that sits in front of your existing coding agent. Instead of guessing which installed skills, MCP servers, plugins, or subagents your agent will pick up, EISPATCH lets you inspect, edit, approve, and dispatch a tailored prompt directly into your active session—reusing your existing authentication, models, and permissions with **no extra AI subscriptions**.

### Key Features

- **Interactive Visual Canvas:** Pan, zoom, drag nodes, auto-align, and fit-to-view with live-anchored Bezier connectors and resizable, collapsible panels.
- **Optional Prompt Breakdown:** Click **Break Down** (or let your host agent pre-suggest task sections) to split complex prompts into editable tasks (`Original Prompt → Tasks → Capabilities`). Add, rename, edit, reorder, merge, or remove tasks, and assign the same capability across multiple tasks with independent instructions.
- **Project-Aware Prompt Library:** Click **Save Prompt** or **Library** to store reusable prompts locally in `~/.eispatch/library.json` (atomic writes), organized automatically as **Project → Category → Prompt** with auto-suggested titles, categories, tags, search, rename, edit (**Save Changes** / **Save as New**), move, duplicate, delete, JSON import/export, and capability availability validation on reload.
- **Grounded Capability Discovery:** Automatically discovers installed MCP servers, skills (`SKILL.md`), plugins, and subagents from your host environment and enriches tooltips from real metadata and tool schemas (never fabricated).
- **Searchable, Optional Selectors:** Filter across **MCP Servers**, **Skills**, **Plugins**, and **Bots / Subagents** with highlighted recommendations (`★`) and zero mandatory categories.
- **Explicit `Edit · Approve · Dispatch` Safety Flow:**
  - **Approve** locks the exact finalized prompt without executing.
  - **Edit** unlocks the prompt and invalidates prior approval.
  - **Dispatch** sends the exact approved text once into your active session (disabled until approved, automatically invalidated on any change).
  - **Cancel** aborts cleanly; **Send Original Prompt** requires explicit two-step confirmation.
- **Editable Final Prompt with Overwrite Guard:** Edit the compiled prompt directly; EISPATCH protects manual edits and asks for confirmation before any graph change overwrites them.
- **Warm Adaptive Themes:** Follows system `prefers-color-scheme` automatically across warm dark (`#1B1B1B` / `#242424`) and warm light (`#F5F4F0` / `#EAE8E3`) surfaces with `#B98C72` accent.
- **Zero Dependencies:** Pure Node.js ESM (`>= 20`) and a self-contained single-file HTML/CSS/JS UI.

---

## Verified Host Compatibility

| Host | Verified Version | Integration Mechanism | Pre-Approval Guard | Dispatch Mode & Limitations |
| :--- | :--- | :--- | :--- | :--- |
| **Google Antigravity** | **Verified (v1.1.0)** | Workspace/Global Plugin + SEP-1865 MCP App (`aux_pane` & inline) + `PreInvocation` hook | `PreInvocation` hook captures `/eispatch` before execution | Native `app.sendMessage()` same-session dispatch |
| **OpenAI Codex** | **`codex-cli 0.169.0`** | Plugin (`plugin.json`), `SKILL.md`, `UserPromptSubmit` hook, MCP stdio server + Local Composer | Deterministic `UserPromptSubmit` JSON `{ "decision": "block" }` prevents unapproved task execution and launches Local Composer | **Clipboard fallback** (`clipboard-fallback`): copies approved prompt (`<!-- DISPATCH_COMPILED_PROMPT -->`) for explicit paste-and-submit in Codex |
| **OpenCode** | **`opencode v2.3.0`** | `@opencode-ai/plugin` (`chat.message` + `experimental.chat.system.transform`), `SKILL.md`, Local Composer | `chat.message` strips unapproved task parts from `output.parts` and holds prompt in Local Composer | Same-session `client.session.prompt()` / HTTP `/session/:id/message` when connected; explicit **Clipboard fallback** (`clipboard-fallback`) otherwise |
| **Claude Code** | **`2.1.332 (Claude Code)`** | Plugin (`.claude-plugin/plugin.json`), `SKILL.md`, `UserPromptSubmit` hook, MCP stdio server + Local Composer | Deterministic `UserPromptSubmit` JSON `{ "decision": "block" }` prevents unapproved task execution and launches Local Composer | **Clipboard fallback** (`clipboard-fallback`): copies approved prompt (`<!-- DISPATCH_COMPILED_PROMPT -->`) for explicit paste-and-submit in Claude Code |

> **Local Composer Security & Fallback Model:** All Local Composer servers (`core/local-composer.mjs`) bind strictly to `127.0.0.1`, initialize directly with the captured prompt, require a per-session cryptographic `X-EISPATCH-Token` and strict same-origin `Origin`/`Referer`/`Host` validation on `/api/*`, and enforce server-side one-time approval (`POST /api/approve`) tied to `SHA-256` of the exact finalized prompt (rejecting unapproved dispatch, post-approval tampering, stale/revoked approvals, and token replay). When `clipboard-fallback` is active and browser clipboard APIs fail, EISPATCH never reports false success—it selects the exact approved prompt in **Final Prompt** for manual copy (`Ctrl+C` / `Cmd+C`).
>
> **Verification Transparency:** Antigravity (plugin + SEP-1865 MCP Apps), Claude Code `2.1.332` (`claude --plugin-dir` `UserPromptSubmit` block), and OpenAI Codex `0.169.0` (`codex mcp list` + `codex exec` `UserPromptSubmit Blocked`) have been verified via live native host execution; OpenCode `v2.3.0` has been verified via real CLI discovery + portable installer + `@opencode-ai/plugin` adapter harness.
>
> **Shared Prompt Library:** All four hosts read and write the same local `~/.eispatch/library.json` store with advisory file locking (`library.json.lock`) and live capability revalidation when switching hosts.

---

## Requirements

- **Node.js `>= 20.0.0`**
- One or more supported hosts: **Google Antigravity**, **OpenAI Codex**, **OpenCode**, or **Claude Code**

---

## Installation

### Google Antigravity

#### Option A: Portable Global Installation (Recommended — Works in Any Workspace)

Run the included zero-dependency installer from the cloned `EISPATCH` directory. It writes `~/.gemini/config/plugins/eispatch/` with verified resolved paths to your local `mcp-server.mjs` and `pre-invocation.mjs` without touching any other plugins or settings:

```bash
node scripts/install-antigravity.mjs
node scripts/install-antigravity.mjs --check
```

#### Option B: Workspace-Isolated Installation (Zero Global Config Changes)

1. Clone or copy this repository into your desired folder (for example, `C:\EISPATCH` or `~/EISPATCH`).
2. Open that folder as your workspace in **Antigravity**.
3. Antigravity automatically discovers `.agents/plugins/eispatch/` on the next turn without modifying `~/.gemini/config/`.

### OpenAI Codex

Installs into `~/.codex/` (registers `mcp_servers.eispatch` in `config.toml`, `UserPromptSubmit` hook, and `~/.agents/skills/eispatch/`):

```bash
node scripts/install-codex.mjs
node scripts/install-codex.mjs --check
```

### OpenCode

Installs into `~/.config/opencode/` (registers `plugins/eispatch.mjs` and `skills/eispatch/SKILL.md` without overwriting existing config keys):

```bash
node scripts/install-opencode.mjs
node scripts/install-opencode.mjs --check
```

### Claude Code

Installs into `~/.claude/` and `~/.claude.json` (registers `eispatch` MCP server, `UserPromptSubmit` hook in `settings.json`, and `skills/eispatch/SKILL.md`):

```bash
node scripts/install-claude-code.mjs
node scripts/install-claude-code.mjs --check
```

> **Note on Capability Controls:** Unless you configure an active host-level `PreToolUse` / `BeforeToolSelection` enforcement hook, all selected capabilities—including MCP servers—are labeled honestly as **advisory guidance** in the graph and compiled prompt. Discovery never exposes raw MCP connection URLs, tokens, or credentials.

---

## Usage

### Native Antigravity Composition

In your Antigravity conversation, prefix any prompt with `/eispatch` (or `/dispatch`):

```text
/eispatch Create a calculator.
```

1. EISPATCH captures your prompt before task execution and opens the **EISPATCH Composer** UI.
2. Search or toggle any installed **MCP Servers**, **Skills**, **Plugins**, or **Bots / Subagents**—hover or Tab-focus any item for a grounded contextual tooltip.
3. Edit per-node instructions or edit the **Final Prompt** directly.
4. Click **Approve** to lock the exact prompt, then click **Dispatch** to deliver it once into your active Antigravity session (with automatic recursion prevention).

### Local Browser Preview (Standalone UI Inspection)

```bash
npm run preview
# Open http://127.0.0.1:4177
# Optional theme preview overrides:
#   http://127.0.0.1:4177/#theme=dark
#   http://127.0.0.1:4177/#theme=light
```

---

### Language Support

EISPATCH accepts Unicode prompts across languages and writing systems, including English, native-language text, Romanized text, and mixed-language instructions.

Write naturally in your preferred language without needing advanced English or programming knowledge. Customize individual capability instructions and the final compiled prompt according to your needs.

Recommendation and tooltip localization may vary by language. Community contributions are welcome to expand multilingual support.

---

## Verification

Run the included end-to-end verification suite (tests `PreInvocation` hook capture, recursion prevention, self-exclusion, English & Nepali recommendations, manual final-prompt preservation, and the live MCP Apps stdio protocol):

```bash
node demo/verify-e2e.mjs
```

---

## Removal / Uninstallation

- **Google Antigravity (Global):** `node scripts/install-antigravity.mjs --uninstall` (or delete `.agents/plugins/eispatch/` for workspace installs).
- **OpenAI Codex:** `node scripts/install-codex.mjs --uninstall`
- **OpenCode:** `node scripts/install-opencode.mjs --uninstall`
- **Claude Code:** `node scripts/install-claude-code.mjs --uninstall`

Each uninstaller removes only EISPATCH-owned entries and preserves all existing user settings, plugins, and hooks.

---

## Project Structure

```text
EISPATCH/
├── .agents/plugins/eispatch/    # Portable Antigravity workspace plugin bundle
├── adapters/
│   ├── antigravity/             # Antigravity discovery, SEP-1865 MCP Apps server, PreInvocation hook
│   ├── claude-code/             # Claude Code discovery, UserPromptSubmit hook, MCP server, plugin
│   ├── codex/                   # Codex discovery, UserPromptSubmit hook, MCP server, plugin
│   └── opencode/                # OpenCode discovery, @opencode-ai/plugin hook, skill
├── assets/eispatch-logo.svg     # Static monochromatic Forward E logo
├── core/                        # Host-independent schema, discovery, recommender, graph, compiler, library, local composer
├── demo/                        # E2E verification suite & local HTTP preview server
├── scripts/                     # Portable install / --check / --uninstall scripts per host
├── ui/composer.html             # Self-contained interactive prompt canvas (SEP-1865 + local composer + preview)
├── CHANGELOG.md
├── LICENSE
├── README.md
└── package.json
```

---

## Let's Build Together

EISPATCH is free and open-source software. You are welcome to use, modify, fork, and distribute it under the MIT License.

If you modify the source code or develop your own version, we kindly ask you to let us know at **framewireio@gmail.com**.

We are not asking for permission, payment, or ownership of your improvements. We simply want to connect with developers, exchange ideas, and grow together.

— The FrameWire Team

See [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines on contributing or building new host adapters.

---

## License

Released under the [MIT License](./LICENSE).
