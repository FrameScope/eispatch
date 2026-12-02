#!/usr/bin/env node
/**
 * EISPATCH — Portable Claude Code Installer
 *
 * Safely installs/checks/uninstalls:
 *   - Skill:    <claudeDir>/skills/eispatch/SKILL.md
 *   - MCP:      <homeDir>/.claude.json (mcpServers.eispatch, additive)
 *   - Hook:     <claudeDir>/settings.json (hooks.UserPromptSubmit, additive)
 *
 * Usage:
 *   node scripts/install-claude-code.mjs
 *   node scripts/install-claude-code.mjs --check
 *   node scripts/install-claude-code.mjs --uninstall
 *   node scripts/install-claude-code.mjs --target <dir>
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const MCP_SERVER_PATH = path.join(REPO_ROOT, 'adapters', 'claude-code', 'mcp-server.mjs');
const HOOK_PATH = path.join(REPO_ROOT, 'adapters', 'claude-code', 'hooks', 'user-prompt-submit.mjs');
const SKILL_SRC_PATH = path.join(REPO_ROOT, 'adapters', 'claude-code', 'plugin', 'skills', 'eispatch', 'SKILL.md');

function parseArgs(argv) {
  const home = os.homedir();
  const opts = {
    uninstall: false,
    check: false,
    homeDir: home,
    claudeDir: path.join(home, '.claude'),
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--uninstall') opts.uninstall = true;
    else if (argv[i] === '--check') opts.check = true;
    else if (argv[i] === '--target' && argv[i + 1]) {
      const base = path.resolve(argv[++i]);
      opts.homeDir = base;
      opts.claudeDir = path.join(base, '.claude');
    }
  }
  return opts;
}

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return {};
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return {};
  }
}

function installClaudeCode(opts) {
  fs.mkdirSync(opts.claudeDir, { recursive: true });
  const skillDir = path.join(opts.claudeDir, 'skills', 'eispatch');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.copyFileSync(SKILL_SRC_PATH, path.join(skillDir, 'SKILL.md'));

  // 1. Add mcpServers.eispatch to ~/.claude.json without touching existing servers/auth
  const claudeJsonPath = path.join(opts.homeDir, '.claude.json');
  const claudeJson = readJsonSafe(claudeJsonPath);
  if (!claudeJson.mcpServers) claudeJson.mcpServers = {};
  claudeJson.mcpServers.eispatch = {
    command: 'node',
    args: [MCP_SERVER_PATH],
  };
  fs.writeFileSync(claudeJsonPath, `${JSON.stringify(claudeJson, null, 2)}\n`, 'utf8');

  // 2. Merge UserPromptSubmit hook into ~/.claude/settings.json
  const settingsPath = path.join(opts.claudeDir, 'settings.json');
  const settings = readJsonSafe(settingsPath);
  if (!settings.hooks) settings.hooks = {};
  const list = Array.isArray(settings.hooks.UserPromptSubmit) ? settings.hooks.UserPromptSubmit : [];
  const filtered = list.filter((entry) => !JSON.stringify(entry).includes('user-prompt-submit.mjs'));
  filtered.push({
    matcher: '',
    hooks: [{ type: 'command', command: `node "${HOOK_PATH}"`, timeout: 5 }],
  });
  settings.hooks.UserPromptSubmit = filtered;
  fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');

  console.log(`Installed EISPATCH for Claude Code in ${opts.claudeDir}`);
}

function checkClaudeCode(opts) {
  const skillFile = path.join(opts.claudeDir, 'skills', 'eispatch', 'SKILL.md');
  const claudeJsonPath = path.join(opts.homeDir, '.claude.json');
  const settingsPath = path.join(opts.claudeDir, 'settings.json');

  for (const f of [skillFile, claudeJsonPath, settingsPath]) {
    if (!fs.existsSync(f)) throw new Error(`Missing Claude Code installation file: ${f}`);
  }
  const cj = readJsonSafe(claudeJsonPath);
  if (!cj?.mcpServers?.eispatch?.args?.[0] || !fs.existsSync(cj.mcpServers.eispatch.args[0])) {
    throw new Error('Claude Code .claude.json missing valid mcpServers.eispatch entry.');
  }
  const st = readJsonSafe(settingsPath);
  if (!JSON.stringify(st?.hooks?.UserPromptSubmit || []).includes('user-prompt-submit.mjs')) {
    throw new Error('Claude Code settings.json missing EISPATCH UserPromptSubmit hook.');
  }
  console.log(`PASS: Claude Code EISPATCH integration verified (${opts.claudeDir})`);
}

function uninstallClaudeCode(opts) {
  const skillDir = path.join(opts.claudeDir, 'skills', 'eispatch');
  if (fs.existsSync(skillDir)) fs.rmSync(skillDir, { recursive: true, force: true });

  const claudeJsonPath = path.join(opts.homeDir, '.claude.json');
  if (fs.existsSync(claudeJsonPath)) {
    const cj = readJsonSafe(claudeJsonPath);
    if (cj?.mcpServers?.eispatch) {
      delete cj.mcpServers.eispatch;
      fs.writeFileSync(claudeJsonPath, `${JSON.stringify(cj, null, 2)}\n`, 'utf8');
    }
  }

  const settingsPath = path.join(opts.claudeDir, 'settings.json');
  if (fs.existsSync(settingsPath)) {
    const st = readJsonSafe(settingsPath);
    if (Array.isArray(st?.hooks?.UserPromptSubmit)) {
      st.hooks.UserPromptSubmit = st.hooks.UserPromptSubmit.filter(
        (entry) => !JSON.stringify(entry).includes('user-prompt-submit.mjs')
      );
      fs.writeFileSync(settingsPath, `${JSON.stringify(st, null, 2)}\n`, 'utf8');
    }
  }
  console.log(`Removed EISPATCH from Claude Code (${opts.claudeDir})`);
}

const opts = parseArgs(process.argv.slice(2));
if (opts.uninstall) uninstallClaudeCode(opts);
else if (opts.check) checkClaudeCode(opts);
else {
  installClaudeCode(opts);
  checkClaudeCode(opts);
}
