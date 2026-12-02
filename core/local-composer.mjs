/**
 * Shared Local Composer HTTP Bridge for Terminal Coding Hosts
 * (Codex CLI, OpenCode CLI, Claude Code CLI).
 *
 * Security model:
 *   - Bound strictly to 127.0.0.1 with an ephemeral per-session cryptographic token
 *     injected into the served HTML (`window.__EISPATCH_LOCAL_SESSION__`).
 *   - Rejects cross-origin requests (strict Origin, Referer, and Host checks; no CORS *).
 *   - Requires `X-EISPATCH-Token` (constant-time compared) on all `/api/*` endpoints.
 *   - Enforces server-side, session-bound, one-time approval (`POST /api/approve`) tied
 *     to SHA-256 of the exact finalized prompt before `POST /api/dispatch` will execute.
 *   - Rejects unapproved dispatch, post-approval prompt tampering, and token replay.
 */

import crypto from 'node:crypto';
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

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function safeJsonForHtmlScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function safeTokenEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 5 * 1024 * 1024) {
        reject(new Error('Request body too large'));
      }
    });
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
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  });
  res.end(JSON.stringify(obj, null, 2));
}

function isAllowedOrigin(originOrReferer, boundPort) {
  if (!originOrReferer) return true;
  try {
    const parsed = new URL(originOrReferer);
    const allowedHosts = new Set([`127.0.0.1:${boundPort}`, `localhost:${boundPort}`]);
    return parsed.protocol === 'http:' && allowedHosts.has(parsed.host);
  } catch {
    return false;
  }
}

function isAllowedHostHeader(hostHeader, boundPort) {
  if (!hostHeader) return false;
  return hostHeader === `127.0.0.1:${boundPort}` || hostHeader === `localhost:${boundPort}`;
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
 * @param {number} [opts.idleTimeoutMs] - optional idle shutdown timeout (ms)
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
    idleTimeoutMs = 0,
  } = opts;

  const hostLabel = adapter.hostDisplayName || adapter.hostName || 'Host';
  const sessionToken = crypto.randomBytes(24).toString('hex');
  let boundPort = port;
  let activeApproval = null;
  const consumedTokens = new Set();
  let idleTimer = null;

  const touchIdleTimer = () => {
    if (!idleTimeoutMs || idleTimeoutMs <= 0) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      server.close();
    }, idleTimeoutMs);
    idleTimer.unref?.();
  };

  const server = http.createServer(async (req, res) => {
    touchIdleTimer();
    try {
      const reqUrl = new URL(req.url, `http://127.0.0.1:${boundPort || 80}`);
      const pathname = reqUrl.pathname;

      if (!isAllowedHostHeader(req.headers.host, boundPort)) {
        return sendJson(res, 403, { error: 'Invalid Host header.' });
      }

      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        let html = fs.readFileSync(HTML_PATH, 'utf8');
        const bootstrapScript = `<script>window.__EISPATCH_LOCAL_SESSION__ = ${safeJsonForHtmlScript({
          token: sessionToken,
          host: adapter.hostName || 'generic',
          hostLabel,
          initialPrompt,
        })};</script>`;
        if (html.includes('</head>')) {
          html = html.replace('</head>', () => `${bootstrapScript}\n</head>`);
        } else {
          html = `${bootstrapScript}\n${html}`;
        }
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
        });
        res.end(html);
        return;
      }

      // All /api/* endpoints require same-origin validation and session token authentication
      if (pathname.startsWith('/api/')) {
        if (req.headers.origin && !isAllowedOrigin(req.headers.origin, boundPort)) {
          return sendJson(res, 403, { error: 'Cross-origin request rejected.' });
        }
        if (req.headers.referer && !isAllowedOrigin(req.headers.referer, boundPort)) {
          return sendJson(res, 403, { error: 'Cross-origin referer rejected.' });
        }
        const providedToken = String(req.headers['x-eispatch-token'] || '');
        if (!safeTokenEqual(providedToken, sessionToken)) {
          return sendJson(res, 401, { error: 'Missing or invalid EISPATCH session token.' });
        }
      }

      if (req.method === 'POST' && pathname === '/api/compose') {
        activeApproval = null;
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
        activeApproval = null;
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
        activeApproval = null;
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

      if (req.method === 'POST' && pathname === '/api/approve') {
        const body = await readJsonBody(req);
        const compiledPrompt = String(body.compiledPrompt || '');
        if (!compiledPrompt.trim()) {
          return sendJson(res, 400, { error: 'Cannot approve an empty prompt.' });
        }
        const promptHash = sha256(compiledPrompt);
        const approvalToken = crypto.randomBytes(24).toString('hex');
        activeApproval = {
          approvalToken,
          promptHash,
          createdAt: Date.now(),
          used: false,
        };
        return sendJson(res, 200, {
          ok: true,
          approvalToken,
          promptHash,
        });
      }

      if (req.method === 'POST' && pathname === '/api/revoke-approval') {
        const body = await readJsonBody(req);
        const tokenToRevoke = typeof body.approvalToken === 'string' ? body.approvalToken : '';
        if (tokenToRevoke) {
          consumedTokens.add(tokenToRevoke);
          if (activeApproval && safeTokenEqual(tokenToRevoke, activeApproval.approvalToken)) {
            activeApproval = null;
          }
        } else {
          if (activeApproval?.approvalToken) {
            consumedTokens.add(activeApproval.approvalToken);
          }
          activeApproval = null;
        }
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/dispatch') {
        const body = await readJsonBody(req);
        const compiledPrompt = String(body.compiledPrompt || '');
        const approvalToken = String(body.approvalToken || '');

        if (!approvalToken) {
          return sendJson(res, 403, {
            error: 'Approval required: dispatch rejected because no server-issued approvalToken was provided.',
          });
        }
        if (consumedTokens.has(approvalToken)) {
          return sendJson(res, 409, {
            error: 'Replay rejected: this approvalToken has already been consumed.',
          });
        }
        if (!activeApproval || activeApproval.used || !safeTokenEqual(approvalToken, activeApproval.approvalToken)) {
          return sendJson(res, 403, {
            error: 'Invalid or revoked approvalToken. Re-approve the finalized prompt before dispatching.',
          });
        }

        const incomingHash = sha256(compiledPrompt);
        if (incomingHash !== activeApproval.promptHash) {
          return sendJson(res, 409, {
            error: 'Prompt integrity mismatch: finalized prompt differs from the approved prompt.',
          });
        }

        // Consume one-time approval token atomically BEFORE executing dispatch
        activeApproval.used = true;
        consumedTokens.add(approvalToken);
        activeApproval = null;

        if (typeof onDispatch === 'function') {
          const result = await onDispatch(compiledPrompt, body);
          return sendJson(res, 200, {
            dispatchId: `disp_${Date.now()}`,
            host: adapter.hostName,
            promptHash: incomingHash,
            ...result,
          });
        }
        return sendJson(res, 200, {
          dispatchId: `copy_${Date.now()}`,
          host: adapter.hostName,
          promptHash: incomingHash,
          mode: 'clipboard-fallback',
          note: `Clipboard fallback (${hostLabel}): No active session injection API is attached. Paste and submit this approved prompt in your ${hostLabel} terminal.`,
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
  boundPort = addr.port;
  touchIdleTimer();

  return {
    server,
    port: boundPort,
    url: `http://127.0.0.1:${boundPort}`,
    sessionToken,
    close: () => {
      if (idleTimer) clearTimeout(idleTimer);
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
