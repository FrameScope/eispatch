/**
 * Host-independent capability discovery orchestrator.
 * Merges, deduplicates, filters self-capabilities, and enriches grounded
 * metadata from actual MCP tool schemas, plugin manifests, and SKILL.md files.
 */

import fs from 'node:fs';
import path from 'node:path';
import { normalizeCapability, sanitizeMetadataText } from './schema.mjs';

const SELF_CAPABILITY_PATTERN = /^(?:e|d)ispatch(?:$|[-_](?:composer|poc|antigravity)|_(?:e|d)ispatch[-_]composer)/i;

export function isSelfCapability(cap) {
  const name = String(cap?.name || '').trim();
  const id = String(cap?.id || '').trim();
  return (
    SELF_CAPABILITY_PATTERN.test(name) ||
    SELF_CAPABILITY_PATTERN.test(id.replace(/^[a-z]+:/i, ''))
  );
}

/**
 * Clean raw metadata description into a concise, readable 1-2 sentence summary
 * without fabricating any information.
 */
function cleanSummary(rawText, maxLen = 175) {
  const cleaned = String(rawText || '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxLen) return cleaned;
  const cut = cleaned.slice(0, maxLen);
  const lastPeriod = cut.lastIndexOf('.');
  if (lastPeriod > 70) return cut.slice(0, lastPeriod + 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > 40 ? lastSpace : maxLen).trim()}…`;
}

/**
 * Inspect real MCP tool schema JSON files (when available on disk) to extract
 * grounded tool descriptions instead of generic placeholder text.
 */
function enrichMcpFromSchemas(cap) {
  if (cap.kind !== 'mcp' || !cap.path) return cap;
  try {
    const stat = fs.statSync(cap.path);
    if (!stat.isDirectory()) return cap;
    const files = fs.readdirSync(cap.path).filter((f) => f.endsWith('.json')).sort();
    const toolSummaries = [];

    for (const file of files.slice(0, 4)) {
      try {
        const schema = JSON.parse(fs.readFileSync(path.join(cap.path, file), 'utf8'));
        if (schema && typeof schema.description === 'string' && schema.description.trim()) {
          const safeDesc = sanitizeMetadataText(schema.description);
          const firstSentence = cleanSummary(safeDesc.split(/(?<=[.!?])\s+/)[0], 88);
          if (firstSentence) toolSummaries.push(firstSentence);
        }
      } catch {
        // Ignore unreadable/malformed tool schema
      }
    }

    if (toolSummaries.length > 0) {
      const grounded = cleanSummary(sanitizeMetadataText(toolSummaries.slice(0, 2).join(' ')), 175);
      return {
        ...cap,
        description: grounded,
      };
    }
  } catch {
    // Path may not be a directory or may be restricted; keep existing description
  }
  return cap;
}

/**
 * Run a host discovery adapter and normalize/deduplicate its output,
 * excluding DISPATCH's own plugin/MCP/skill entries to prevent self-recommendation.
 *
 * @param {object} adapter - Must implement `discover(context)` -> `{ capabilities, telemetry }`
 * @param {object} [context]
 * @returns {Promise<{ host: string, capabilities: object[], counts: object, telemetry: object }>}
 */
export async function discoverCapabilities(adapter, context = {}) {
  if (!adapter || typeof adapter.discover !== 'function') {
    throw new Error('A valid host discovery adapter with a discover() method is required.');
  }

  const rawResult = await adapter.discover(context);
  const seen = new Map();
  let excludedSelfCount = 0;

  for (const item of rawResult.capabilities || []) {
    let normalized = normalizeCapability(item);
    if (isSelfCapability(normalized)) {
      excludedSelfCount++;
      continue;
    }
    normalized = enrichMcpFromSchemas(normalized);
    normalized = {
      ...normalized,
      description: cleanSummary(sanitizeMetadataText(normalized.description), 175),
    };
    if (!seen.has(normalized.id)) {
      seen.set(normalized.id, normalized);
    }
  }

  const capabilities = Array.from(seen.values()).sort((a, b) => {
    if (a.kind !== b.kind) return a.kind.localeCompare(b.kind);
    return a.name.localeCompare(b.name);
  });

  const counts = capabilities.reduce((acc, cap) => {
    acc[cap.kind] = (acc[cap.kind] || 0) + 1;
    return acc;
  }, {});

  return {
    host: adapter.hostName || 'unknown',
    capabilities,
    counts,
    telemetry: {
      ...(rawResult.telemetry || {}),
      excludedSelfCount,
    },
  };
}
