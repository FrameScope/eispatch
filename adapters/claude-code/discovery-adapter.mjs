/**
 * Claude Code Discovery Adapter for EISPATCH.
 * Scans documented Claude Code .mcp.json, .claude.json, skills/, agents/,
 * commands/, and .claude-plugin/plugin.json without extracting credentials.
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
      description: fm.description || `Claude Code skill from ${sourceLabel}`,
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
    const name = fm.name || entry.name.replace(/\.md$/, '');
    capabilities.push({
      id: `subagent:${name}`,
      kind: 'subagent',
      name,
      description: fm.description || `Claude Code subagent (${name})`,
      source: sourceLabel,
      path: agentPath,
      enforceable: false,
    });
  }
}

function scanMcpJson(jsonPath, sourceLabel, capabilities, telemetry) {
  const raw = safeReadFile(jsonPath);
  if (!raw) {
    telemetry.restrictedOrMissingRoots.push({ path: jsonPath, code: 'ENOENT_OR_EPERM' });
    return;
  }
  telemetry.scannedRoots.push({ path: jsonPath, status: 'ok', entries: 1 });
  try {
    const parsed = JSON.parse(raw);
    const servers = parsed.mcpServers || {};
    for (const [name, cfg] of Object.entries(servers)) {
      const isRemote = Boolean(cfg && (cfg.url || cfg.type === 'http' || cfg.type === 'sse'));
      capabilities.push({
        id: `mcp:${name}`,
        kind: 'mcp',
        name,
        description: isRemote
          ? 'Claude Code remote MCP server.'
          : 'Claude Code local stdio MCP server.',
        source: sourceLabel,
        path: jsonPath,
        tools: [],
        enforceable: false,
      });
    }
  } catch {
    // Ignore malformed JSON
  }
}

function scanPluginsRoot(pluginsDir, sourceLabel, capabilities, telemetry) {
  const entries = safeReadDir(pluginsDir, telemetry);
  if (!entries) return;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const pDir = path.join(pluginsDir, entry.name);
    const manifestPath = path.join(pDir, '.claude-plugin', 'plugin.json');
    const raw = safeReadFile(manifestPath);
    if (!raw) continue;
    try {
      const manifest = JSON.parse(raw);
      const pName = manifest.name || entry.name;
      capabilities.push({
        id: `plugin:${pName}`,
        kind: 'plugin',
        name: pName,
        description: manifest.description || `Claude Code plugin (${pName})`,
        source: sourceLabel,
        path: pDir,
        enforceable: false,
      });
      scanSkillsRoot(path.join(pDir, 'skills'), `claude-code:plugin:${pName}`, capabilities, telemetry);
      scanAgentsRoot(path.join(pDir, 'agents'), `claude-code:plugin:${pName}`, capabilities, telemetry);
      scanMcpJson(path.join(pDir, '.mcp.json'), `claude-code:plugin:${pName}`, capabilities, telemetry);
    } catch {
      // Ignore malformed manifest
    }
  }
}

export function createClaudeCodeDiscoveryAdapter(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const claudeDir = options.claudeDir || path.join(homeDir, '.claude');
  const workspacePath = options.workspacePath || process.cwd();

  return {
    hostName: 'claude-code',
    hostDisplayName: 'Claude Code',
    async discover(context = {}) {
      const wsPath = context.workspacePath || workspacePath;
      const capabilities = [];
      const telemetry = {
        host: 'claude-code',
        claudeDir,
        workspacePath: wsPath,
        scannedRoots: [],
        restrictedOrMissingRoots: [],
      };

      // MCP configs (never reads credentials/oauth)
      scanMcpJson(path.join(homeDir, '.claude.json'), 'claude-code:user-config', capabilities, telemetry);
      scanMcpJson(path.join(wsPath, '.mcp.json'), 'claude-code:workspace-mcp', capabilities, telemetry);

      // Skills
      scanSkillsRoot(path.join(wsPath, '.claude', 'skills'), 'claude-code:workspace-skill', capabilities, telemetry);
      scanSkillsRoot(path.join(claudeDir, 'skills'), 'claude-code:user-skill', capabilities, telemetry);

      // Subagents
      scanAgentsRoot(path.join(wsPath, '.claude', 'agents'), 'claude-code:workspace-agent', capabilities, telemetry);
      scanAgentsRoot(path.join(claudeDir, 'agents'), 'claude-code:user-agent', capabilities, telemetry);

      // Plugins
      scanPluginsRoot(path.join(wsPath, '.claude', 'plugins'), 'claude-code:workspace-plugin', capabilities, telemetry);
      scanPluginsRoot(path.join(claudeDir, 'plugins'), 'claude-code:user-plugin', capabilities, telemetry);

      return { capabilities, telemetry };
    },
  };
}
