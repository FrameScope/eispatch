/**
 * Host-independent canonical data shapes and validators for DISPATCH.
 * Zero dependency on Antigravity or any other agent host.
 */

export const CAPABILITY_KINDS = Object.freeze([
  'mcp',
  'skill',
  'plugin',
  'subagent',
  'rule',
]);

export const EDGE_RELATIONS = Object.freeze({
  mcp: 'provides-tools',
  skill: 'guides-workflow',
  plugin: 'bundles-capabilities',
  subagent: 'delegates-subtask',
  rule: 'constrains-output',
});

/**
 * Normalize a raw capability record from any host adapter into the canonical schema.
 * @param {object} raw
 * @returns {object}
 */
export function normalizeCapability(raw) {
  const kind = CAPABILITY_KINDS.includes(raw.kind) ? raw.kind : 'skill';
  const id = String(raw.id || `${kind}:${raw.name || 'unknown'}`);
  return {
    id,
    kind,
    name: String(raw.name || id),
    description: String(raw.description || '').trim(),
    source: String(raw.source || 'unknown'),
    path: raw.path ? String(raw.path) : null,
    tools: Array.isArray(raw.tools) ? raw.tools.map(String) : [],
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    enforceable: kind === 'mcp',
    enabled: raw.enabled !== false,
    meta: raw.meta && typeof raw.meta === 'object' ? raw.meta : {},
  };
}

/**
 * Parse simple YAML frontmatter (name, description) from SKILL.md or agent markdown.
 * Handles both single-line and folded/block scalars (`>-`, `|`).
 * @param {string} markdown
 * @returns {{ name?: string, description?: string, body: string }}
 */
export function parseFrontmatter(markdown) {
  if (!markdown || !markdown.startsWith('---')) {
    return { body: markdown || '' };
  }
  const endIdx = markdown.indexOf('\n---', 3);
  if (endIdx === -1) {
    return { body: markdown };
  }
  const rawYaml = markdown.slice(3, endIdx).replace(/\r\n/g, '\n');
  const body = markdown.slice(endIdx + 4).trim();
  const result = { body };

  const lines = rawYaml.split('\n');
  let activeKey = null;
  let buffer = [];

  const flush = () => {
    if (activeKey) {
      result[activeKey] = buffer.join(' ').replace(/\s+/g, ' ').trim();
      activeKey = null;
      buffer = [];
    }
  };

  for (const line of lines) {
    const keyMatch = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (keyMatch && !line.startsWith(' ') && !line.startsWith('\t')) {
      flush();
      const [, key, val] = keyMatch;
      const trimmed = val.trim();
      if (trimmed === '>' || trimmed === '>-' || trimmed === '|' || trimmed === '|-') {
        activeKey = key;
        buffer = [];
      } else {
        result[key] = trimmed.replace(/^['"]|['"]$/g, '');
      }
    } else if (activeKey && (line.startsWith('  ') || line.startsWith('\t') || line.trim() === '')) {
      if (line.trim()) buffer.push(line.trim());
    }
  }
  flush();

  return result;
}
