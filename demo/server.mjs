#!/usr/bin/env node
/**
 * Local Preview HTTP Server for EISPATCH Visual Prompt Composer.
 * Lets developers inspect and interact with ui/composer.html in any browser
 * using the exact same host-independent core, Antigravity discovery adapter,
 * and ~/.eispatch/library.json persistence.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { discoverCapabilities } from '../core/discovery.mjs';
import { recommendCapabilities } from '../core/recommender.mjs';
import { buildCompositionGraph } from '../core/graph.mjs';
import { compileDispatchPlan } from '../core/compiler.mjs';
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
} from '../core/library.mjs';
import { createAntigravityDiscoveryAdapter } from '../adapters/antigravity/discovery-adapter.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HTML_PATH = path.resolve(__dirname, '../ui/composer.html');
const PORT = Number(process.env.DISPATCH_PORT || 4177);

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

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const pathname = reqUrl.pathname;

    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const html = fs.readFileSync(HTML_PATH, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/compose') {
      const body = await readJsonBody(req);
      const prompt = String(body.prompt || 'Create a calculator.').trim();
      const ws = String(body.workspacePath || '').trim() || process.cwd();
      const projectContext = resolveProjectContext(body.workspacePath ?? process.cwd());
      const adapter = createAntigravityDiscoveryAdapter({ workspacePath: ws });
      const discovery = await discoverCapabilities(adapter, { workspacePath: ws });
      const recs = recommendCapabilities(prompt, discovery.capabilities);
      const graph = buildCompositionGraph(prompt, recs);
      const selected = graph.nodes.filter((n) => n.type === 'capability' && n.selected);
      const preview = compileDispatchPlan({ prompt, selectedNodes: selected, host: 'antigravity' });
      return sendJson(res, 200, {
        host: discovery.host,
        prompt,
        projectContext,
        suggestedMetadata: suggestPromptMetadata(prompt),
        counts: discovery.counts,
        telemetry: discovery.telemetry,
        graph,
        preview,
      });
    }

    if (req.method === 'POST' && pathname === '/api/compile') {
      const body = await readJsonBody(req);
      const compiled = compileDispatchPlan({
        prompt: body.prompt || '',
        selectedNodes: Array.isArray(body.selectedNodes) ? body.selectedNodes : [],
        tasks: Array.isArray(body.tasks) ? body.tasks : [],
        globalNotes: body.globalNotes || '',
        manualFinalPrompt: body.manualFinalPrompt || '',
        host: 'antigravity',
      });
      return sendJson(res, 200, compiled);
    }

    if (req.method === 'POST' && pathname === '/api/dispatch') {
      const body = await readJsonBody(req);
      return sendJson(res, 200, {
        dispatchId: `preview_${Date.now()}`,
        mode: 'local-preview-simulation',
        note: 'In live Antigravity MCP App mode, this button invokes ui/message (app.sendMessage) into the active conversation.',
        compiledPromptLength: (body.compiledPrompt || '').length,
      });
    }

    // ---- Project-Aware Prompt Library Endpoints ----
    if (req.method === 'GET' && pathname === '/api/library') {
      const ws = reqUrl.searchParams.get('workspacePath') || process.cwd();
      return sendJson(res, 200, {
        ...listLibrary(),
        projectContext: resolveProjectContext(ws),
      });
    }

    if (req.method === 'POST' && pathname === '/api/library/save') {
      const body = await readJsonBody(req);
      return sendJson(res, 200, savePromptEntry(body.entry || body));
    }

    if (req.method === 'POST' && pathname === '/api/library/update') {
      const body = await readJsonBody(req);
      const result = body.action === 'duplicate'
        ? duplicatePromptEntry(body.id, body.patch || {})
        : updatePromptEntry(body.id, body.patch || {});
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && pathname === '/api/library/delete') {
      const body = await readJsonBody(req);
      return sendJson(res, 200, deletePromptEntry(body.id));
    }

    if (req.method === 'POST' && pathname === '/api/library/validate') {
      const body = await readJsonBody(req);
      const library = listLibrary();
      const entry = library.entries.find((e) => e.id === body.id);
      if (!entry) return sendJson(res, 404, { error: `Saved prompt not found: ${body.id}` });
      const ws = String(body.workspacePath || '').trim() || process.cwd();
      const adapter = createAntigravityDiscoveryAdapter({ workspacePath: ws });
      const discovery = await discoverCapabilities(adapter, { workspacePath: ws });
      return sendJson(res, 200, validateEntryCapabilities(entry, discovery.capabilities));
    }

    if (req.method === 'GET' && pathname === '/api/library/export') {
      const projectKey = reqUrl.searchParams.get('projectKey') || null;
      return sendJson(res, 200, { json: exportLibraryJson(undefined, projectKey) });
    }

    if (req.method === 'POST' && pathname === '/api/library/import') {
      const body = await readJsonBody(req);
      return sendJson(res, 200, importLibraryJson(body.json || ''));
    }

    res.writeHead(404);
    res.end('Not Found');
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`EISPATCH Preview Server listening on http://127.0.0.1:${PORT}`);
});
