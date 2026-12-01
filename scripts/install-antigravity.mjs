#!/usr/bin/env node
/**
 * EISPATCH — Portable Global Antigravity Plugin Installer
 *
 * Installs or removes the EISPATCH plugin bundle in Antigravity's global plugins
 * directory (~/.gemini/config/plugins/eispatch) with correctly resolved paths to
 * this cloned repository's MCP Apps server and PreInvocation hook.
 *
 * Usage:
 *   node scripts/install-antigravity.mjs               # Install / update globally
 *   node scripts/install-antigravity.mjs --check       # Verify installed paths
 *   node scripts/install-antigravity.mjs --uninstall   # Remove global EISPATCH plugin only
 *   node scripts/install-antigravity.mjs --target DIR  # Custom target directory (testing)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const MCP_SERVER_PATH = path.join(REPO_ROOT, 'adapters', 'antigravity', 'mcp-server.mjs');
const HOOK_SCRIPT_PATH = path.join(REPO_ROOT, 'adapters', 'antigravity', 'hooks', 'pre-invocation.mjs');
const LOGO_SRC_PATH = path.join(REPO_ROOT, 'assets', 'eispatch-logo.svg');
const SKILL_SRC_PATH = path.join(REPO_ROOT, '.agents', 'plugins', 'eispatch', 'skills', 'eispatch', 'SKILL.md');
const MANIFEST_SRC_PATH = path.join(REPO_ROOT, '.agents', 'plugins', 'eispatch', 'plugin.json');

function parseArgs(argv) {
  const opts = {
    uninstall: false,
    check: false,
    target: path.join(os.homedir(), '.gemini', 'config', 'plugins', 'eispatch'),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--uninstall') opts.uninstall = true;
    else if (arg === '--check') opts.check = true;
    else if (arg === '--target' && argv[i + 1]) {
      opts.target = path.resolve(argv[++i]);
    }
  }
  return opts;
}

function assertSourceFilesExist() {
  for (const filePath of [MCP_SERVER_PATH, HOOK_SCRIPT_PATH, LOGO_SRC_PATH, SKILL_SRC_PATH, MANIFEST_SRC_PATH]) {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Missing required source file: ${filePath}`);
    }
  }
}

function installPlugin(targetDir) {
  assertSourceFilesExist();

  fs.mkdirSync(path.join(targetDir, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(targetDir, 'skills', 'eispatch'), { recursive: true });

  // Copy manifest, Forward E logo, and skill verbatim
  fs.copyFileSync(MANIFEST_SRC_PATH, path.join(targetDir, 'plugin.json'));
  fs.copyFileSync(LOGO_SRC_PATH, path.join(targetDir, 'assets', 'logo.svg'));
  fs.copyFileSync(SKILL_SRC_PATH, path.join(targetDir, 'skills', 'eispatch', 'SKILL.md'));

  // Write mcp_config.json with verified absolute path to this repository's MCP server
  const mcpConfig = {
    mcpServers: {
      'eispatch-composer': {
        command: 'node',
        args: [MCP_SERVER_PATH],
      },
    },
  };
  fs.writeFileSync(
    path.join(targetDir, 'mcp_config.json'),
    `${JSON.stringify(mcpConfig, null, 2)}\n`,
    'utf8'
  );

  // Write hooks.json with safely quoted absolute path to PreInvocation hook
  const hooksConfig = {
    'eispatch-pre-invocation': {
      enabled: true,
      PreInvocation: [
        {
          type: 'command',
          command: `node "${HOOK_SCRIPT_PATH}"`,
          timeout: 10,
        },
      ],
    },
  };
  fs.writeFileSync(
    path.join(targetDir, 'hooks.json'),
    `${JSON.stringify(hooksConfig, null, 2)}\n`,
    'utf8'
  );

  console.log(`Installed EISPATCH global plugin to: ${targetDir}`);
  console.log(`  MCP server: ${MCP_SERVER_PATH}`);
  console.log(`  Hook script: ${HOOK_SCRIPT_PATH}`);
}

function checkPlugin(targetDir) {
  const requiredFiles = [
    path.join(targetDir, 'plugin.json'),
    path.join(targetDir, 'mcp_config.json'),
    path.join(targetDir, 'hooks.json'),
    path.join(targetDir, 'assets', 'logo.svg'),
    path.join(targetDir, 'skills', 'eispatch', 'SKILL.md'),
  ];

  for (const f of requiredFiles) {
    if (!fs.existsSync(f)) {
      throw new Error(`Missing installed plugin file: ${f}`);
    }
  }

  const mcpCfg = JSON.parse(fs.readFileSync(path.join(targetDir, 'mcp_config.json'), 'utf8'));
  const mcpEntry = mcpCfg?.mcpServers?.['eispatch-composer'];
  const mcpScript = mcpEntry?.args?.[0];
  if (!mcpScript || !fs.existsSync(mcpScript)) {
    throw new Error(`Resolved MCP server script does not exist: ${mcpScript}`);
  }

  const hooksCfg = JSON.parse(fs.readFileSync(path.join(targetDir, 'hooks.json'), 'utf8'));
  const hookCmd = hooksCfg?.['eispatch-pre-invocation']?.PreInvocation?.[0]?.command || '';
  const match = hookCmd.match(/^node\s+"?([^"]+)"?$/);
  const hookScript = match ? match[1] : null;
  if (!hookScript || !fs.existsSync(hookScript)) {
    throw new Error(`Resolved PreInvocation hook script does not exist: ${hookScript}`);
  }

  console.log(`PASS: EISPATCH global plugin verified at ${targetDir}`);
  console.log(`  Resolved MCP server: ${mcpScript}`);
  console.log(`  Resolved Hook script: ${hookScript}`);
}

function uninstallPlugin(targetDir) {
  if (!fs.existsSync(targetDir)) {
    console.log(`Nothing to remove; EISPATCH plugin is not installed at ${targetDir}`);
    return;
  }
  // Safety check: only delete a directory containing EISPATCH's plugin.json
  const manifestPath = path.join(targetDir, 'plugin.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Refusing to remove ${targetDir}: no plugin.json found.`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.name !== 'eispatch') {
    throw new Error(`Refusing to remove ${targetDir}: plugin name is "${manifest.name}", not "eispatch".`);
  }

  fs.rmSync(targetDir, { recursive: true, force: true });
  console.log(`Removed EISPATCH global plugin from: ${targetDir}`);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.uninstall) {
    uninstallPlugin(opts.target);
  } else if (opts.check) {
    checkPlugin(opts.target);
  } else {
    installPlugin(opts.target);
    checkPlugin(opts.target);
  }
}

main();
