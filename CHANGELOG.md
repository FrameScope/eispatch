# Changelog

All notable changes to **EISPATCH** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] — 2026-12-02

### Added
- **Project-Aware Editable Prompt Library (`core/library.mjs`, `ui/composer.html`, `adapters/antigravity/mcp-server.mjs`, `demo/server.mjs`):**
  - Automatic canonical workspace project detection (`resolveProjectContext`) with **General** fallback.
  - Automatic **Project → Category → Prompt** organization with deterministic title, category, and tag suggestions.
  - Local atomic JSON persistence at `~/.eispatch/library.json` (zero dependencies, credential/URL redaction on save & import).
  - Collapsible **Prompt Library** dock (closed by default) with search, **Save Prompt**, **Save Changes**, **Save as New**, **Load** (restores full graph & manual prompt edits while resetting approval to `Draft`), **Rename**, **Move**, **Duplicate**, **Delete**, and **JSON Import/Export**.
  - Live capability availability validation (`validateEntryCapabilities`) on prompt restoration.
- **One-Click Workspace Clear (`ui/composer.html`):** Added **Clear** button to reset the prompt, task breakdown, graph nodes, and approval state.
- **Multi-Host Integration (`adapters/codex/`, `adapters/opencode/`, `adapters/claude-code/`, `core/local-composer.mjs`, `scripts/install-*.mjs`):**
  - **OpenAI Codex:** Added discovery adapter (`config.toml`, `.agents/skills`, `.codex/skills`, `plugin.json`), `UserPromptSubmit` hook, MCP stdio server, plugin bundle, and `scripts/install-codex.mjs`.
  - **OpenCode:** Added discovery adapter (live server + `opencode.json`, `.opencode/`), `@opencode-ai/plugin` hook (`chat.message` + `client.session.prompt()` / HTTP dispatch), `SKILL.md`, and `scripts/install-opencode.mjs`.
  - **Claude Code:** Added discovery adapter (`.claude.json`, `.mcp.json`, `skills/`, `agents/`, `plugins/`), `UserPromptSubmit` hook, MCP stdio server, `.claude-plugin` bundle, and `scripts/install-claude-code.mjs`.
  - **Shared Local Composer & Concurrent Library Locking:** Added `core/local-composer.mjs` with explicit `clipboard-fallback` when a host lacks native UI rendering or active session injection, plus advisory lockfile protection (`withLibraryLock`) in `core/library.mjs`.

## [1.0.0] — 2026-12-01

### Added
- **Host-Independent Shared Core (`core/`):**
  - Canonical capability normalization and `SKILL.md` YAML frontmatter parsing (`core/schema.mjs`).
  - Adapter-driven capability discovery with self-exclusion and grounded MCP tool schema enrichment (`core/discovery.mjs`).
  - Deterministic, zero-subscription multilingual recommendation engine supporting English, Nepali (Devanagari & romanized), and general Unicode prompts (`core/recommender.mjs`).
  - Dynamic node graph builder connecting the root prompt to selected capabilities (`core/graph.mjs`).
  - Prompt and advisory/enforceable manifest compiler preserving manual final-prompt edits verbatim (`core/compiler.mjs`).
- **EISPATCH Interactive Visual Prompt Canvas (`ui/composer.html`):**
  - Static monochromatic Forward E brand identity (`assets/eispatch-logo.svg`).
  - Automatic `prefers-color-scheme` warm dark (`#1B1B1B` / `#242424` / `#DEDEDA`) and warm light (`#F5F4F0` / `#EAE8E3` / `#242320`) themes with `#B98C72` accent.
  - Resizable, collapsible **Capabilities** and **Final Prompt** drawers with hidden scrollbar chrome.
  - Interactive pan, zoom, draggable nodes, live-anchored Bezier connectors, `Align`, and `Fit` canvas controls.
  - Searchable multi-select capability selectors across **MCP Servers**, **Skills**, **Plugins**, and **Bots / Subagents** (all categories optional).
  - Grounded, keyboard-accessible contextual tooltips with multilingual labels.
  - Editable Final Prompt with manual-edit overwrite confirmation guard.
  - Explicit **`Edit · Approve · Dispatch`** control separation with automatic approval invalidation, plus **Cancel** and two-step **Send Original Prompt**.
- **Google Antigravity Host Adapter (`adapters/antigravity/`, `.agents/plugins/eispatch/`):**
  - SEP-1865 MCP Apps stdio server (`dispatch_compose`, `dispatch_discover`, `dispatch_compile`, `ui://dispatch/composer.html`) with Antigravity `aux_pane` entrypoint.
  - Same-session prompt delivery via SEP-1865 `ui/message` (`app.sendMessage()`), preserving existing authentication, model, and permissions.
  - `PreInvocation` lifecycle hook supporting `/eispatch`, `eispatch:`, `/dispatch`, and `dispatch:` with `<!-- DISPATCH_COMPILED_PROMPT` recursion prevention.
  - Portable workspace plugin bundle under `.agents/plugins/eispatch/`.
- **Verification & Preview Harness (`demo/`):**
  - Automated E2E verification suite (`demo/verify-e2e.mjs`) covering English and Nepali prompts, self-exclusion, hook recursion prevention, manual-edit preservation, and MCP stdio protocol.
  - Local browser preview server (`demo/server.mjs`).
