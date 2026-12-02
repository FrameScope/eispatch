/**
 * OpenAI Codex CLI Discovery Adapter for EISPATCH.
 * Scans documented Codex config.toml, .agents/skills, .codex/skills, and plugin.json
 * without extracting any credentials, bearer tokens, or env secrets.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseFrontmatter } from '../../core/schema.mjs';

function safeReadDir(dirPath, telemetry) {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    telemetry.scannedRoots.push({ path: dirPath, status: 'ok', entries: entries.length });
    return entries;
  } catch (err) {
    telemetry.restrictedOrMissingRoots.push({ path: dirPath, code: err.code || 'ERR' });
    return null;
  }
}

function safeReadFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function scanSkillsRoot(skillsDir, sourceLabel, capabilities, telemetry) {
  const entries = safeReadDir(skillsDir, telemetry);
  if (!entries) return;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillMdPath = path.join(skillsDir, entry.name, 'SKILL.md');
    const content = safeReadFile(skillMdPath);
    if (!content) continue;
    const fm = parseFrontmatter(content);
    const skillName = fm.name || entry.name;
    capabilities.push({
      id: `skill:${skillName}`,
      kind: 'skill',
      name: skillName,
      description: fm.description || `Codex skill from ${sourceLabel}`,
      source: sourceLabel,
      path: skillMdPath,
      enforceable: false,
    });
  }
}

/**
 * Parse `[mcp_servers.<name>]` headers from Codex config.toml without reading
 * `env`, `bearer_token`, or raw URLs into capability descriptions.
 */
function scanCodexToml(tomlPath, sourceLabel, capabilities, telemetry) {
  const raw = safeReadFile(tomlPath);
  if (!raw) {
    telemetry.restrictedOrMissingRoots.push({ path: tomlPath, code: 'ENOENT_OR_EPERM' });
    return;
  }
  telemetry.scannedRoots.push({ path: tomlPath, status: 'ok', entries: 1 });

  const lines = raw.split(/\r?\n/);
  let currentServer = null;
  let isRemote = false;

  const flush = () => {
    if (!currentServer) return;
    capabilities.push({
      id: `mcp:${currentServer}`,
      kind: 'mcp',
      name: currentServer,
      description: isRemote
        ? 'Codex remote HTTP MCP server.'
        : 'Codex local stdio MCP server.',
      source: sourceLabel,
      path: tomlPath,
      tools: [],
      enforceable: false,
    });
    currentServer = null;
    isRemote = false;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const headerMatch = trimmed.match(/^\[mcp_servers\.([A-Za-z0-9_.-]+)\]$/);
    if (headerMatch) {
      flush();
      currentServer = headerMatch[1];
      continue;
    }
    if (trimmed.startsWith('[')) {
      flush();
      continue;
    }
    if (currentServer && /^\s*url\s*=/.test(trimmed)) {
      isRemote = true;
    }
  }
  flush();
}

function scanCodexPlugin(pluginJsonPath, sourceLabel, capabilities, telemetry) {
  const raw = safeReadFile(pluginJsonPath);
  if (!raw) return;
  try {
    const manifest = JSON.parse(raw);
    const name = manifest.name || path.basename(path.dirname(pluginJsonPath));
    capabilities.push({
      id: `plugin:${name}`,
      kind: 'plugin',
      name,
      description: manifest.description || `Codex plugin (${name})`,
      source: sourceLabel,
      path: path.dirname(pluginJsonPath),
      enforceable: false,
    });
  } catch {
    // Ignore malformed plugin.json
  }
}

export function createCodexDiscoveryAdapter(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const codexHome = options.codexHome || process.env.CODEX_HOME || path.join(homeDir, '.codex');
  const workspacePath = options.workspacePath || process.cwd();

  return {
    hostName: 'codex',
    hostDisplayName: 'Codex',
    async discover(context = {}) {
      const wsPath = context.workspacePath || workspacePath;
      const capabilities = [];
      const telemetry = {
        host: 'codex',
        codexHome,
        workspacePath: wsPath,
        scannedRoots: [],
        restrictedOrMissingRoots: [],
      };

      // 1. Codex TOML configs (global + project)
      scanCodexToml(path.join(codexHome, 'config.toml'), 'codex:global-config', capabilities, telemetry);
      scanCodexToml(path.join(wsPath, '.codex', 'config.toml'), 'codex:workspace-config', capabilities, telemetry);

      // 2. Codex & Open Agent Skills directories
      scanSkillsRoot(path.join(wsPath, '.agents', 'skills'), 'codex:workspace-agents-skill', capabilities, telemetry);
      scanSkillsRoot(path.join(wsPath, '.codex', 'skills'), 'codex:workspace-codex-skill', capabilities, telemetry);
      scanSkillsRoot(path.join(homeDir, '.agents', 'skills'), 'codex:user-agents-skill', capabilities, telemetry);
      scanSkillsRoot('/etc/codex/skills', 'codex:system-skill', capabilities, telemetry);

      // 3. Optional workspace root plugin.json
      scanCodexPlugin(path.join(wsPath, 'plugin.json'), 'codex:workspace-plugin', capabilities, telemetry);

      return { capabilities, telemetry };
    },
  };
}
