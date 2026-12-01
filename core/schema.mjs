/**
 * Host-independent canonical data shapes and validators for EISPATCH.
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
 * Redact credentials, bearer tokens, API keys, and connection URLs from
 * discovered capability metadata so secrets never leak into UI tooltips or prompts.
 * @param {string} text
 * @returns {string}
 */
export function sanitizeMetadataText(text) {
  return String(text || '')
    // Redact any http(s)/ws(s) URLs (including userinfo, hostnames, and query tokens)
    .replace(/\b(?:https?|wss?):\/\/[^\s)\]]+/gi, '[redacted-url]')
    // Redact common bearer / token / api_key patterns
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/\b(?:api[_-]?key|token|secret|password|passwd|auth)\s*[:=]\s*[^\s,&;)]+/gi, '[redacted-credential]')
    .replace(/\b(?:sk-[A-Za-z0-9]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|AIza[0-9A-Za-z_-]{20,})\b/g, '[redacted-token]')
    .trim();
}

/**
 * Normalize a raw capability record from any host adapter into the canonical schema.
 * Note: `enforceable` defaults to `false` (advisory) unless a host adapter explicitly
 * confirms an active runtime enforcement hook/policy engine for this capability.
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
    description: sanitizeMetadataText(raw.description || ''),
    source: String(raw.source || 'unknown'),
    path: raw.path ? String(raw.path) : null,
    tools: Array.isArray(raw.tools) ? raw.tools.map(String) : [],
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    enforceable: raw.enforceable === true,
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
