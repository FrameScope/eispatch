#!/usr/bin/env node
/**
 * EISPATCH — Claude Code MCP Server
 *
 * Exposes `dispatch_compose` over stdio JSON-RPC. When invoked, starts the shared
 * local EISPATCH composer UI bound to Claude Code discovery + `claude -p --resume <session_id>`
 * (or explicit copy-and-submit fallback when no session_id is attached).
 */

import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { startLocalComposerServer } from '../../core/local-composer.mjs';
import { createClaudeCodeDiscoveryAdapter } from './discovery-adapter.mjs';

let activeServer = null;

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}
function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}
function sendError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function dispatchToClaudeSession(sessionId, compiledPrompt, cwd) {
  if (!sessionId) {
    return {
      mode: 'clipboard-fallback',
      note: 'No active Claude Code session_id provided. Copy and submit this approved prompt in your Claude Code terminal.',
    };
  }
  const child = spawn('claude', ['-p', '--resume', sessionId], {
    cwd: cwd || process.cwd(),
    stdio: ['pipe', 'ignore', 'ignore'],
    detached: true,
    shell: process.platform === 'win32',
  });
  child.stdin.write(compiledPrompt);
  child.stdin.end();
  child.unref();
  return {
    mode: 'claude-headless-resume',
    sessionId,
    note: `Dispatched approved prompt via \`claude -p --resume ${sessionId}\`.`,
  };
}

const TOOLS = [
  {
    name: 'dispatch_compose',
    title: 'EISPATCH Visual Prompt Composer (Claude Code)',
    description:
      'Open the interactive EISPATCH Visual Prompt Composer for Claude Code to discover installed skills, subagents, plugins, and MCPs, and approve/dispatch the finalized prompt.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        workspacePath: { type: 'string' },
        sessionId: { type: 'string' },
        tasks: { type: 'array', items: { type: 'object' } },
      },
      required: [],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
];

async function handleRequest(req) {
  const { id, method, params = {} } = req;
  if (id === undefined || id === null) return;

  try {
    if (method === 'initialize') {
      return sendResult(id, {
        protocolVersion: params.protocolVersion || '2025-03-26',
        serverInfo: { name: 'eispatch-claude-code', version: '1.1.0' },
        capabilities: { tools: {} },
      });
    }
    if (method === 'ping') return sendResult(id, {});
    if (method === 'tools/list') return sendResult(id, { tools: TOOLS });

    if (method === 'tools/call' && params.name === 'dispatch_compose') {
      const args = params.arguments || {};
      const ws = String(args.workspacePath || '').trim() || process.cwd();
      const sessionId = String(args.sessionId || '').trim();
      const adapter = createClaudeCodeDiscoveryAdapter({ workspacePath: ws });

      if (activeServer) {
        await activeServer.close();
        activeServer = null;
      }

      activeServer = await startLocalComposerServer({
        adapter,
        initialPrompt: args.prompt || 'Create a calculator.',
        workspacePath: ws,
        initialTasks: Array.isArray(args.tasks) ? args.tasks : null,
        onDispatch: sessionId
          ? (compiledPrompt) => dispatchToClaudeSession(sessionId, compiledPrompt, ws)
          : undefined,
      });

      return sendResult(id, {
        content: [
          {
            type: 'text',
            text:
              `EISPATCH Composer for Claude Code is running at ${activeServer.url}. ` +
              `Open this URL in your browser to review capabilities, edit instructions, click Approve, and click Dispatch.`,
          },
        ],
        structuredContent: {
          host: 'claude-code',
          composerUrl: activeServer.url,
          sessionId: sessionId || null,
        },
      });
    }

    return sendError(id, -32601, `Method or tool not found: ${method}`);
  } catch (err) {
    return sendError(id, -32603, err?.message || String(err));
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    handleRequest(JSON.parse(trimmed));
  } catch (err) {
    sendError(null, -32700, `Parse error: ${err.message}`);
  }
});
