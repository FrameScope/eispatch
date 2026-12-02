#!/usr/bin/env node
/**
 * EISPATCH — Portable OpenAI Codex CLI Installer
 *
 * Safely installs/checks/uninstalls:
 *   - Skill: <agentsRoot>/skills/eispatch/SKILL.md
 *   - MCP:   <codexHome>/config.toml ([mcp_servers.eispatch] block, additive)
 *   - Hook:  <codexHome>/hooks.json (UserPromptSubmit entry, additive)
 *
 * Usage:
 *   node scripts/install-codex.mjs
 *   node scripts/install-codex.mjs --check
 *   node scripts/install-codex.mjs --uninstall
 *   node scripts/install-codex.mjs --target <dir>
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const MCP_SERVER_PATH = path.join(REPO_ROOT, 'adapters', 'codex', 'mcp-server.mjs');
const HOOK_PATH = path.join(REPO_ROOT, 'adapters', 'codex', 'hooks', 'user-prompt-submit.mjs');
const SKILL_SRC_PATH = path.join(REPO_ROOT, 'adapters', 'codex', 'plugin', 'skills', 'eispatch', 'SKILL.md');

const TOML_START = '# --- EISPATCH_START ---';
const TOML_END = '# --- EISPATCH_END ---';

function parseArgs(argv) {
  const home = os.homedir();
  const opts = {
    uninstall: false,
    check: false,
    codexHome: process.env.CODEX_HOME || path.join(home, '.codex'),
    agentsHome: path.join(home, '.agents'),
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--uninstall') opts.uninstall = true;
    else if (argv[i] === '--check') opts.check = true;
    else if (argv[i] === '--target' && argv[i + 1]) {
      const base = path.resolve(argv[++i]);
      opts.codexHome = path.join(base, '.codex');
      opts.agentsHome = path.join(base, '.agents');
    }
  }
  return opts;
}

function tomlEscape(p) {
  return String(p).replace(/\\/g, '\\\\');
}

function installCodex(opts) {
  fs.mkdirSync(opts.codexHome, { recursive: true });
  const skillDir = path.join(opts.agentsHome, 'skills', 'eispatch');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.copyFileSync(SKILL_SRC_PATH, path.join(skillDir, 'SKILL.md'));

  // 1. Add/update delimited [mcp_servers.eispatch] block in config.toml
  const tomlPath = path.join(opts.codexHome, 'config.toml');
  let toml = fs.existsSync(tomlPath) ? fs.readFileSync(tomlPath, 'utf8') : '';
  const blockRegex = new RegExp(`${TOML_START}[\\s\\S]*?${TOML_END}\\r?\\n?`, 'g');
  toml = toml.replace(blockRegex, '').trimEnd();

  const block = [
    TOML_START,
    '[mcp_servers.eispatch]',
    'command = "node"',
    `args = ["${tomlEscape(MCP_SERVER_PATH)}"]`,
    TOML_END,
  ].join('\n');

  toml = toml ? `${toml}\n\n${block}\n` : `${block}\n`;
  fs.writeFileSync(tomlPath, toml, 'utf8');

  // 2. Merge UserPromptSubmit hook into hooks.json without clobbering existing hooks
  const hooksPath = path.join(opts.codexHome, 'hooks.json');
  let hooksJson = {};
  if (fs.existsSync(hooksPath)) {
    try { hooksJson = JSON.parse(fs.readFileSync(hooksPath, 'utf8')); } catch { hooksJson = {}; }
  }
  if (!hooksJson.hooks) hooksJson.hooks = {};
  const list = Array.isArray(hooksJson.hooks.UserPromptSubmit) ? hooksJson.hooks.UserPromptSubmit : [];
  const filtered = list.filter((entry) => !JSON.stringify(entry).includes('user-prompt-submit.mjs'));
  filtered.push({
    matcher: '',
    hooks: [{ type: 'command', command: `node "${HOOK_PATH}"`, timeout: 5 }],
  });
  hooksJson.hooks.UserPromptSubmit = filtered;
  fs.writeFileSync(hooksPath, `${JSON.stringify(hooksJson, null, 2)}\n`, 'utf8');

  console.log(`Installed EISPATCH for Codex in ${opts.codexHome}`);
}

function checkCodex(opts) {
  const skillFile = path.join(opts.agentsHome, 'skills', 'eispatch', 'SKILL.md');
  const tomlPath = path.join(opts.codexHome, 'config.toml');
  const hooksPath = path.join(opts.codexHome, 'hooks.json');

  for (const f of [skillFile, tomlPath, hooksPath]) {
    if (!fs.existsSync(f)) throw new Error(`Missing Codex installation file: ${f}`);
  }
  const toml = fs.readFileSync(tomlPath, 'utf8');
  if (!toml.includes('[mcp_servers.eispatch]') || !fs.existsSync(MCP_SERVER_PATH)) {
    throw new Error('Codex config.toml missing [mcp_servers.eispatch] or MCP server script.');
  }
  const hooks = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
  const ups = JSON.stringify(hooks?.hooks?.UserPromptSubmit || []);
  if (!ups.includes('user-prompt-submit.mjs') || !fs.existsSync(HOOK_PATH)) {
    throw new Error('Codex hooks.json missing EISPATCH UserPromptSubmit hook.');
  }
  console.log(`PASS: Codex EISPATCH integration verified (${opts.codexHome})`);
}

function uninstallCodex(opts) {
  const skillDir = path.join(opts.agentsHome, 'skills', 'eispatch');
  if (fs.existsSync(skillDir)) fs.rmSync(skillDir, { recursive: true, force: true });

  const tomlPath = path.join(opts.codexHome, 'config.toml');
  if (fs.existsSync(tomlPath)) {
    const raw = fs.readFileSync(tomlPath, 'utf8');
    const blockRegex = new RegExp(`\\r?\\n?${TOML_START}[\\s\\S]*?${TOML_END}\\r?\\n?`, 'g');
    fs.writeFileSync(tomlPath, raw.replace(blockRegex, '\n').trim() + '\n', 'utf8');
  }

  const hooksPath = path.join(opts.codexHome, 'hooks.json');
  if (fs.existsSync(hooksPath)) {
    try {
      const hooks = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
      if (Array.isArray(hooks?.hooks?.UserPromptSubmit)) {
        hooks.hooks.UserPromptSubmit = hooks.hooks.UserPromptSubmit.filter(
          (entry) => !JSON.stringify(entry).includes('user-prompt-submit.mjs')
        );
      }
      fs.writeFileSync(hooksPath, `${JSON.stringify(hooks, null, 2)}\n`, 'utf8');
    } catch {
      // Preserve unreadable user file untouched
    }
  }
  console.log(`Removed EISPATCH from Codex (${opts.codexHome})`);
}

const opts = parseArgs(process.argv.slice(2));
if (opts.uninstall) uninstallCodex(opts);
else if (opts.check) checkCodex(opts);
else {
  installCodex(opts);
  checkCodex(opts);
}
