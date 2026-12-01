# Changelog

All notable changes to **EISPATCH** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
