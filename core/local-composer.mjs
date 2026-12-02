/**
 * Shared Local Composer HTTP Bridge for Terminal Coding Hosts
 * (Codex CLI, OpenCode CLI, Claude Code CLI).
 *
 * Serves ui/composer.html with full capability discovery, prompt breakdown,
 * shared ~/.eispatch/library.json persistence, and explicit Approve -> Dispatch
 * (either dispatching via the host's supported session API or falling back to
 * explicit copy-and-submit when no active session handle exists).
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { discoverCapabilities } from './discovery.mjs';
import { recommendCapabilities, suggestTaskBreakdown, recommendForTasks } from './recommender.mjs';
import { buildCompositionGraph, buildHierarchicalTasks } from './graph.mjs';
import { compileDispatchPlan } from './compiler.mjs';
import {
  resolveProjectContext,
  suggestPromptMetadata,
  listLibrary,
  savePromptEntry,
  updatePromptEntry,
  duplicatePromptEntry,
  deletePromptEntry,
  validateEntryCapabilities,
  exportLibraryJson,
  importLibraryJson,
} from './library.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HTML_PATH = path.resolve(__dirname, '../ui/composer.html');

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (err) {
        reject(err);
      }
    });
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj, null, 2));
}

/**
 * Start an interactive local EISPATCH composer server for a host adapter.
 * @param {object} opts
 * @param {object} opts.adapter - Host discovery adapter
 * @param {string} [opts.initialPrompt]
 * @param {string} [opts.workspacePath]
 * @param {object[]} [opts.initialTasks]
 * @param {string} [opts.libraryPath]
 * @param {Function} [opts.onDispatch] - async (compiledPrompt, meta) => { mode, detail }
 * @param {number} [opts.port]
 */
export async function startLocalComposerServer(opts) {
  const {
    adapter,
    initialPrompt = 'Create a calculator.',
    workspacePath = process.cwd(),
    initialTasks = null,
    libraryPath,
    onDispatch,
    port = 0,
  } = opts;

  const hostLabel = adapter.hostDisplayName || adapter.hostName || 'Host';

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url, 'http://127.0.0.1');
      const pathname = reqUrl.pathname;

      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        const html = fs.readFileSync(HTML_PATH, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/compose') {
        const body = await readJsonBody(req);
        const prompt = String(body.prompt || initialPrompt).trim();
        const ws = String(body.workspacePath || workspacePath || '').trim() || process.cwd();
        const projectContext = resolveProjectContext(body.workspacePath ?? workspacePath);
        const discovery = await discoverCapabilities(adapter, { workspacePath: ws });
        const recs = recommendCapabilities(prompt, discovery.capabilities);
        const graph = buildCompositionGraph(prompt, recs);

        let tasks = [];
        const seedTasks = Array.isArray(body.tasks) ? body.tasks : initialTasks;
        if (Array.isArray(seedTasks) && seedTasks.length > 0) {
          const recsPerTask = recommendForTasks(seedTasks, discovery.capabilities);
          tasks = buildHierarchicalTasks(prompt, recsPerTask);
        }

        const selected = graph.nodes.filter((n) => n.type === 'capability' && n.selected);
        const preview = compileDispatchPlan({
          prompt,
          selectedNodes: selected,
          tasks,
          host: discovery.host,
        });
        return sendJson(res, 200, {
          host: discovery.host,
          hostLabel,
          prompt,
          projectContext,
          suggestedMetadata: suggestPromptMetadata(prompt, { tasks }),
          counts: discovery.counts,
          telemetry: discovery.telemetry,
          graph,
          tasks,
          preview,
        });
      }

      if (req.method === 'POST' && pathname === '/api/breakdown') {
        const body = await readJsonBody(req);
        const prompt = String(body.prompt || '').trim();
        const ws = String(body.workspacePath || workspacePath || '').trim() || process.cwd();
        const discovery = await discoverCapabilities(adapter, { workspacePath: ws });
        const seedTasks = Array.isArray(body.tasks) && body.tasks.length > 0
          ? body.tasks
          : suggestTaskBreakdown(prompt);
        const recsPerTask = recommendForTasks(seedTasks, discovery.capabilities);
        const tasks = buildHierarchicalTasks(prompt, recsPerTask);
        const preview = compileDispatchPlan({ prompt, tasks, host: discovery.host });
        return sendJson(res, 200, { prompt, tasks, preview });
      }

      if (req.method === 'POST' && pathname === '/api/compile') {
        const body = await readJsonBody(req);
        const compiled = compileDispatchPlan({
          prompt: body.prompt || '',
          selectedNodes: Array.isArray(body.selectedNodes) ? body.selectedNodes : [],
          tasks: Array.isArray(body.tasks) ? body.tasks : [],
          globalNotes: body.globalNotes || '',
          manualFinalPrompt: body.manualFinalPrompt || '',
          host: adapter.hostName || 'generic',
        });
        return sendJson(res, 200, compiled);
      }

      if (req.method === 'POST' && pathname === '/api/dispatch') {
        const body = await readJsonBody(req);
        const compiledPrompt = String(body.compiledPrompt || '');
        if (typeof onDispatch === 'function') {
          const result = await onDispatch(compiledPrompt, body);
          return sendJson(res, 200, {
            dispatchId: `disp_${Date.now()}`,
            host: adapter.hostName,
            ...result,
          });
        }
        return sendJson(res, 200, {
          dispatchId: `copy_${Date.now()}`,
          host: adapter.hostName,
          mode: 'clipboard-fallback',
          note: `No active ${hostLabel} session handle attached. Copy and submit this approved prompt in your ${hostLabel} terminal.`,
        });
      }

      // ---- Shared Project-Aware Library Routes ----
      if (req.method === 'GET' && pathname === '/api/library') {
        const ws = reqUrl.searchParams.get('workspacePath') || workspacePath;
        return sendJson(res, 200, {
          ...listLibrary(libraryPath),
          projectContext: resolveProjectContext(ws),
        });
      }
      if (req.method === 'POST' && pathname === '/api/library/save') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, savePromptEntry(body.entry || body, libraryPath));
      }
      if (req.method === 'POST' && pathname === '/api/library/update') {
        const body = await readJsonBody(req);
        const result = body.action === 'duplicate'
          ? duplicatePromptEntry(body.id, body.patch || {}, libraryPath)
          : updatePromptEntry(body.id, body.patch || {}, libraryPath);
        return sendJson(res, 200, result);
      }
      if (req.method === 'POST' && pathname === '/api/library/delete') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, deletePromptEntry(body.id, libraryPath));
      }
      if (req.method === 'POST' && pathname === '/api/library/validate') {
        const body = await readJsonBody(req);
        const lib = listLibrary(libraryPath);
        const entry = lib.entries.find((e) => e.id === body.id);
        if (!entry) return sendJson(res, 404, { error: `Saved prompt not found: ${body.id}` });
        const ws = String(body.workspacePath || workspacePath || '').trim() || process.cwd();
        const discovery = await discoverCapabilities(adapter, { workspacePath: ws });
        return sendJson(res, 200, validateEntryCapabilities(entry, discovery.capabilities));
      }
      if (req.method === 'GET' && pathname === '/api/library/export') {
        const pk = reqUrl.searchParams.get('projectKey') || null;
        return sendJson(res, 200, { json: exportLibraryJson(libraryPath, pk) });
      }
      if (req.method === 'POST' && pathname === '/api/library/import') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, importLibraryJson(body.json || '', libraryPath));
      }

      res.writeHead(404);
      res.end('Not Found');
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    server,
    port: addr.port,
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
