/**
 * Host-independent Project-Aware Prompt Library for EISPATCH (v1.1).
 *
 * Features:
 *   - Canonical workspace project detection (falls back to "General")
 *   - Automatic categorization, title, and tag suggestions (multilingual)
 *   - Atomic local JSON persistence at ~/.eispatch/library.json (zero dependencies)
 *   - Credential/URL sanitization before persistence
 *   - Capability availability validation upon restoration
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { sanitizeMetadataText } from './schema.mjs';

export const LIBRARY_VERSION = '1.1';

export const DEFAULT_CATEGORIES = Object.freeze([
  'UI & Frontend',
  'Testing & QA',
  'Architecture & Refactoring',
  'Documentation',
  'Research & Analysis',
  'Automation & Tooling',
  'General',
]);

export function getDefaultLibraryPath(homeDir = os.homedir()) {
  return path.join(homeDir, '.eispatch', 'library.json');
}

/**
 * Resolve canonical project identity from a workspace path.
 * Falls back to "General" when no workspace path is available.
 * @param {string} [workspacePath]
 * @returns {{ projectKey: string, projectName: string, canonicalPath: string | null }}
 */
export function resolveProjectContext(workspacePath) {
  const raw = String(workspacePath || '').trim();
  if (!raw) {
    return { projectKey: 'general', projectName: 'General', canonicalPath: null };
  }

  let canonical = path.resolve(raw);
  try {
    if (fs.existsSync(canonical)) {
      canonical = fs.realpathSync(canonical);
    }
  } catch {
    // Keep path.resolve fallback
  }

  // Strip trailing separator except root
  const normalized = canonical.replace(/[\\/]+$/, '') || canonical;
  const projectName = path.basename(normalized) || 'General';
  const keyBase = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
  return {
    projectKey: `proj:${keyBase}`,
    projectName,
    canonicalPath: normalized,
  };
}

const CATEGORY_RULES = [
  {
    category: 'UI & Frontend',
    keywords: [
      'ui', 'ux', 'website', 'webpage', 'homepage', 'gallery', 'landing', 'dashboard',
      'calculator', 'design', 'layout', 'responsive', 'css', 'html', 'component', 'frontend',
      'वेबसाइट', 'डिजाइन', 'क्याल्कुलेटर', 'इन्टरफेस',
    ],
  },
  {
    category: 'Testing & QA',
    keywords: [
      'test', 'testing', 'qa', 'verify', 'verification', 'e2e', 'unit test', 'audit',
      'desktop and mobile', 'browser', 'परीक्षण', 'जाँच',
    ],
  },
  {
    category: 'Documentation',
    keywords: ['doc', 'docs', 'documentation', 'readme', 'guide', 'changelog', 'म्यानुअल', 'कागजात'],
  },
  {
    category: 'Research & Analysis',
    keywords: ['research', 'analyze', 'analysis', 'feasibility', 'compare', 'inspiration', 'अनुसन्धान'],
  },
  {
    category: 'Architecture & Refactoring',
    keywords: ['refactor', 'architecture', 'migrate', 'schema', 'api', 'backend', 'database'],
  },
  {
    category: 'Automation & Tooling',
    keywords: ['automate', 'automation', 'script', 'cli', 'hook', 'plugin', 'mcp', 'workflow'],
  },
];

const TAG_STOP_WORDS = new Set([
  'a', 'an', 'the', 'to', 'for', 'of', 'in', 'on', 'with', 'and', 'or', 'is', 'are',
  'create', 'build', 'make', 'write', 'design', 'test', 'add', 'using', 'from', 'into',
  'eispatch', 'dispatch', 'please', 'website', 'app', 'र', 'बनाउनुहोस्', 'गर्नुहोस्',
]);

/**
 * Deterministically suggest a concise title, category, and tags for a prompt.
 * @param {string} prompt
 * @param {{ tasks?: object[] }} [context]
 */
export function suggestPromptMetadata(prompt, context = {}) {
  const clean = String(prompt || '')
    .replace(/^(?:\/(?:e|d)ispatch|(?:e|d)ispatch:)\s*/i, '')
    .trim();
  const lower = clean.toLowerCase();

  // Title: first sentence/clause, up to 6 words / 48 chars
  const firstClause = clean.split(/[.\n;।]/)[0].trim();
  const words = firstClause.split(/\s+/).filter(Boolean).slice(0, 6);
  let title = words.join(' ');
  if (title.length > 48) {
    title = `${title.slice(0, 45).trim()}…`;
  }
  if (!title) title = 'Untitled Prompt';
  title = title.charAt(0).toUpperCase() + title.slice(1);

  // Category: highest keyword match count
  let bestCategory = 'General';
  let bestScore = 0;
  for (const rule of CATEGORY_RULES) {
    let score = 0;
    for (const kw of rule.keywords) {
      if (lower.includes(kw.toLowerCase())) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      bestCategory = rule.category;
    }
  }

  // Tags: top meaningful domain tokens + breakdown tag if tasks exist
  const tokens = lower
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !TAG_STOP_WORDS.has(w));
  const tags = [];
  for (const tok of tokens) {
    if (!tags.includes(tok)) tags.push(tok);
    if (tags.length >= 4) break;
  }
  if (Array.isArray(context.tasks) && context.tasks.length > 0 && !tags.includes('breakdown')) {
    tags.push('breakdown');
  }

  return { title, category: bestCategory, tags };
}

function sanitizeSavedCapability(cap) {
  return {
    capabilityId: String(cap.capabilityId || cap.id || `${cap.kind || 'skill'}:${cap.label || cap.name || 'unknown'}`),
    ...(cap.instanceId ? { instanceId: String(cap.instanceId) } : {}),
    kind: String(cap.kind || 'skill'),
    label: String(cap.label || cap.name || 'unknown'),
    description: sanitizeMetadataText(cap.description || ''),
    tools: Array.isArray(cap.tools) ? cap.tools.map(String) : [],
    enforceable: cap.enforceable === true,
    instruction: sanitizeMetadataText(cap.instruction || ''),
    order: Number(cap.order ?? 1),
  };
}

function sanitizeSavedTask(task, idx) {
  return {
    id: String(task.id || `task-${idx + 1}`),
    title: String(task.title || `Task ${idx + 1}`).trim(),
    prompt: String(task.prompt || '').trim(),
    order: Number(task.order ?? idx + 1),
    recommendedIds: Array.isArray(task.recommendedIds) ? task.recommendedIds.map(String) : [],
    capabilities: Array.isArray(task.capabilities)
      ? task.capabilities.map(sanitizeSavedCapability)
      : [],
  };
}

function emptyStore() {
  return {
    version: LIBRARY_VERSION,
    entries: [],
  };
}

/**
 * Read library JSON safely. Returns an empty store if the file does not exist.
 */
export function readLibraryStore(libraryPath = getDefaultLibraryPath()) {
  try {
    if (!fs.existsSync(libraryPath)) {
      return emptyStore();
    }
    const raw = fs.readFileSync(libraryPath, 'utf8');
    if (!raw.trim()) return emptyStore();
    const parsed = JSON.parse(raw);
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    return {
      version: String(parsed.version || LIBRARY_VERSION),
      entries,
    };
  } catch {
    return emptyStore();
  }
}

const LOCK_TIMEOUT_MS = 3000;
const STALE_LOCK_MS = 10000;

/**
 * Acquire an exclusive advisory lockfile around ~/.eispatch/library.json
 * to protect concurrent writes across Antigravity, Codex, OpenCode, and Claude Code.
 */
function withLibraryLock(libraryPath, fn) {
  const dir = path.dirname(libraryPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lockPath = `${libraryPath}.lock`;
  const start = Date.now();

  while (true) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeSync(fd, `${process.pid}\n${new Date().toISOString()}\n`);
      fs.closeSync(fd);
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() - start > LOCK_TIMEOUT_MS) {
        throw new Error(`Timed out waiting for library lock: ${lockPath}`);
      }
      // Synchronous brief spin-sleep (15ms) using Atomics.wait
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
    }
  }

  try {
    return fn();
  } finally {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // Ignore if already removed
    }
  }
}

/**
 * Atomically write the library store to disk using temp-file + rename.
 */
export function writeLibraryStore(store, libraryPath = getDefaultLibraryPath()) {
  const dir = path.dirname(libraryPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = path.join(dir, `.library.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 6)}.tmp`);
  const payload = JSON.stringify(
    {
      version: LIBRARY_VERSION,
      updatedAt: new Date().toISOString(),
      entries: Array.isArray(store.entries) ? store.entries : [],
    },
    null,
    2
  );
  fs.writeFileSync(tmpPath, `${payload}\n`, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, libraryPath);
}

/**
 * Group entries into Project -> Category -> Prompt hierarchy.
 */
export function organizeLibrary(entries) {
  const projectMap = new Map();

  for (const entry of entries || []) {
    const pKey = entry.projectKey || 'general';
    if (!projectMap.has(pKey)) {
      projectMap.set(pKey, {
        projectKey: pKey,
        projectName: entry.projectName || 'General',
        canonicalPath: entry.canonicalPath || null,
        totalCount: 0,
        categories: new Map(),
      });
    }
    const proj = projectMap.get(pKey);
    proj.totalCount++;

    const cat = entry.category || 'General';
    if (!proj.categories.has(cat)) {
      proj.categories.set(cat, []);
    }
    proj.categories.get(cat).push(entry);
  }

  return Array.from(projectMap.values())
    .sort((a, b) => {
      if (a.projectKey === 'general') return 1;
      if (b.projectKey === 'general') return -1;
      return a.projectName.localeCompare(b.projectName);
    })
    .map((proj) => ({
      projectKey: proj.projectKey,
      projectName: proj.projectName,
      canonicalPath: proj.canonicalPath,
      totalCount: proj.totalCount,
      categories: Array.from(proj.categories.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([category, prompts]) => ({
          category,
          prompts: [...prompts].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')),
        })),
    }));
}

export function listLibrary(libraryPath = getDefaultLibraryPath()) {
  const store = readLibraryStore(libraryPath);
  return {
    version: store.version,
    libraryPath,
    totalCount: store.entries.length,
    projects: organizeLibrary(store.entries),
    entries: store.entries,
  };
}

/**
 * Save a new or existing prompt composition into ~/.eispatch/library.json.
 */
export function savePromptEntry(input, libraryPath = getDefaultLibraryPath()) {
  return withLibraryLock(libraryPath, () => {
    const store = readLibraryStore(libraryPath);
    const now = new Date().toISOString();
    const originalPrompt = String(input.originalPrompt || '').trim();
    if (!originalPrompt) {
      throw new Error('Cannot save an empty original prompt.');
    }

    const projectCtx = input.projectKey === 'general'
      ? { projectKey: 'general', projectName: 'General', canonicalPath: null }
      : resolveProjectContext(input.workspacePath || input.canonicalPath || '');

    const suggested = suggestPromptMetadata(originalPrompt, { tasks: input.tasks });
    const tasks = Array.isArray(input.tasks) ? input.tasks.map(sanitizeSavedTask) : [];
    const selectedCapabilities = Array.isArray(input.selectedCapabilities)
      ? input.selectedCapabilities.map(sanitizeSavedCapability)
      : [];

    const existingIdx = input.id
      ? store.entries.findIndex((e) => e.id === input.id)
      : -1;

    const entry = {
      id: existingIdx >= 0 ? store.entries[existingIdx].id : `pr_${crypto.randomUUID().slice(0, 8)}`,
      title: String(input.title || suggested.title).trim() || suggested.title,
      projectKey: projectCtx.projectKey,
      projectName: input.projectName ? String(input.projectName).trim() : projectCtx.projectName,
      canonicalPath: projectCtx.canonicalPath,
      category: String(input.category || suggested.category).trim() || 'General',
      tags: Array.isArray(input.tags)
        ? input.tags.map((t) => String(t).trim()).filter(Boolean)
        : suggested.tags,
      originalPrompt,
      mode: tasks.length > 0 ? 'breakdown' : 'simple',
      tasks,
      selectedCapabilities,
      finalEditedPrompt: String(input.finalEditedPrompt || '').trim(),
      manuallyEdited: Boolean(input.manuallyEdited),
      createdAt: existingIdx >= 0 ? store.entries[existingIdx].createdAt : now,
      updatedAt: now,
    };

    if (existingIdx >= 0) {
      store.entries[existingIdx] = entry;
    } else {
      store.entries.unshift(entry);
    }

    writeLibraryStore(store, libraryPath);
    return { entry, library: listLibrary(libraryPath) };
  });
}

/**
 * Rename, edit, or move a saved prompt entry.
 */
export function updatePromptEntry(id, patch = {}, libraryPath = getDefaultLibraryPath()) {
  return withLibraryLock(libraryPath, () => {
    const store = readLibraryStore(libraryPath);
    const idx = store.entries.findIndex((e) => e.id === id);
    if (idx === -1) {
      throw new Error(`Prompt entry not found: ${id}`);
    }

    const prev = store.entries[idx];
    const next = { ...prev, updatedAt: new Date().toISOString() };

    if (patch.title !== undefined) next.title = String(patch.title).trim() || prev.title;
    if (patch.category !== undefined) next.category = String(patch.category).trim() || 'General';
    if (Array.isArray(patch.tags)) {
      next.tags = patch.tags.map((t) => String(t).trim()).filter(Boolean);
    }
    if (patch.originalPrompt !== undefined) next.originalPrompt = String(patch.originalPrompt).trim();
    if (patch.finalEditedPrompt !== undefined) next.finalEditedPrompt = String(patch.finalEditedPrompt).trim();
    if (patch.manuallyEdited !== undefined) next.manuallyEdited = Boolean(patch.manuallyEdited);
    if (Array.isArray(patch.tasks)) {
      next.tasks = patch.tasks.map(sanitizeSavedTask);
      next.mode = next.tasks.length > 0 ? 'breakdown' : 'simple';
    }
    if (Array.isArray(patch.selectedCapabilities)) {
      next.selectedCapabilities = patch.selectedCapabilities.map(sanitizeSavedCapability);
    }

    // Move to another project if requested
    if (patch.projectKey === 'general') {
      next.projectKey = 'general';
      next.projectName = 'General';
      next.canonicalPath = null;
    } else if (patch.workspacePath || patch.canonicalPath) {
      const ctx = resolveProjectContext(patch.workspacePath || patch.canonicalPath);
      next.projectKey = ctx.projectKey;
      next.projectName = patch.projectName ? String(patch.projectName).trim() : ctx.projectName;
      next.canonicalPath = ctx.canonicalPath;
    } else if (patch.projectKey && patch.projectName) {
      next.projectKey = String(patch.projectKey);
      next.projectName = String(patch.projectName).trim();
    }

    store.entries[idx] = next;
    writeLibraryStore(store, libraryPath);
    return { entry: next, library: listLibrary(libraryPath) };
  });
}

/**
 * Duplicate a saved prompt entry with a new ID and fresh timestamps.
 */
export function duplicatePromptEntry(id, overrides = {}, libraryPath = getDefaultLibraryPath()) {
  return withLibraryLock(libraryPath, () => {
    const store = readLibraryStore(libraryPath);
    const orig = store.entries.find((e) => e.id === id);
    if (!orig) {
      throw new Error(`Prompt entry not found: ${id}`);
    }
    const now = new Date().toISOString();
    const copy = {
      ...structuredClone(orig),
      id: `pr_${crypto.randomUUID().slice(0, 8)}`,
      title: String(overrides.title || `${orig.title} (Copy)`).trim(),
      createdAt: now,
      updatedAt: now,
    };
    store.entries.unshift(copy);
    writeLibraryStore(store, libraryPath);
    return { entry: copy, library: listLibrary(libraryPath) };
  });
}

/**
 * Delete a saved prompt entry by ID.
 */
export function deletePromptEntry(id, libraryPath = getDefaultLibraryPath()) {
  return withLibraryLock(libraryPath, () => {
    const store = readLibraryStore(libraryPath);
    const before = store.entries.length;
    store.entries = store.entries.filter((e) => e.id !== id);
    if (store.entries.length === before) {
      throw new Error(`Prompt entry not found: ${id}`);
    }
    writeLibraryStore(store, libraryPath);
    return { deletedId: id, library: listLibrary(libraryPath) };
  });
}

/**
 * Validate a saved prompt entry's capabilities against currently discovered host capabilities.
 * Never mutates or executes; reports available vs missing capabilities cleanly.
 */
export function validateEntryCapabilities(entry, liveCapabilities = []) {
  const liveMap = new Map(
    (liveCapabilities || []).map((c) => [c.id, c])
  );

  const missing = [];
  const checkCap = (cap, scopeLabel) => {
    const live = liveMap.get(cap.capabilityId);
    const available = Boolean(live && live.enabled !== false);
    if (!available) {
      missing.push({
        capabilityId: cap.capabilityId,
        kind: cap.kind,
        label: cap.label,
        scope: scopeLabel,
      });
    }
    return {
      ...cap,
      available,
      // Keep honest runtime enforcement flag from live host if available
      enforceable: live ? live.enforceable === true : false,
    };
  };

  const validatedSelected = (entry.selectedCapabilities || []).map((c) => checkCap(c, 'prompt'));
  const validatedTasks = (entry.tasks || []).map((t) => ({
    ...t,
    capabilities: (t.capabilities || []).map((c) => checkCap(c, t.title)),
  }));

  const uniqueMissing = [];
  const seenMissing = new Set();
  for (const m of missing) {
    if (!seenMissing.has(m.capabilityId)) {
      seenMissing.add(m.capabilityId);
      uniqueMissing.push(m);
    }
  }

  return {
    valid: uniqueMissing.length === 0,
    missingCapabilities: uniqueMissing,
    entry: {
      ...entry,
      selectedCapabilities: validatedSelected,
      tasks: validatedTasks,
    },
  };
}

/**
 * Export library JSON (all entries or filtered by projectKey).
 */
export function exportLibraryJson(libraryPath = getDefaultLibraryPath(), projectKey = null) {
  const store = readLibraryStore(libraryPath);
  const entries = projectKey
    ? store.entries.filter((e) => e.projectKey === projectKey)
    : store.entries;
  return JSON.stringify(
    {
      version: LIBRARY_VERSION,
      exportedAt: new Date().toISOString(),
      entries,
    },
    null,
    2
  );
}

/**
 * Import library JSON entries safely (merges by ID or creates new IDs, sanitizing all metadata).
 */
export function importLibraryJson(jsonStringOrObj, libraryPath = getDefaultLibraryPath()) {
  return withLibraryLock(libraryPath, () => {
    const parsed = typeof jsonStringOrObj === 'string'
      ? JSON.parse(jsonStringOrObj)
      : jsonStringOrObj;
    const incoming = Array.isArray(parsed?.entries)
      ? parsed.entries
      : Array.isArray(parsed)
        ? parsed
        : [];

    if (incoming.length === 0) {
      throw new Error('No prompt entries found in imported JSON.');
    }

    const store = readLibraryStore(libraryPath);
    const byId = new Map(store.entries.map((e) => [e.id, e]));
    let importedCount = 0;

    for (const raw of incoming) {
      const originalPrompt = String(raw?.originalPrompt || '').trim();
      if (!originalPrompt) continue;
      const now = new Date().toISOString();
      const id = raw.id && !byId.has(raw.id)
        ? String(raw.id)
        : `pr_${crypto.randomUUID().slice(0, 8)}`;

      const sanitized = {
        id,
        title: String(raw.title || suggestPromptMetadata(originalPrompt).title).trim(),
        projectKey: String(raw.projectKey || 'general'),
        projectName: String(raw.projectName || 'General').trim(),
        canonicalPath: raw.canonicalPath ? String(raw.canonicalPath) : null,
        category: String(raw.category || 'General').trim(),
        tags: Array.isArray(raw.tags) ? raw.tags.map((t) => String(t).trim()).filter(Boolean) : [],
        originalPrompt,
        mode: Array.isArray(raw.tasks) && raw.tasks.length > 0 ? 'breakdown' : 'simple',
        tasks: Array.isArray(raw.tasks) ? raw.tasks.map(sanitizeSavedTask) : [],
        selectedCapabilities: Array.isArray(raw.selectedCapabilities)
          ? raw.selectedCapabilities.map(sanitizeSavedCapability)
          : [],
        finalEditedPrompt: String(raw.finalEditedPrompt || '').trim(),
        manuallyEdited: Boolean(raw.manuallyEdited),
        createdAt: raw.createdAt || now,
        updatedAt: now,
      };
      store.entries.unshift(sanitized);
      byId.set(id, sanitized);
      importedCount++;
    }

    writeLibraryStore(store, libraryPath);
    return { importedCount, library: listLibrary(libraryPath) };
  });
}
