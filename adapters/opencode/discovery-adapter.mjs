/**
 * OpenCode Discovery Adapter for EISPATCH.
 * Queries live OpenCode server API (when reachable) and scans documented
 * ~/.config/opencode/ and .opencode/ roots without extracting credentials.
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
      description: fm.description || `OpenCode skill from ${sourceLabel}`,
      source: sourceLabel,
      path: skillMdPath,
      enforceable: false,
    });
  }
}

function scanAgentsRoot(agentsDir, sourceLabel, capabilities, telemetry) {
  const entries = safeReadDir(agentsDir, telemetry);
  if (!entries) return;
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const agentPath = path.join(agentsDir, entry.name);
    const content = safeReadFile(agentPath);
    if (!content) continue;
    const fm = parseFrontmatter(content);
    const agentName = fm.name || entry.name.replace(/\.md$/, '');
    capabilities.push({
      id: `subagent:${agentName}`,
      kind: 'subagent',
      name: agentName,
      description: fm.description || `OpenCode agent (${agentName})`,
      source: sourceLabel,
      path: agentPath,
      enforceable: false,
    });
  }
}

function scanOpenCodeJson(jsonPath, sourceLabel, capabilities, telemetry) {
  const raw = safeReadFile(jsonPath);
  if (!raw) {
    telemetry.restrictedOrMissingRoots.push({ path: jsonPath, code: 'ENOENT_OR_EPERM' });
    return;
  }
  telemetry.scannedRoots.push({ path: jsonPath, status: 'ok', entries: 1 });
  try {
    const parsed = JSON.parse(raw);
    const mcpMap = parsed.mcp || parsed.mcpServers || {};
    for (const [name, cfg] of Object.entries(mcpMap)) {
      if (cfg && cfg.enabled === false) continue;
      const isRemote = Boolean(cfg && (cfg.type === 'remote' || cfg.url));
      capabilities.push({
        id: `mcp:${name}`,
        kind: 'mcp',
        name,
        description: isRemote
          ? 'OpenCode remote MCP server.'
          : 'OpenCode local stdio MCP server.',
        source: sourceLabel,
        path: jsonPath,
        tools: [],
        enforceable: false,
      });
    }
    const plugins = Array.isArray(parsed.plugin) ? parsed.plugin : [];
    for (const p of plugins) {
      const pName = String(p).split('/').pop().replace(/^@/, '');
      capabilities.push({
        id: `plugin:${pName}`,
        kind: 'plugin',
        name: pName,
        description: 'OpenCode plugin configured in opencode.json.',
        source: sourceLabel,
        path: jsonPath,
        enforceable: false,
      });
    }
  } catch {
    // Ignore malformed opencode.json
  }
}

async function queryLiveOpenCodeServer(serverUrl, capabilities, telemetry) {
  if (!serverUrl) return;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 900);
    const res = await fetch(`${serverUrl.replace(/\/$/, '')}/config`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return;
    const cfg = await res.json();
    telemetry.liveServerQueried = true;
    const mcpMap = cfg?.mcp || {};
    for (const [name, entry] of Object.entries(mcpMap)) {
      if (entry && entry.enabled === false) continue;
      capabilities.push({
        id: `mcp:${name}`,
        kind: 'mcp',
        name,
        description: entry?.type === 'remote' ? 'Live OpenCode remote MCP server.' : 'Live OpenCode local MCP server.',
        source: 'opencode:live-server',
        tools: [],
        enforceable: false,
      });
    }
  } catch {
    // Live server not reachable; filesystem discovery remains primary
  }
}

export function createOpenCodeDiscoveryAdapter(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const configDir = options.configDir || path.join(homeDir, '.config', 'opencode');
  const workspacePath = options.workspacePath || process.cwd();
  const serverUrl = options.serverUrl || process.env.OPENCODE_SERVER_URL || '';

  return {
    hostName: 'opencode',
    hostDisplayName: 'OpenCode',
    async discover(context = {}) {
      const wsPath = context.workspacePath || workspacePath;
      const capabilities = [];
      const telemetry = {
        host: 'opencode',
        configDir,
        workspacePath: wsPath,
        liveServerQueried: false,
        scannedRoots: [],
        restrictedOrMissingRoots: [],
      };

      await queryLiveOpenCodeServer(serverUrl, capabilities, telemetry);

      // Config files
      scanOpenCodeJson(path.join(configDir, 'opencode.json'), 'opencode:global-config', capabilities, telemetry);
      scanOpenCodeJson(path.join(wsPath, 'opencode.json'), 'opencode:workspace-config', capabilities, telemetry);

      // Skills (OpenCode native + Claude compatibility path)
      scanSkillsRoot(path.join(wsPath, '.opencode', 'skills'), 'opencode:workspace-skill', capabilities, telemetry);
      scanSkillsRoot(path.join(wsPath, '.agents', 'skills'), 'opencode:workspace-agents-skill', capabilities, telemetry);
      scanSkillsRoot(path.join(configDir, 'skills'), 'opencode:global-skill', capabilities, telemetry);
      scanSkillsRoot(path.join(homeDir, '.claude', 'skills'), 'opencode:compat-claude-skill', capabilities, telemetry);

      // Agents
      scanAgentsRoot(path.join(wsPath, '.opencode', 'agents'), 'opencode:workspace-agent', capabilities, telemetry);
      scanAgentsRoot(path.join(configDir, 'agents'), 'opencode:global-agent', capabilities, telemetry);

      return { capabilities, telemetry };
    },
  };
}
