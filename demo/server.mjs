#!/usr/bin/env node
/**
 * Local Preview HTTP Server for DISPATCH Visual Prompt Composer.
 * Lets developers inspect and interact with ui/composer.html in any browser
 * using the exact same host-independent core and Antigravity discovery adapter.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { discoverCapabilities } from '../core/discovery.mjs';
import { recommendCapabilities } from '../core/recommender.mjs';
import { buildCompositionGraph } from '../core/graph.mjs';
import { compileDispatchPlan } from '../core/compiler.mjs';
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
    if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
      const html = fs.readFileSync(HTML_PATH, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (req.method === 'POST' && req.url === '/api/compose') {
      const body = await readJsonBody(req);
      const prompt = String(body.prompt || 'Create a calculator.').trim();
      const adapter = createAntigravityDiscoveryAdapter({ workspacePath: process.cwd() });
      const discovery = await discoverCapabilities(adapter);
      const recs = recommendCapabilities(prompt, discovery.capabilities);
      const graph = buildCompositionGraph(prompt, recs);
      const selected = graph.nodes.filter((n) => n.type === 'capability' && n.selected);
      const preview = compileDispatchPlan({ prompt, selectedNodes: selected, host: 'antigravity' });
      return sendJson(res, 200, {
        host: discovery.host,
        prompt,
        counts: discovery.counts,
        telemetry: discovery.telemetry,
        graph,
        preview,
      });
    }

    if (req.method === 'POST' && req.url === '/api/compile') {
      const body = await readJsonBody(req);
      const compiled = compileDispatchPlan({
        prompt: body.prompt || '',
        selectedNodes: Array.isArray(body.selectedNodes) ? body.selectedNodes : [],
        globalNotes: body.globalNotes || '',
        host: 'antigravity',
      });
      return sendJson(res, 200, compiled);
    }

    if (req.method === 'POST' && req.url === '/api/dispatch') {
      const body = await readJsonBody(req);
      return sendJson(res, 200, {
        dispatchId: `preview_${Date.now()}`,
        mode: 'local-preview-simulation',
        note: 'In live Antigravity MCP App mode, this button invokes ui/message (app.sendMessage) into the active conversation.',
        compiledPromptLength: (body.compiledPrompt || '').length,
      });
    }

    res.writeHead(404);
    res.end('Not Found');
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`DISPATCH Preview Server listening on http://127.0.0.1:${PORT}`);
});
