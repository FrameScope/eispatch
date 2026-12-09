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
import { recommendCapabilities, suggestTaskBreakdown, recommendForTasks } from '../../core/recommender.mjs';
import { buildCompositionGraph, buildHierarchicalTasks } from '../../core/graph.mjs';
import { compileDispatchPlan } from '../../core/compiler.mjs';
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
} from '../../core/library.mjs';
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
        tasks: {
          type: 'array',
          description: 'Optional host-suggested task breakdown sections for complex multi-part prompts.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              prompt: { type: 'string' },
            },
            required: ['title', 'prompt'],
          },
        },
      },
      required: [],
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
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
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  {
    name: 'dispatch_breakdown',
    title: 'Break Down Prompt into Tasks',
    description: 'App-only tool to decompose a complex prompt into editable task sections and recommend capabilities independently per task.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        workspacePath: { type: 'string' },
        tasks: { type: 'array', items: { type: 'object' } },
      },
      required: ['prompt'],
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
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
    description: 'App-only tool to compile user-approved capability nodes (or task breakdown sections) and edited instructions into a finalized prompt and manifest.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        selectedNodes: { type: 'array', items: { type: 'object' } },
        tasks: { type: 'array', items: { type: 'object' } },
        globalNotes: { type: 'string' },
        manualFinalPrompt: { type: 'string' },
      },
      required: ['prompt'],
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  {
    name: 'dispatch_library_list',
    title: 'List Saved Prompt Library',
    description: 'App-only tool to list saved prompt compositions organized by Project -> Category -> Prompt.',
    inputSchema: {
      type: 'object',
      properties: {
        workspacePath: { type: 'string' },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'dispatch_library_save',
    title: 'Save Prompt to Library',
    description: 'App-only tool to save or update a prompt composition in ~/.eispatch/library.json.',
    inputSchema: {
      type: 'object',
      properties: {
        entry: { type: 'object' },
      },
      required: ['entry'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'dispatch_library_update',
    title: 'Update Saved Prompt',
    description: 'App-only tool to rename, edit, move, or duplicate a saved prompt entry.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string' },
        id: { type: 'string' },
        patch: { type: 'object' },
      },
      required: ['id'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'dispatch_library_delete',
    title: 'Delete Saved Prompt',
    description: 'App-only tool to delete a saved prompt entry.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
      },
      required: ['id'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'dispatch_library_validate',
    title: 'Validate Saved Prompt Capabilities',
    description: 'App-only tool to check saved prompt capabilities against live installed host capabilities.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        workspacePath: { type: 'string' },
      },
      required: ['id'],
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'dispatch_library_export',
    title: 'Export Prompt Library JSON',
    description: 'App-only tool to export saved prompt library entries as JSON.',
    inputSchema: {
      type: 'object',
      properties: {
        projectKey: { type: 'string' },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'dispatch_library_import',
    title: 'Import Prompt Library JSON',
    description: 'App-only tool to import saved prompt entries from JSON.',
    inputSchema: {
      type: 'object',
      properties: {
        json: { type: 'string' },
      },
      required: ['json'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    _meta: { ui: { visibility: ['app'] } },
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

async function buildComposerPayload(prompt = '', workspacePath = '', hostTasks = null) {
  const effectivePrompt = String(prompt || '').trim() || 'Create a calculator.';
  const effectiveWorkspace = String(workspacePath || '').trim() || process.cwd();
  const projectContext = resolveProjectContext(workspacePath || '');
  const adapter = createAntigravityDiscoveryAdapter({ workspacePath: effectiveWorkspace });
  const discovery = await discoverCapabilities(adapter, { workspacePath: effectiveWorkspace });
  const recommendations = recommendCapabilities(effectivePrompt, discovery.capabilities);
  const graph = buildCompositionGraph(effectivePrompt, recommendations);

  let tasks = [];
  if (Array.isArray(hostTasks) && hostTasks.length > 0) {
    const recsPerTask = recommendForTasks(hostTasks, discovery.capabilities);
    tasks = buildHierarchicalTasks(effectivePrompt, recsPerTask);
  }

  const initialSelected = graph.nodes.filter((n) => n.type === 'capability' && n.selected);
  const initialCompilation = compileDispatchPlan({
    prompt: effectivePrompt,
    selectedNodes: initialSelected,
    tasks,
    host: discovery.host,
  });

  return {
    host: discovery.host,
    prompt: effectivePrompt,
    projectContext,
    suggestedMetadata: suggestPromptMetadata(effectivePrompt, { tasks }),
    counts: discovery.counts,
    telemetry: discovery.telemetry,
    graph,
    tasks,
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
          const payload = await buildComposerPayload(args.prompt, args.workspacePath, args.tasks);
          const recNames = payload.graph.nodes
            .filter((n) => n.type === 'capability' && n.selected)
            .map((n) => `${n.kind}:${n.label}`);
          const taskNote = payload.tasks.length > 0
            ? ` Pre-composed ${payload.tasks.length} task sections.`
            : '';

          return sendResult(id, {
            content: [
              {
                type: 'text',
                text:
                  `EISPATCH Composer opened for "${payload.prompt}". ` +
                  `Discovered ${payload.graph.nodes.length - 1} capabilities across Antigravity; ` +
                  `recommended ${recNames.length} (${recNames.join(', ')}).${taskNote} ` +
                  `Await explicit user approval and dispatch from the composer UI before executing the task.`,
              },
            ],
            structuredContent: payload,
          });
        }

        if (toolName === 'dispatch_breakdown') {
          const effectivePrompt = String(args.prompt || '').trim();
          const workspacePath = args.workspacePath || process.cwd();
          const adapter = createAntigravityDiscoveryAdapter({ workspacePath });
          const discovery = await discoverCapabilities(adapter, { workspacePath });
          const seedTasks = Array.isArray(args.tasks) && args.tasks.length > 0
            ? args.tasks
            : suggestTaskBreakdown(effectivePrompt);
          const recsPerTask = recommendForTasks(seedTasks, discovery.capabilities);
          const tasks = buildHierarchicalTasks(effectivePrompt, recsPerTask);
          const compiled = compileDispatchPlan({
            prompt: effectivePrompt,
            tasks,
            host: discovery.host,
          });
          return sendResult(id, {
            content: [{ type: 'text', text: `Decomposed "${effectivePrompt}" into ${tasks.length} editable task sections.` }],
            structuredContent: {
              prompt: effectivePrompt,
              tasks,
              preview: compiled,
            },
          });
        }

        if (toolName === 'dispatch_compile') {
          const compiled = compileDispatchPlan({
            prompt: args.prompt || '',
            selectedNodes: Array.isArray(args.selectedNodes) ? args.selectedNodes : [],
            tasks: Array.isArray(args.tasks) ? args.tasks : [],
            globalNotes: args.globalNotes || '',
            manualFinalPrompt: args.manualFinalPrompt || '',
            host: 'antigravity',
          });
          return sendResult(id, {
            content: [{ type: 'text', text: compiled.compiledPrompt }],
            structuredContent: compiled,
          });
        }

        if (toolName === 'dispatch_library_list') {
          const library = listLibrary();
          return sendResult(id, {
            content: [{ type: 'text', text: `Loaded ${library.totalCount} saved prompts.` }],
            structuredContent: {
              ...library,
              projectContext: resolveProjectContext(args.workspacePath || ''),
            },
          });
        }

        if (toolName === 'dispatch_library_save') {
          const result = savePromptEntry(args.entry || {});
          return sendResult(id, {
            content: [{ type: 'text', text: `Saved prompt "${result.entry.title}" (${result.entry.id}).` }],
            structuredContent: result,
          });
        }

        if (toolName === 'dispatch_library_update') {
          const result = args.action === 'duplicate'
            ? duplicatePromptEntry(args.id, args.patch || {})
            : updatePromptEntry(args.id, args.patch || {});
          return sendResult(id, {
            content: [{ type: 'text', text: `Updated prompt "${result.entry.title}".` }],
            structuredContent: result,
          });
        }

        if (toolName === 'dispatch_library_delete') {
          const result = deletePromptEntry(args.id);
          return sendResult(id, {
            content: [{ type: 'text', text: `Deleted prompt ${result.deletedId}.` }],
            structuredContent: result,
          });
        }

        if (toolName === 'dispatch_library_validate') {
          const library = listLibrary();
          const entry = library.entries.find((e) => e.id === args.id);
          if (!entry) {
            return sendError(id, -32602, `Saved prompt not found: ${args.id}`);
          }
          const ws = String(args.workspacePath || '').trim() || process.cwd();
          const adapter = createAntigravityDiscoveryAdapter({ workspacePath: ws });
          const discovery = await discoverCapabilities(adapter, { workspacePath: ws });
          const validation = validateEntryCapabilities(entry, discovery.capabilities);
          return sendResult(id, {
            content: [{ type: 'text', text: `Validated "${entry.title}" (${validation.missingCapabilities.length} missing).` }],
            structuredContent: validation,
          });
        }

        if (toolName === 'dispatch_library_export') {
          const json = exportLibraryJson(undefined, args.projectKey || null);
          return sendResult(id, {
            content: [{ type: 'text', text: json }],
            structuredContent: { json },
          });
        }

        if (toolName === 'dispatch_library_import') {
          const result = importLibraryJson(args.json || '');
          return sendResult(id, {
            content: [{ type: 'text', text: `Imported ${result.importedCount} prompts.` }],
            structuredContent: result,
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
