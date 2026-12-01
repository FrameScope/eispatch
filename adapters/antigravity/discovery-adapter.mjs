/**
 * Antigravity Host Discovery Adapter for DISPATCH.
 * Reads documented Antigravity customization roots and MCP metadata without
 * modifying any host configuration or requiring extra authentication.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseFrontmatter } from '../../core/schema.mjs';

const BUILTIN_SUBAGENTS = [
  {
    id: 'subagent:research',
    kind: 'subagent',
    name: 'research',
    description: 'Read-only research subagent for codebase exploration, documentation lookup, and broad surveys.',
    source: 'antigravity:builtin-subagent',
    tags: ['research', 'read-only', 'codebase'],
  },
  {
    id: 'subagent:browser',
    kind: 'subagent',
    name: 'browser',
    description: 'Built-in webview browser subagent for live page rendering, visual UI verification, and interactive browser flows.',
    source: 'antigravity:builtin-subagent',
    tags: ['browser', 'ui', 'preview', 'visual', 'verification'],
  },
  {
    id: 'subagent:image-generator',
    kind: 'subagent',
    name: 'image-generator',
    description: 'Generates or edits visual image assets from a creative brief.',
    source: 'antigravity:builtin-subagent',
    tags: ['image', 'visual', 'assets', 'design'],
  },
  {
    id: 'subagent:self',
    kind: 'subagent',
    name: 'self',
    description: 'General-purpose subagent inheriting full tools and model configuration in an isolated context.',
    source: 'antigravity:builtin-subagent',
    tags: ['general', 'isolated', 'delegation'],
  },
];

function safeReadDir(dirPath, telemetry) {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    telemetry.scannedRoots.push({ path: dirPath, status: 'ok', entries: entries.length });
    return entries;
  } catch (err) {
    telemetry.restrictedOrMissingRoots.push({
      path: dirPath,
      code: err.code || 'ERR',
    });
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
      description: fm.description || `Skill from ${sourceLabel}`,
      source: sourceLabel,
      path: skillMdPath,
      tags: [sourceLabel],
    });
  }
}

function scanPluginsRoot(pluginsDir, sourceLabel, capabilities, telemetry) {
  const entries = safeReadDir(pluginsDir, telemetry);
  if (!entries) return;

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const pluginDir = path.join(pluginsDir, entry.name);
    const manifestRaw = safeReadFile(path.join(pluginDir, 'plugin.json'));
    let manifest = {};
    if (manifestRaw) {
      try {
        manifest = JSON.parse(manifestRaw);
      } catch {
        manifest = { name: entry.name };
      }
    }

    const pluginName = manifest.name || entry.name;
    capabilities.push({
      id: `plugin:${pluginName}`,
      kind: 'plugin',
      name: pluginName,
      description: manifest.description || `Installed Antigravity plugin (${entry.name})`,
      source: sourceLabel,
      path: pluginDir,
      enabled: manifest.disabled !== true,
      meta: { dir: entry.name },
    });

    // Discover bundled skills inside the plugin
    const pluginSkillsDir = path.join(pluginDir, 'skills');
    if (fs.existsSync(pluginSkillsDir)) {
      scanSkillsRoot(pluginSkillsDir, `antigravity:plugin:${pluginName}`, capabilities, telemetry);
    }
  }
}

function scanMcpSchemaRoot(mcpDir, capabilities, telemetry) {
  const entries = safeReadDir(mcpDir, telemetry);
  if (!entries) return;

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const serverDir = path.join(mcpDir, entry.name);
    const files = safeReadDir(serverDir, telemetry) || [];
    const tools = files
      .filter((f) => f.isFile() && f.name.endsWith('.json'))
      .map((f) => f.name.replace(/\.json$/, ''));

    capabilities.push({
      id: `mcp:${entry.name}`,
      kind: 'mcp',
      name: entry.name,
      description: `Antigravity MCP server exposing ${tools.length} tool${tools.length === 1 ? '' : 's'}.`,
      source: 'antigravity:mcp-schemas',
      path: serverDir,
      tools,
      tags: ['mcp', ...tools.slice(0, 5)],
    });
  }
}

function scanMcpConfigFile(configPath, capabilities, telemetry) {
  const raw = safeReadFile(configPath);
  if (!raw) {
    telemetry.restrictedOrMissingRoots.push({ path: configPath, code: 'ENOENT_OR_EPERM' });
    return;
  }
  telemetry.scannedRoots.push({ path: configPath, status: 'ok', entries: 1 });
  try {
    const parsed = JSON.parse(raw);
    const servers = parsed.mcpServers || {};
    for (const [serverName, cfg] of Object.entries(servers)) {
      const isRemote = Boolean(cfg && (cfg.url || cfg.serverUrl));
      capabilities.push({
        id: `mcp:${serverName}`,
        kind: 'mcp',
        name: serverName,
        description: isRemote
          ? 'Remote Streamable HTTP MCP server.'
          : 'Local stdio MCP server.',
        source: 'antigravity:mcp_config',
        path: configPath,
        tools: [],
        enforceable: false,
      });
    }
  } catch {
    // Ignore malformed config safely
  }
}

export function createAntigravityDiscoveryAdapter(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const workspacePath = options.workspacePath || process.cwd();

  return {
    hostName: 'antigravity',
    async discover(context = {}) {
      const wsPath = context.workspacePath || workspacePath;
      const capabilities = [];
      const telemetry = {
        host: 'antigravity',
        homeDir,
        workspacePath: wsPath,
        lsAddressPresent: Boolean(process.env.ANTIGRAVITY_LS_ADDRESS),
        conversationId: process.env.ANTIGRAVITY_CONVERSATION_ID || null,
        scannedRoots: [],
        restrictedOrMissingRoots: [],
      };

      // 1. Workspace customizations (.agents/skills, .agents/plugins)
      scanSkillsRoot(path.join(wsPath, '.agents', 'skills'), 'antigravity:workspace', capabilities, telemetry);
      scanPluginsRoot(path.join(wsPath, '.agents', 'plugins'), 'antigravity:workspace', capabilities, telemetry);

      // 2. Installed Antigravity MCP tool schema directory
      scanMcpSchemaRoot(path.join(homeDir, '.gemini', 'antigravity', 'mcp'), capabilities, telemetry);

      // 3. Global MCP config file
      scanMcpConfigFile(path.join(homeDir, '.gemini', 'config', 'mcp_config.json'), capabilities, telemetry);

      // 4. Global plugins & bundled plugin skills
      scanPluginsRoot(path.join(homeDir, '.gemini', 'config', 'plugins'), 'antigravity:global-plugin', capabilities, telemetry);

      // 5. Global & cross-agent skills
      scanSkillsRoot(path.join(homeDir, '.gemini', 'config', 'skills'), 'antigravity:global-skill', capabilities, telemetry);
      scanSkillsRoot(path.join(homeDir, '.agents', 'skills'), 'antigravity:user-agents-skill', capabilities, telemetry);

      // 6. Built-in Antigravity skills
      scanSkillsRoot(path.join(homeDir, '.gemini', 'antigravity', 'builtin', 'skills'), 'antigravity:builtin-skill', capabilities, telemetry);

      // 7. Built-in Antigravity subagents
      for (const subagent of BUILTIN_SUBAGENTS) {
        capabilities.push(subagent);
      }

      // Avoid redundant plugin wrapper nodes when the plugin's own MCP server is already discovered
      const mcpNames = new Set(
        capabilities.filter((c) => c.kind === 'mcp').map((c) => c.name.toLowerCase())
      );
      const deduped = capabilities.filter((c) => {
        if (c.kind !== 'plugin') return true;
        const pName = c.name.toLowerCase();
        return ![...mcpNames].some((m) => m === pName || m.startsWith(`${pName}_`) || m.endsWith(`_${pName}`));
      });

      return { capabilities: deduped, telemetry };
    },
  };
}
