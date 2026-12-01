#!/usr/bin/env node
/**
 * DISPATCH — Antigravity MCP App Server (SEP-1865 + com.google.antigravity/ui)
 *
 * Exposes:
 *   - Tool `dispatch_compose` (renders ui://dispatch/composer.html inline or in aux_pane)
 *   - App-only Tool `dispatch_discover` (re-scans Antigravity capabilities)
 *   - App-only Tool `dispatch_compile` (compiles edited node graph into finalized prompt)
 *   - Resource `ui://dispatch/composer.html` (MIME: text/html;profile=mcp-app)
 *
 * Zero external dependencies; speaks JSON-RPC 2.0 over stdio.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import { discoverCapabilities } from '../../core/discovery.mjs';
import { recommendCapabilities } from '../../core/recommender.mjs';
import { buildCompositionGraph } from '../../core/graph.mjs';
import { compileDispatchPlan } from '../../core/compiler.mjs';
import { createAntigravityDiscoveryAdapter } from './discovery-adapter.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_URI = 'ui://dispatch/composer.html';
const DEFAULT_HTML_PATH = path.resolve(__dirname, '../../ui/composer.html');

const TOOLS = [
  {
    name: 'dispatch_compose',
    title: 'DISPATCH Visual Prompt Composer',
    description:
      'Discover installed Antigravity capabilities (MCPs, skills, plugins, subagents), recommend relevant ones for the user prompt, and render an interactive node graph to review and approve before execution.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Original user prompt to compose and orchestrate.',
        },
        workspacePath: {
          type: 'string',
          description: 'Optional workspace directory path for project-local capability discovery.',
        },
      },
      required: [],
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'EISPATCH Composer' },
        ],
      },
    },
  },
  {
    name: 'dispatch_discover',
    title: 'Discover Host Capabilities',
    description: 'App-only tool to re-run capability discovery and rebuild graph recommendations.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        workspacePath: { type: 'string' },
      },
      required: [],
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  {
    name: 'dispatch_compile',
    title: 'Compile Approved Prompt Graph',
    description: 'App-only tool to compile user-approved capability nodes and edited instructions into a finalized prompt and manifest.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        selectedNodes: { type: 'array', items: { type: 'object' } },
        globalNotes: { type: 'string' },
      },
      required: ['prompt', 'selectedNodes'],
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

async function buildComposerPayload(prompt = '', workspacePath = process.cwd()) {
  const effectivePrompt = String(prompt || '').trim() || 'Create a calculator.';
  const adapter = createAntigravityDiscoveryAdapter({ workspacePath });
  const discovery = await discoverCapabilities(adapter, { workspacePath });
  const recommendations = recommendCapabilities(effectivePrompt, discovery.capabilities);
  const graph = buildCompositionGraph(effectivePrompt, recommendations);
  const initialSelected = graph.nodes.filter((n) => n.type === 'capability' && n.selected);
  const initialCompilation = compileDispatchPlan({
    prompt: effectivePrompt,
    selectedNodes: initialSelected,
    host: discovery.host,
  });

  return {
    host: discovery.host,
    prompt: effectivePrompt,
    counts: discovery.counts,
    telemetry: discovery.telemetry,
    graph,
    preview: initialCompilation,
  };
}

async function handleRequest(req) {
  const { id, method, params = {} } = req;

  // Notifications have no id
  if (id === undefined || id === null) {
    return;
  }

  try {
    switch (method) {
      case 'initialize': {
        return sendResult(id, {
          protocolVersion: params.protocolVersion || '2025-03-26',
          serverInfo: {
            name: 'dispatch-antigravity-poc',
            version: '0.1.0',
          },
          capabilities: {
            tools: {},
            resources: {},
          },
        });
      }

      case 'ping': {
        return sendResult(id, {});
      }

      case 'tools/list': {
        return sendResult(id, { tools: TOOLS });
      }

      case 'resources/list': {
        return sendResult(id, {
          resources: [
            {
              uri: APP_URI,
              name: 'DISPATCH Visual Prompt Composer UI',
              description: 'Interactive node graph for reviewing capabilities and compiling approved prompts.',
              mimeType: 'text/html;profile=mcp-app',
              _meta: {
                ui: {
                  prefersBorder: false,
                },
              },
            },
          ],
        });
      }

      case 'resources/read': {
        if (params.uri !== APP_URI) {
          return sendError(id, -32602, `Unknown resource URI: ${params.uri}`);
        }
        const htmlPath = process.env.DISPATCH_APP_HTML || DEFAULT_HTML_PATH;
        const html = fs.readFileSync(htmlPath, 'utf8');
        return sendResult(id, {
          contents: [
            {
              uri: APP_URI,
              mimeType: 'text/html;profile=mcp-app',
              text: html,
            },
          ],
        });
      }

      case 'tools/call': {
        const toolName = params.name;
        const args = params.arguments || {};

        if (toolName === 'dispatch_compose' || toolName === 'dispatch_discover') {
          const payload = await buildComposerPayload(args.prompt, args.workspacePath);
          const recNames = payload.graph.nodes
            .filter((n) => n.type === 'capability' && n.selected)
            .map((n) => `${n.kind}:${n.label}`);

          return sendResult(id, {
            content: [
              {
                type: 'text',
                text:
                  `DISPATCH Composer opened for "${payload.prompt}". ` +
                  `Discovered ${payload.graph.nodes.length - 1} capabilities across Antigravity; ` +
                  `recommended ${recNames.length} (${recNames.join(', ')}). ` +
                  `Await explicit user approval and dispatch from the composer UI before executing the task.`,
              },
            ],
            structuredContent: payload,
          });
        }

        if (toolName === 'dispatch_compile') {
          const compiled = compileDispatchPlan({
            prompt: args.prompt || '',
            selectedNodes: Array.isArray(args.selectedNodes) ? args.selectedNodes : [],
            globalNotes: args.globalNotes || '',
            host: 'antigravity',
          });
          return sendResult(id, {
            content: [{ type: 'text', text: compiled.compiledPrompt }],
            structuredContent: compiled,
          });
        }

        return sendError(id, -32601, `Unknown tool: ${toolName}`);
      }

      default:
        return sendError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    return sendError(id, -32603, err?.message || String(err));
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const req = JSON.parse(trimmed);
    handleRequest(req);
  } catch (err) {
    sendError(null, -32700, `Parse error: ${err.message}`);
  }
});
