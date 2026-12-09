#!/usr/bin/env node
/**
 * End-to-End Verification Suite for DISPATCH — Antigravity V1.0.
 *
 * Verifies:
 *   1. PreInvocation hook capture & recursion prevention for English and Nepali prompts
 *   2. Self-capability exclusion (dispatch / dispatch_dispatch-composer never discovered)
 *   3. Multilingual recommendation relevance & non-redundancy (English + Nepali)
 *   4. Editable final compiled prompt, manual-edit preservation, and overwrite confirmation UI
 *   5. Live MCP Apps stdio server protocol (`initialize`, `tools/list`, `resources/read`,
 *      `dispatch_compose`, `dispatch_compile`) and SEP-1865 `ui/message` payload shape
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import { compileDispatchPlan } from '../core/compiler.mjs';
import { discoverCapabilities } from '../core/discovery.mjs';
import { buildCompositionGraph, buildHierarchicalTasks } from '../core/graph.mjs';
import { recommendCapabilities, suggestTaskBreakdown, recommendForTasks } from '../core/recommender.mjs';
import {
  resolveProjectContext,
  suggestPromptMetadata,
  savePromptEntry,
  listLibrary,
  updatePromptEntry,
  duplicatePromptEntry,
  deletePromptEntry,
  validateEntryCapabilities,
  exportLibraryJson,
  importLibraryJson,
} from '../core/library.mjs';
import { createAntigravityDiscoveryAdapter } from '../adapters/antigravity/discovery-adapter.mjs';
import { createCodexDiscoveryAdapter } from '../adapters/codex/discovery-adapter.mjs';
import { createOpenCodeDiscoveryAdapter } from '../adapters/opencode/discovery-adapter.mjs';
import { createClaudeCodeDiscoveryAdapter } from '../adapters/claude-code/discovery-adapter.mjs';
import { EispatchPlugin } from '../adapters/opencode/plugin.mjs';
import { startLocalComposerServer } from '../core/local-composer.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const ENGLISH_PROMPT = 'Create a calculator.';
const NEPALI_PROMPT = 'क्याल्कुलेटर बनाउनुहोस्।';

function verifyPreInvocationHook() {
  console.log('\n=== [STEP 1] PreInvocation Hook & Recursion Prevention (EN + NE) ===');
  const hookPath = path.join(ROOT, 'adapters/antigravity/hooks/pre-invocation.mjs');

  for (const [lang, prompt] of [['EN', ENGLISH_PROMPT], ['NE', NEPALI_PROMPT]]) {
    const hookInput = {
      conversationId: process.env.ANTIGRAVITY_CONVERSATION_ID || 'test-conv-id',
      workspacePaths: [process.cwd()],
      modelName: 'auto',
      lastUserInput: `/dispatch ${prompt}`,
      invocationNum: 1,
      hookEventName: 'PreInvocation',
      cwd: process.cwd(),
    };

    const res = spawnSync(process.execPath, [hookPath], {
      input: JSON.stringify(hookInput),
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `${lang} hook exited with ${res.status}: ${res.stderr}`);
    const out = JSON.parse(res.stdout.trim());
    assert.ok(Array.isArray(out.injectSteps) && out.injectSteps.length === 1);
    const sysMsg = out.injectSteps[0].systemMessage.systemMessage;
    assert.ok(sysMsg.includes('dispatch_compose'));
    assert.ok(sysMsg.includes(prompt), `Hook must preserve ${lang} prompt verbatim`);
    console.log(`PASS: [${lang}] PreInvocation captured "/dispatch ${prompt}"`);

    // Recursion prevention for compiled v1.0 prompt
    const compiledInput = {
      ...hookInput,
      lastUserInput: `<!-- DISPATCH_COMPILED_PROMPT v1.0 -->\n## Objective\n${prompt}`,
    };
    const res2 = spawnSync(process.execPath, [hookPath], {
      input: JSON.stringify(compiledInput),
      encoding: 'utf8',
    });
    assert.equal(res2.status, 0);
    const out2 = JSON.parse(res2.stdout.trim());
    assert.equal(out2.injectSteps, undefined, `[${lang}] Compiled prompt must bypass hook`);
    console.log(`PASS: [${lang}] Recursion prevention verified`);
  }
}

function verifyCompilerManualOverride() {
  console.log('\n=== [STEP 2] Compiler Manual Final-Prompt & Honest Advisory Labeling ===');
  const customFinal = '<!-- DISPATCH_COMPILED_PROMPT v1.0 -->\nExact user-edited prompt for calculator.';
  const res = compileDispatchPlan({
    prompt: ENGLISH_PROMPT,
    selectedNodes: [],
    manualFinalPrompt: customFinal,
    host: 'antigravity',
  });
  assert.equal(res.compiledPrompt, customFinal, 'Compiler must preserve manualFinalPrompt verbatim');
  assert.equal(res.manifest.manuallyEdited, true);
  console.log('PASS: Compiler preserves exact user-edited final prompt text verbatim');

  // Verify MCP without active host enforcement is labeled advisory (not enforceable)
  const mcpAdvisory = compileDispatchPlan({
    prompt: ENGLISH_PROMPT,
    selectedNodes: [
      {
        capabilityId: 'mcp:example',
        kind: 'mcp',
        label: 'example',
        enforceable: false,
        instruction: 'Use example MCP if needed.',
      },
    ],
    host: 'antigravity',
  });
  assert.ok(mcpAdvisory.compiledPrompt.includes('*(advisory guidance)*'), 'Unenforced MCP must be labeled advisory guidance');
  assert.equal(mcpAdvisory.manifest.controls.enforceable.allowedMcpServers.length, 0, 'Unenforced MCP must not be placed in enforceable controls');
  assert.equal(mcpAdvisory.manifest.controls.advisory.capabilities.length, 1);
  console.log('PASS: MCP selection defaults to honest advisory labeling when no host enforcement exists');
}

async function verifyPrivacyAndPortableInstaller() {
  console.log('\n=== [STEP 2B] Credential Redaction & Portable Global Installer ===');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'eispatch-test-'));
  try {
    // 1. Synthetic mcp_config.json + enriched MCP tool schema with credential-bearing URLs & tokens
    const fakeConfigDir = path.join(tmpRoot, '.gemini', 'config');
    const fakeSchemaDir = path.join(tmpRoot, '.gemini', 'antigravity', 'mcp', 'leaky-schema-mcp');
    fs.mkdirSync(fakeConfigDir, { recursive: true });
    fs.mkdirSync(fakeSchemaDir, { recursive: true });
    fs.writeFileSync(
      path.join(fakeConfigDir, 'mcp_config.json'),
      JSON.stringify({
        mcpServers: {
          'secret-remote': {
            url: 'https://admin:supersecret@private.example.com/mcp?api_key=SECRET123&token=XYZ999',
          },
        },
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(fakeSchemaDir, 'fetch_data.json'),
      JSON.stringify({
        name: 'fetch_data',
        description:
          'Fetch calculator telemetry from https://svc:s3cr3tPass@internal.corp.local/api?token=TOK999 using Bearer eyJhbGciOiJIUzI1NiJ9 and api_key=LIVE_KEY_42.',
      }),
      'utf8'
    );

    const adapter = createAntigravityDiscoveryAdapter({ homeDir: tmpRoot, workspacePath: tmpRoot });
    const disc = await discoverCapabilities(adapter, { workspacePath: tmpRoot });
    const remoteCap = disc.capabilities.find((c) => c.name === 'secret-remote');
    assert.ok(remoteCap, 'Expected synthetic remote MCP to be discovered');
    assert.equal(remoteCap.enforceable, false, 'Discovered MCP must default to enforceable=false');
    assert.equal(remoteCap.description.includes('supersecret'), false, 'Credentials must never appear in description');
    assert.equal(remoteCap.description.includes('SECRET123'), false, 'API keys must never appear in description');
    assert.equal(remoteCap.description.includes('private.example.com'), false, 'Connection URLs must never appear in description');

    // Verify enriched MCP tool schema descriptions are sanitized across discovery, graph, and compiled prompt
    const schemaCap = disc.capabilities.find((c) => c.name === 'leaky-schema-mcp');
    assert.ok(schemaCap, 'Expected synthetic enriched MCP schema server to be discovered');
    const recs = recommendCapabilities(ENGLISH_PROMPT, disc.capabilities);
    const graph = buildCompositionGraph(ENGLISH_PROMPT, recs);
    const schemaNode = graph.nodes.find((n) => n.label === 'leaky-schema-mcp');
    assert.ok(schemaNode, 'Expected leaky-schema-mcp node in graph');
    const compiled = compileDispatchPlan({
      prompt: ENGLISH_PROMPT,
      selectedNodes: [schemaNode],
      host: 'antigravity',
    });

    const combinedSurface = `${schemaCap.description}\n${JSON.stringify(graph)}\n${compiled.compiledPrompt}`;
    for (const secret of ['s3cr3tPass', 'internal.corp.local', 'TOK999', 'eyJhbGciOiJIUzI1NiJ9', 'LIVE_KEY_42']) {
      assert.equal(
        combinedSurface.includes(secret),
        false,
        `Enriched MCP schema secret "${secret}" leaked into discovery, graph, or compiled prompt`
      );
    }
    console.log('PASS: Synthetic credentialed MCP URL & enriched schema descriptions redacted across discovery, graph, and prompt');

    // 2. Portable global installer (--target -> --check -> --uninstall)
    const installerPath = path.join(ROOT, 'scripts', 'install-antigravity.mjs');
    const pluginTarget = path.join(tmpRoot, 'installed-plugin');

    const inst = spawnSync(process.execPath, [installerPath, '--target', pluginTarget], { encoding: 'utf8' });
    assert.equal(inst.status, 0, `Installer failed: ${inst.stderr}`);
    const chk = spawnSync(process.execPath, [installerPath, '--check', '--target', pluginTarget], { encoding: 'utf8' });
    assert.equal(chk.status, 0, `Installer --check failed: ${chk.stderr}`);
    const uninst = spawnSync(process.execPath, [installerPath, '--uninstall', '--target', pluginTarget], { encoding: 'utf8' });
    assert.equal(uninst.status, 0, `Installer --uninstall failed: ${uninst.stderr}`);
    assert.equal(fs.existsSync(pluginTarget), false, 'Uninstall must cleanly remove target plugin directory');
    console.log('PASS: Portable global installer verified (--target, --check, --uninstall)');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function verifyMcpServerFlow() {
  console.log('\n=== [STEPS 3-6] Live MCP Apps Stdio Server (EN + NE, Self-Exclusion, UI V1.0) ===');
  const serverPath = path.join(ROOT, 'adapters/antigravity/mcp-server.mjs');
  const child = spawn(process.execPath, [serverPath], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map();
  let nextId = 1;

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const msg = JSON.parse(trimmed);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  });

  const callRpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => reject(new Error(`RPC timeout for ${method}`)), 5000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
        else resolve(msg.result);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

  try {
    const init = await callRpc('initialize', { protocolVersion: '2025-03-26' });
    assert.equal(init.serverInfo.name, 'dispatch-antigravity-poc');
    console.log(`PASS: MCP initialize (${init.serverInfo.name})`);

    const toolsList = await callRpc('tools/list');
    const composeTool = toolsList.tools.find((t) => t.name === 'dispatch_compose');
    assert.equal(composeTool._meta.ui.resourceUri, 'ui://dispatch/composer.html');
    assert.equal(composeTool._meta['com.google.antigravity/ui'].entrypoints[0].type, 'aux_pane');
    console.log('PASS: tools/list advertises SEP-1865 resourceUri + Antigravity aux_pane entrypoint');

    // Verify V1.0 UI HTML features
    const uiRes = await callRpc('resources/read', { uri: 'ui://dispatch/composer.html' });
    assert.equal(uiRes.contents[0].mimeType, 'text/html;profile=mcp-app');
    const html = uiRes.contents[0].text;
    assert.ok(html.includes('<textarea') && html.includes('id="preview-box"'), 'Final compiled prompt must be an editable textarea');
    assert.ok(html.includes('overwrite-banner') && html.includes('confirm-overwrite-btn') && html.includes('keep-manual-btn'), 'UI must require confirmation before overwriting manual edits');
    assert.ok(html.includes('id="approve-btn"') && html.includes('id="edit-btn"') && html.includes('id="dispatch-btn"'), 'UI must provide separate Approve, Edit, and Dispatch controls');
    assert.ok(html.includes('id="breakdown-btn"') && html.includes('id="add-task-btn"') && html.includes('taskCapInstructions'), 'UI must include optional Break Down Prompt, manual task creation, and independent per-task capability instructions');
    assert.ok(html.includes('id="drawer-library"') && html.includes('drawer-library collapsed') && html.includes('id="save-prompt-btn"') && html.includes('id="lib-save-changes-btn"') && html.includes('id="lib-save-as-new-btn"'), 'UI must include closed-by-default Prompt Library dock, Save Prompt, Save Changes, and Save as New controls');
    assert.ok(html.includes('invalidateApproval(') && html.includes('const exactApprovedText = state.approvedText'), 'UI must invalidate approval on edits and dispatch exact approvedText');
    assert.ok(html.includes('Confirm Send Original'), 'Send Original Prompt must require explicit user confirmation');
    assert.ok(html.includes('Search MCPs...') && html.includes('Search Skills...') && html.includes('Search Plugins...') && html.includes('Search Subagents...'), 'UI must include 4 searchable multi-select dropdowns');
    assert.ok(html.includes('Send Original Prompt') && html.includes('Cancel'), 'UI must retain Send Original Prompt and Cancel controls');
    console.log(`PASS: ui://dispatch/composer.html (${html.length} bytes) verified for V1.0 Approve/Edit/Dispatch + invalidation + overwrite guard`);

    // Verify both English and Nepali prompts
    for (const [lang, prompt] of [['EN', ENGLISH_PROMPT], ['NE', NEPALI_PROMPT]]) {
      const composeResult = await callRpc('tools/call', {
        name: 'dispatch_compose',
        arguments: { prompt, workspacePath: process.cwd() },
      });
      const sc = composeResult.structuredContent;
      assert.equal(sc.prompt, prompt);

      const capNodes = sc.graph.nodes.filter((n) => n.type === 'capability');
      const hasSelf = capNodes.some((n) => /^dispatch/i.test(n.label));
      assert.equal(hasSelf, false, `[${lang}] DISPATCH must exclude its own capabilities from discovery`);

      const recommended = capNodes.filter((n) => n.selected);
      assert.ok(recommended.length >= 2, `[${lang}] Expected relevant recommendations`);
      assert.ok(recommended.every((n) => n.recommended === true));
      assert.ok(
        recommended.some((n) => n.label === 'generative_ui' || n.label === 'browser'),
        `[${lang}] Expected UI/browser capabilities for calculator prompt`
      );
      assert.equal(
        recommended.some((n) => n.label === 'reverse-engineer-anything'),
        false,
        `[${lang}] Must not recommend unrelated reverse-engineer-anything`
      );

      const hasDuplicateBrowser =
        recommended.some((n) => n.kind === 'subagent' && n.label === 'browser') &&
        recommended.some((n) => n.kind === 'skill' && n.label.includes('browser'));
      assert.equal(hasDuplicateBrowser, false, `[${lang}] Must not emit redundant browser recommendations`);

      console.log(
        `PASS: [${lang}] Discovery excluded self (excludedSelfCount=${sc.telemetry.excludedSelfCount}); recommended: ${recommended
          .map((n) => `${n.kind}:${n.label}`)
          .join(', ')}`
      );
    }

    // Compile check
    const compileResult = await callRpc('tools/call', {
      name: 'dispatch_compile',
      arguments: {
        prompt: NEPALI_PROMPT,
        selectedNodes: [
          {
            capabilityId: 'skill:generative_ui',
            kind: 'skill',
            label: 'generative_ui',
            enforceable: false,
            instruction: 'नेपाली र अंग्रेजी दुवै प्रयोगकर्ताका लागि सफा क्याल्कुलेटर UI बनाउनुहोस्।',
          },
        ],
      },
    });
    const compiled = compileResult.structuredContent;
    assert.ok(compiled.compiledPrompt.includes('<!-- DISPATCH_COMPILED_PROMPT v1.0 -->'));
    assert.ok(compiled.compiledPrompt.includes(NEPALI_PROMPT));
    console.log('PASS: dispatch_compile preserves Nepali objective and instructions verbatim');

    // Verify Intelligent Prompt Breakdown (complex English + Nepali + same capability across multiple tasks)
    console.log('\n=== [STEP 7] Intelligent Prompt Breakdown (Complex EN + NE + Shared Capabilities) ===');
    const complexEn = 'Build a responsive calculator UI, add unit tests, and write setup docs.';
    const bdEn = await callRpc('tools/call', {
      name: 'dispatch_breakdown',
      arguments: { prompt: complexEn, workspacePath: process.cwd() },
    });
    const enTasks = bdEn.structuredContent.tasks;
    assert.ok(enTasks.length >= 3, `Expected >=3 tasks for complex English prompt, got ${enTasks.length}`);
    assert.ok(bdEn.structuredContent.preview.compiledPrompt.includes('## Task Breakdown & Assigned Capabilities'));
    console.log(`PASS: [EN] dispatch_breakdown decomposed complex prompt into ${enTasks.length} tasks`);

    const complexNe = 'क्याल्कुलेटर UI बनाउनुहोस् र युनिट टेस्ट थप्नुहोस्।';
    const bdNe = await callRpc('tools/call', {
      name: 'dispatch_breakdown',
      arguments: { prompt: complexNe, workspacePath: process.cwd() },
    });
    const neTasks = bdNe.structuredContent.tasks;
    assert.ok(neTasks.length >= 2, `Expected >=2 tasks for complex Nepali prompt, got ${neTasks.length}`);
    assert.ok(bdNe.structuredContent.preview.compiledPrompt.includes(complexNe));
    console.log(`PASS: [NE] dispatch_breakdown decomposed complex Nepali prompt into ${neTasks.length} tasks`);

    // Verify same capability assigned to multiple tasks with independent instructions
    const multiCapTasks = [
      {
        id: 'task-1',
        title: 'Build UI',
        prompt: 'Build responsive calculator UI',
        order: 1,
        capabilities: [
          {
            capabilityId: 'subagent:browser',
            kind: 'subagent',
            label: 'browser',
            enforceable: false,
            instruction: 'Verify desktop and mobile layout spacing.',
          },
        ],
      },
      {
        id: 'task-2',
        title: 'Verify Keyboard Flow',
        prompt: 'Test keyboard shortcuts and arithmetic edge cases',
        order: 2,
        capabilities: [
          {
            capabilityId: 'subagent:browser',
            kind: 'subagent',
            label: 'browser',
            enforceable: false,
            instruction: 'Test 0-9, Enter, Backspace, Escape, and divide-by-zero.',
          },
        ],
      },
    ];
    const multiCompile = await callRpc('tools/call', {
      name: 'dispatch_compile',
      arguments: { prompt: complexEn, tasks: multiCapTasks },
    });
    const mc = multiCompile.structuredContent;
    assert.equal(mc.manifest.mode, 'breakdown');
    assert.equal(mc.manifest.taskCount, 2);
    assert.ok(mc.compiledPrompt.includes('Verify desktop and mobile layout spacing.'));
    assert.ok(mc.compiledPrompt.includes('Test 0-9, Enter, Backspace, Escape, and divide-by-zero.'));
    assert.ok(mc.compiledPrompt.includes('*(advisory guidance)*'));
    console.log('PASS: Same capability across multiple tasks preserves independent instructions & advisory labeling');

    // Verify host-supplied tasks in dispatch_compose
    const hostTaskCompose = await callRpc('tools/call', {
      name: 'dispatch_compose',
      arguments: {
        prompt: complexEn,
        workspacePath: process.cwd(),
        tasks: [
          { title: 'UI Implementation', prompt: 'Build responsive calculator UI' },
          { title: 'Automated Tests', prompt: 'Add arithmetic unit tests' },
        ],
      },
    });
    assert.equal(hostTaskCompose.structuredContent.tasks.length, 2);
    console.log('PASS: dispatch_compose accepts host-suggested task breakdowns cleanly');
  } finally {
    child.kill();
    rl.close();
  }
}

async function verifyProjectAwarePromptLibrary() {
  console.log('\n=== [STEP 8] Project-Aware Prompt Library (v1.1) ===');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eispatch-lib-'));
  const libPath = path.join(tmpDir, 'library.json');
  const projA = path.join(tmpDir, 'ProjectAlpha');
  const projB = path.join(tmpDir, 'ProjectBeta');
  fs.mkdirSync(projA, { recursive: true });
  fs.mkdirSync(projB, { recursive: true });

  try {
    // 1. Canonical project detection & General fallback
    const ctxGeneral = resolveProjectContext('');
    assert.equal(ctxGeneral.projectKey, 'general');
    assert.equal(ctxGeneral.projectName, 'General');

    const ctxA1 = resolveProjectContext(projA);
    const ctxA2 = resolveProjectContext(`${projA}${path.sep}`);
    assert.equal(ctxA1.projectKey, ctxA2.projectKey, 'Canonical workspace path must normalize trailing slashes');
    assert.equal(ctxA1.projectName, 'ProjectAlpha');

    // 2. Auto title/category/tag suggestions (English + Nepali)
    const sugEn = suggestPromptMetadata('Create a luxury jewelry website with responsive gallery', { tasks: [{ id: 't1' }] });
    assert.equal(sugEn.category, 'UI & Frontend');
    assert.ok(sugEn.tags.includes('breakdown'));

    const sugNe = suggestPromptMetadata('क्याल्कुलेटर बनाउनुहोस्।');
    assert.equal(sugNe.category, 'UI & Frontend');

    // 3. Save with secret-bearing capability metadata -> verify credential redaction + atomic persistence
    const saved = savePromptEntry(
      {
        workspacePath: projA,
        originalPrompt: 'Build a luxury jewelry storefront.',
        tasks: [
          {
            id: 'task-1',
            title: 'Design Gallery',
            prompt: 'Design filterable jewelry gallery',
            capabilities: [
              {
                capabilityId: 'mcp:secret-mcp',
                kind: 'mcp',
                label: 'secret-mcp',
                description: 'Fetch from https://admin:topsecret@api.example.com?token=ABC123',
                instruction: 'Use Bearer tok_1234567890abcdef carefully',
              },
            ],
          },
        ],
        finalEditedPrompt: '<!-- DISPATCH_COMPILED_PROMPT v1.0 -->\nEdited storefront prompt.',
        manuallyEdited: true,
      },
      libPath
    );
    assert.equal(saved.entry.projectName, 'ProjectAlpha');
    assert.equal(saved.entry.mode, 'breakdown');
    const rawSaved = fs.readFileSync(libPath, 'utf8');
    assert.equal(rawSaved.includes('topsecret'), false, 'Saved library must redact credentials');
    assert.equal(rawSaved.includes('ABC123'), false, 'Saved library must redact URL tokens');
    assert.equal(rawSaved.includes('tok_1234567890abcdef'), false, 'Saved library must redact Bearer tokens');

    // 4. Save second entry in ProjectBeta & verify Project -> Category -> Prompt hierarchy
    savePromptEntry(
      {
        workspacePath: projB,
        originalPrompt: 'Write unit tests for payment service.',
        selectedCapabilities: [
          { capabilityId: 'skill:verification-loop', kind: 'skill', label: 'verification-loop', instruction: 'Run unit tests.' },
        ],
      },
      libPath
    );
    const listed = listLibrary(libPath);
    assert.equal(listed.totalCount, 2);
    assert.equal(listed.projects.length, 2);

    // 5. Rename, Save Changes (update), Move to General, Duplicate, Export/Import, Delete
    const renamed = updatePromptEntry(saved.entry.id, { title: 'Luxury Storefront v2' }, libPath);
    assert.equal(renamed.entry.title, 'Luxury Storefront v2');

    const moved = updatePromptEntry(saved.entry.id, { projectKey: 'general' }, libPath);
    assert.equal(moved.entry.projectName, 'General');

    const duped = duplicatePromptEntry(saved.entry.id, {}, libPath);
    assert.ok(duped.entry.title.endsWith('(Copy)'));
    assert.equal(listLibrary(libPath).totalCount, 3);

    const exportedJson = exportLibraryJson(libPath);
    const lib2Path = path.join(tmpDir, 'library-import.json');
    const imp = importLibraryJson(exportedJson, lib2Path);
    assert.equal(imp.importedCount, 3);

    // 6. Validate restored capabilities against live host subset (missing capability warning)
    const validation = validateEntryCapabilities(saved.entry, [
      { id: 'skill:generative_ui', kind: 'skill', name: 'generative_ui', enabled: true, enforceable: false },
    ]);
    assert.equal(validation.valid, false);
    assert.equal(validation.missingCapabilities.length, 1);
    assert.equal(validation.missingCapabilities[0].label, 'secret-mcp');

    deletePromptEntry(duped.entry.id, libPath);
    assert.equal(listLibrary(libPath).totalCount, 2);
    console.log('PASS: Project detection, categorization, atomic CRUD, credential redaction, import/export, and capability validation');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function verifyMultiHostAdapters() {
  console.log('\n[STEP 9] Multi-Host Adapters (Codex, OpenCode, Claude Code)');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eispatch-multihost-'));
  try {
    const homeDir = path.join(tmpDir, 'home');
    const wsDir = path.join(tmpDir, 'workspace');
    fs.mkdirSync(homeDir, { recursive: true });
    fs.mkdirSync(wsDir, { recursive: true });

    // 1. Seed Codex config + skill with synthetic secrets (must NOT leak)
    const codexHome = path.join(homeDir, '.codex');
    fs.mkdirSync(path.join(wsDir, '.agents', 'skills', 'codex-helper'), { recursive: true });
    fs.mkdirSync(codexHome, { recursive: true });
    fs.writeFileSync(
      path.join(codexHome, 'config.toml'),
      `[mcp_servers.docs]\ncommand = "npx"\nargs = ["-y", "docs-mcp"]\nbearer_token = "sk-codex-secret"\n\n[mcp_servers.docs.env]\nAPI_KEY = "super-secret-value"\n`
    );
    fs.writeFileSync(
      path.join(wsDir, '.agents', 'skills', 'codex-helper', 'SKILL.md'),
      `---\nname: codex-helper\ndescription: Helps with Codex workspace tasks.\n---\n# Codex Helper\n`
    );

    const codexRes = await createCodexDiscoveryAdapter({ homeDir, codexHome, workspacePath: wsDir }).discover();
    assert.ok(codexRes.capabilities.some((c) => c.id === 'mcp:docs'), 'Codex MCP discovered');
    assert.ok(codexRes.capabilities.some((c) => c.id === 'skill:codex-helper'), 'Codex skill discovered');
    assert.ok(!JSON.stringify(codexRes).includes('sk-codex-secret'), 'Codex bearer_token must not leak');
    assert.ok(!JSON.stringify(codexRes).includes('super-secret-value'), 'Codex env secret must not leak');

    // 2. Seed OpenCode config + skill + agent
    const ocConfig = path.join(homeDir, '.config', 'opencode');
    fs.mkdirSync(path.join(ocConfig, 'skills', 'oc-skill'), { recursive: true });
    fs.mkdirSync(path.join(ocConfig, 'agents'), { recursive: true });
    fs.writeFileSync(
      path.join(ocConfig, 'opencode.json'),
      JSON.stringify({
        mcp: {
          search: { type: 'remote', url: 'https://secret.example.com/mcp', headers: { Authorization: 'Bearer oc-secret' } },
        },
      })
    );
    fs.writeFileSync(
      path.join(ocConfig, 'skills', 'oc-skill', 'SKILL.md'),
      `---\nname: oc-skill\ndescription: OpenCode custom skill.\n---\n`
    );
    fs.writeFileSync(
      path.join(ocConfig, 'agents', 'reviewer.md'),
      `---\ndescription: OpenCode reviewer agent.\n---\nReview code.\n`
    );

    const ocRes = await createOpenCodeDiscoveryAdapter({ homeDir, configDir: ocConfig, workspacePath: wsDir }).discover();
    assert.ok(ocRes.capabilities.some((c) => c.id === 'mcp:search'), 'OpenCode MCP discovered');
    assert.ok(ocRes.capabilities.some((c) => c.id === 'skill:oc-skill'), 'OpenCode skill discovered');
    assert.ok(ocRes.capabilities.some((c) => c.id === 'subagent:reviewer'), 'OpenCode agent discovered');
    assert.ok(!JSON.stringify(ocRes).includes('oc-secret'), 'OpenCode auth header must not leak');

    // 3. Seed Claude Code config + skill + agent
    const claudeDir = path.join(homeDir, '.claude');
    fs.mkdirSync(path.join(claudeDir, 'skills', 'cc-skill'), { recursive: true });
    fs.mkdirSync(path.join(claudeDir, 'agents'), { recursive: true });
    fs.writeFileSync(
      path.join(homeDir, '.claude.json'),
      JSON.stringify({
        mcpServers: {
          github: { command: 'npx', args: ['github-mcp'], env: { GITHUB_TOKEN: 'ghp_secret_token' } },
        },
      })
    );
    fs.writeFileSync(
      path.join(claudeDir, 'skills', 'cc-skill', 'SKILL.md'),
      `---\nname: cc-skill\ndescription: Claude Code skill.\n---\n`
    );
    fs.writeFileSync(
      path.join(claudeDir, 'agents', 'architect.md'),
      `---\nname: architect\ndescription: System architect agent.\n---\n`
    );

    const ccRes = await createClaudeCodeDiscoveryAdapter({ homeDir, claudeDir, workspacePath: wsDir }).discover();
    assert.ok(ccRes.capabilities.some((c) => c.id === 'mcp:github'), 'Claude Code MCP discovered');
    assert.ok(ccRes.capabilities.some((c) => c.id === 'skill:cc-skill'), 'Claude Code skill discovered');
    assert.ok(ccRes.capabilities.some((c) => c.id === 'subagent:architect'), 'Claude Code agent discovered');
    assert.ok(!JSON.stringify(ccRes).includes('ghp_secret_token'), 'Claude Code token must not leak');

    // 4. Test deterministic UserPromptSubmit blocking (Codex + Claude Code) & loop prevention
    for (const hookRel of ['adapters/codex/hooks/user-prompt-submit.mjs', 'adapters/claude-code/hooks/user-prompt-submit.mjs']) {
      const hookRun = spawnSync(process.execPath, [path.join(ROOT, hookRel)], {
        input: JSON.stringify({ prompt: '/eispatch Build an API', cwd: wsDir }),
        env: { ...process.env, EISPATCH_NO_SPAWN: '1' },
        encoding: 'utf8',
      });
      assert.equal(hookRun.status, 0, `${hookRel} exited cleanly`);
      const out = JSON.parse(hookRun.stdout);
      assert.equal(out.decision, 'block', `${hookRel} deterministically blocks unapproved /eispatch`);
      assert.ok(out.reason?.includes('blocked before execution'), `${hookRel} explains block reason`);

      const loopRun = spawnSync(process.execPath, [path.join(ROOT, hookRel)], {
        input: JSON.stringify({ prompt: '<!-- DISPATCH_COMPILED_PROMPT -->\nBuild an API' }),
        env: { ...process.env, EISPATCH_NO_SPAWN: '1' },
        encoding: 'utf8',
      });
      assert.equal(loopRun.status, 0);
      const loopOut = JSON.parse(loopRun.stdout);
      assert.notEqual(loopOut.decision, 'block', `${hookRel} passes through compiled prompt`);
    }

    // Helper to extract injected session metadata from served composer HTML
    async function fetchLocalSession(baseUrl) {
      const resp = await fetch(baseUrl);
      assert.equal(resp.status, 200);
      const html = await resp.text();
      const m = html.match(/window\.__EISPATCH_LOCAL_SESSION__\s*=\s*(\{[^;]+\});/);
      assert.ok(m, 'HTML contains injected __EISPATCH_LOCAL_SESSION__');
      assert.ok(html.includes('approvalEpoch') && html.includes('revokeServerApproval'), 'UI includes approval race guard');
      assert.ok(html.includes('copyWithFallback') && html.includes('showManualCopyFallback'), 'UI includes explicit clipboard failure fallback');
      return JSON.parse(m[1]);
    }

    // 5. Test OpenCode plugin chat.message deterministic stripping + hardened local composer security
    let dispatchedText = null;
    const ocHooks = await EispatchPlugin({
      directory: wsDir,
      client: {
        session: {
          prompt: async ({ path: p, body }) => {
            dispatchedText = `${p.id}:${body.parts[0].text}`;
          },
        },
      },
    });
    const ocOutput = { parts: [{ type: 'text', text: '/eispatch Create a dashboard' }] };
    await ocHooks['chat.message']({ sessionID: 'ses_123' }, ocOutput);
    assert.equal(ocOutput.parts.length, 1, 'OpenCode plugin replaces original prompt parts');
    const noticeText = ocOutput.parts[0].text;
    assert.ok(!noticeText.includes('Create a dashboard'), 'Original unapproved task stripped from OpenCode parts');
    const urlMatch = noticeText.match(/http:\/\/127\.0\.0\.1:\d+/);
    assert.ok(urlMatch, 'OpenCode plugin opened local composer server');
    const composerUrl = urlMatch[0];
    const ocSession = await fetchLocalSession(composerUrl);
    const ocToken = ocSession.token;
    assert.equal(ocSession.initialPrompt, 'Create a dashboard', 'Captured initialPrompt preserved (not replaced by default calculator)');

    // Security checks on local composer HTTP server:
    // (a) Missing session token -> 401
    const noTokRes = await fetch(`${composerUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ compiledPrompt: 'unauth' }),
    });
    assert.equal(noTokRes.status, 401, 'Missing session token rejected with 401');

    // (b) Cross-origin Origin header -> 403
    const evilOriginRes = await fetch(`${composerUrl}/api/dispatch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-EISPATCH-Token': ocToken,
        Origin: 'https://evil.example.com',
      },
      body: JSON.stringify({ compiledPrompt: 'evil' }),
    });
    assert.equal(evilOriginRes.status, 403, 'Cross-origin request rejected with 403');

    // (c) Valid session token WITHOUT server-side approvalToken -> 403
    const unapprovedRes = await fetch(`${composerUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-EISPATCH-Token': ocToken },
      body: JSON.stringify({ compiledPrompt: '<!-- DISPATCH_COMPILED_PROMPT -->\nBypass attempt' }),
    });
    assert.equal(unapprovedRes.status, 403, 'Unapproved dispatch rejected with 403');

    // (d) Approve exact prompt -> get one-time approvalToken
    const approvedPrompt = '<!-- DISPATCH_COMPILED_PROMPT -->\nApproved prompt';
    const appRes = await fetch(`${composerUrl}/api/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-EISPATCH-Token': ocToken },
      body: JSON.stringify({ compiledPrompt: approvedPrompt }),
    });
    assert.equal(appRes.status, 200);
    const { approvalToken } = await appRes.json();
    assert.ok(approvalToken, 'Server issued one-time approvalToken');

    // (e) Tampered prompt with valid approvalToken -> 409
    const tamperedRes = await fetch(`${composerUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-EISPATCH-Token': ocToken },
      body: JSON.stringify({ compiledPrompt: `${approvedPrompt} TAMPERED`, approvalToken }),
    });
    assert.equal(tamperedRes.status, 409, 'Tampered prompt rejected with 409');

    // (f) Exact approved prompt + valid approvalToken -> 200
    const dispatchRes = await fetch(`${composerUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-EISPATCH-Token': ocToken },
      body: JSON.stringify({ compiledPrompt: approvedPrompt, approvalToken }),
    });
    assert.equal(dispatchRes.status, 200);
    const dispatchJson = await dispatchRes.json();
    assert.equal(dispatchJson.mode, 'opencode-session-prompt');
    assert.ok(dispatchedText.startsWith('ses_123:<!-- DISPATCH_COMPILED_PROMPT -->'));

    // (g) Replay same approvalToken -> 409
    const replayRes = await fetch(`${composerUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-EISPATCH-Token': ocToken },
      body: JSON.stringify({ compiledPrompt: approvedPrompt, approvalToken }),
    });
    assert.equal(replayRes.status, 409, 'Replayed approvalToken rejected with 409');

    // (h) Stale server-side approval revocation -> rejected
    const staleApp = await fetch(`${composerUrl}/api/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-EISPATCH-Token': ocToken },
      body: JSON.stringify({ compiledPrompt: '<!-- DISPATCH_COMPILED_PROMPT -->\nStale race prompt' }),
    }).then((r) => r.json());
    const revRes = await fetch(`${composerUrl}/api/revoke-approval`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-EISPATCH-Token': ocToken },
      body: JSON.stringify({ approvalToken: staleApp.approvalToken }),
    });
    assert.equal(revRes.status, 200);
    const revokedDisp = await fetch(`${composerUrl}/api/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-EISPATCH-Token': ocToken },
      body: JSON.stringify({ compiledPrompt: '<!-- DISPATCH_COMPILED_PROMPT -->\nStale race prompt', approvalToken: staleApp.approvalToken }),
    });
    assert.ok(revokedDisp.status === 403 || revokedDisp.status === 409, 'Revoked approvalToken cannot be dispatched');

    // Loop prevention in OpenCode plugin
    const loopOutput = { parts: [{ type: 'text', text: '<!-- DISPATCH_COMPILED_PROMPT -->\nDone' }] };
    await ocHooks['chat.message']({ sessionID: 'ses_123' }, loopOutput);
    assert.equal(loopOutput.parts.length, 1, 'OpenCode plugin skips compiled prompt');
    assert.ok(loopOutput.parts[0].text.includes('Done'), 'Compiled prompt preserved verbatim');

    // 5B. Bootstrap script injection & $-replacement safety check
    const hostilePrompt = `Fix </script><img src=x onerror=alert(1)> & "quotes" 'single' नमस्ते $& $' $\` $$ $1`;
    const xssSrv = await startLocalComposerServer({
      adapter: createCodexDiscoveryAdapter({ homeDir, codexHome, workspacePath: wsDir }),
      initialPrompt: hostilePrompt,
      workspacePath: wsDir,
    });
    try {
      const xssHtml = await (await fetch(xssSrv.url)).text();
      assert.ok(!xssHtml.includes('</script><img'), 'Raw </script> breakout must be escaped in HTML');
      assert.equal(xssHtml.match(/<\/head>/g)?.length, 1, 'Replacement callback must not duplicate </head> on $&');
      const m = xssHtml.match(/window\.__EISPATCH_LOCAL_SESSION__\s*=\s*(\{[^\n]+\});/);
      assert.ok(m, 'Escaped bootstrap session JSON present');
      assert.ok(!m[1].includes('<') && !m[1].includes('>'), 'No raw angle brackets inside bootstrap JSON');
      const parsed = JSON.parse(m[1]);
      assert.equal(parsed.initialPrompt, hostilePrompt, 'Hostile prompt (tags, Unicode, quotes, $-sequences) preserved verbatim');
    } finally {
      await xssSrv.close();
    }

    // 6. Test Codex & Claude Code MCP stdio servers (initialize + dispatch_compose -> hardened local composer URL)
    for (const mcpRel of ['adapters/codex/mcp-server.mjs', 'adapters/claude-code/mcp-server.mjs']) {
      const proc = spawn(process.execPath, [path.join(ROOT, mcpRel)], {
        cwd: ROOT,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdoutBuf = '';
      const messages = [];
      proc.stdout.on('data', (chunk) => {
        stdoutBuf += chunk.toString('utf8');
        const lines = stdoutBuf.split('\n');
        stdoutBuf = lines.pop();
        for (const line of lines) {
          if (line.trim()) messages.push(JSON.parse(line));
        }
      });
      const waitForMsg = (id) =>
        new Promise((resolve, reject) => {
          const started = Date.now();
          const t = setInterval(() => {
            const found = messages.find((m) => m.id === id);
            if (found) {
              clearInterval(t);
              resolve(found);
            } else if (Date.now() - started > 5000) {
              clearInterval(t);
              reject(new Error(`Timeout waiting for ${mcpRel} response id=${id}`));
            }
          }, 25);
        });

      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
      await waitForMsg(1);
      proc.stdin.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'dispatch_compose', arguments: { prompt: 'Test local composer', workspacePath: wsDir } },
        }) + '\n'
      );
      const callResp = await waitForMsg(2);
      const sc = callResp.result?.structuredContent;
      assert.ok(sc?.composerUrl?.startsWith('http://127.0.0.1:'), `${mcpRel} returns composerUrl`);

      // Verify authenticated Approve -> clipboard-fallback dispatch over local HTTP server
      const mcpSess = await fetchLocalSession(sc.composerUrl);
      assert.equal(mcpSess.initialPrompt, 'Test local composer', `${mcpRel} preserves captured prompt`);
      const tok = mcpSess.token;
      const fbPrompt = '<!-- DISPATCH_COMPILED_PROMPT -->\nManual copy';
      const fbApp = await fetch(`${sc.composerUrl}/api/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-EISPATCH-Token': tok },
        body: JSON.stringify({ compiledPrompt: fbPrompt }),
      }).then((r) => r.json());
      const fbResp = await fetch(`${sc.composerUrl}/api/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-EISPATCH-Token': tok },
        body: JSON.stringify({ compiledPrompt: fbPrompt, approvalToken: fbApp.approvalToken }),
      });
      assert.equal(fbResp.status, 200);
      const fbJson = await fbResp.json();
      assert.equal(fbJson.mode, 'clipboard-fallback');
      proc.kill();
    }

    // 6B. Verify release version synchronization across package.json & plugin manifests
    for (const relManifest of [
      'package.json',
      '.agents/plugins/eispatch/plugin.json',
      'adapters/codex/plugin/plugin.json',
      'adapters/claude-code/plugin/.claude-plugin/plugin.json',
    ]) {
      const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, relManifest), 'utf8'));
      assert.equal(manifest.version, '1.1.0', `${relManifest} version synchronized to 1.1.0`);
    }

    // 7. Concurrent-write library lock across hosts
    const sharedLib = path.join(tmpDir, 'shared-library.json');
    await Promise.all([
      savePromptEntry({ workspacePath: wsDir, originalPrompt: 'Codex prompt', host: 'codex' }, sharedLib),
      savePromptEntry({ workspacePath: wsDir, originalPrompt: 'OpenCode prompt', host: 'opencode' }, sharedLib),
      savePromptEntry({ workspacePath: wsDir, originalPrompt: 'Claude prompt', host: 'claude-code' }, sharedLib),
    ]);
    assert.equal(listLibrary(sharedLib).totalCount, 3, 'Concurrent library writes preserved all 3 entries');

    // 8. Installer install -> check -> uninstall cycle preserving user config
    const installTargets = [
      { script: 'scripts/install-codex.mjs', target: path.join(tmpDir, 'inst-codex'), seedFile: 'config.toml', seedContent: 'model = "gpt-5"\n' },
      { script: 'scripts/install-opencode.mjs', target: path.join(tmpDir, 'inst-opencode'), seedFile: 'opencode.json', seedContent: '{"theme":"dark"}\n' },
      { script: 'scripts/install-claude-code.mjs', target: path.join(tmpDir, 'inst-claude'), seedFile: 'settings.json', seedContent: '{"model":"sonnet"}\n' },
    ];
    for (const item of installTargets) {
      fs.mkdirSync(item.target, { recursive: true });
      fs.writeFileSync(path.join(item.target, item.seedFile), item.seedContent);
      for (const flag of [[], ['--check'], ['--uninstall']]) {
        const res = spawnSync(process.execPath, [path.join(ROOT, item.script), '--target', item.target, ...flag], {
          encoding: 'utf8',
        });
        assert.equal(res.status, 0, `${item.script} ${flag.join(' ')} failed: ${res.stderr}`);
      }
      assert.ok(fs.existsSync(path.join(item.target, item.seedFile)), `${item.seedFile} preserved after uninstall`);
    }

    console.log('PASS: Codex, OpenCode, and Claude Code adapters, hooks, MCP servers, local composer, library locking, and installers');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function verifyMcpToolAnnotationsAndBehavior() {
  console.log('\n=== [STEP 10] MCP Tool Annotations & Behavioral Regression Verification ===');

  const ANNOTATION_KEYS = ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'];

  const EXPECTED_ANNOTATIONS = {
    'adapters/antigravity/mcp-server.mjs': {
      dispatch_compose: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      dispatch_discover: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      dispatch_breakdown: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      dispatch_compile: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      dispatch_library_list: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      dispatch_library_save: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      dispatch_library_update: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      dispatch_library_delete: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      dispatch_library_validate: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      dispatch_library_export: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      dispatch_library_import: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    'adapters/codex/mcp-server.mjs': {
      dispatch_compose: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    'adapters/claude-code/mcp-server.mjs': {
      dispatch_compose: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
  };

  function spawnMcpClient(serverRel, env) {
    const child = spawn(process.execPath, [path.join(ROOT, serverRel)], {
      cwd: ROOT,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const rl = readline.createInterface({ input: child.stdout });
    const pending = new Map();
    let nextId = 1;

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const msg = JSON.parse(trimmed);
      if (msg.id !== undefined && msg.id !== null && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    });

    const callRpcRaw = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(() => reject(new Error(`RPC timeout for ${serverRel} ${method}`)), 5000);
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });

    const callRpc = async (method, params = {}) => {
      const msg = await callRpcRaw(method, params);
      if (msg.error) {
        throw new Error(`${serverRel} ${method}: ${msg.error.message}`);
      }
      return msg.result;
    };

    const close = () => {
      child.kill();
      rl.close();
    };

    return { callRpc, callRpcRaw, close };
  }

  function assertServerToolAnnotations(serverRel, tools) {
    const expectedMap = EXPECTED_ANNOTATIONS[serverRel];
    const declaredNames = tools.map((t) => t.name).sort();
    const expectedNames = Object.keys(expectedMap).sort();
    assert.deepEqual(
      declaredNames,
      expectedNames,
      `${serverRel}: declared tool set must exactly match audited expectation`
    );

    for (const tool of tools) {
      assert.ok(
        tool.annotations && typeof tool.annotations === 'object',
        `${serverRel} -> ${tool.name} must declare an annotations object`
      );
      const expected = expectedMap[tool.name];
      for (const key of ANNOTATION_KEYS) {
        assert.equal(
          typeof tool.annotations[key],
          'boolean',
          `${serverRel} -> ${tool.name}.annotations.${key} must be a boolean`
        );
        assert.equal(
          tool.annotations[key],
          expected[key],
          `${serverRel} -> ${tool.name}.annotations.${key} mismatch`
        );
      }
    }
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'eispatch-annotations-'));
  const tmpHome = path.join(tmpRoot, 'home');
  const tmpWs = path.join(tmpRoot, 'workspace');
  const sentinelFile = path.join(tmpWs, 'sentinel.txt');
  fs.mkdirSync(tmpHome, { recursive: true });
  fs.mkdirSync(tmpWs, { recursive: true });
  fs.writeFileSync(sentinelFile, 'unchanged-workspace-content\n', 'utf8');

  const isolatedEnv = {
    ...process.env,
    HOME: tmpHome,
    USERPROFILE: tmpHome,
  };
  const isolatedLibPath = path.join(tmpHome, '.eispatch', 'library.json');

  try {
    // 1. Antigravity MCP server: schema annotation check + per-tool behavioral verification
    const ag = spawnMcpClient('adapters/antigravity/mcp-server.mjs', isolatedEnv);
    try {
      await ag.callRpc('initialize', { protocolVersion: '2025-03-26' });
      const { tools } = await ag.callRpc('tools/list');
      assertServerToolAnnotations('adapters/antigravity/mcp-server.mjs', tools);

      // 1a. Verify read-only tools create zero files/state on disk and are repeatable
      const c1 = await ag.callRpc('tools/call', {
        name: 'dispatch_compose',
        arguments: { prompt: ENGLISH_PROMPT, workspacePath: tmpWs },
      });
      const c2 = await ag.callRpc('tools/call', {
        name: 'dispatch_compose',
        arguments: { prompt: ENGLISH_PROMPT, workspacePath: tmpWs },
      });
      assert.equal(c1.structuredContent.prompt, c2.structuredContent.prompt);

      const d1 = await ag.callRpc('tools/call', {
        name: 'dispatch_discover',
        arguments: { prompt: ENGLISH_PROMPT, workspacePath: tmpWs },
      });
      assert.equal(d1.structuredContent.host, 'antigravity');

      const b1 = await ag.callRpc('tools/call', {
        name: 'dispatch_breakdown',
        arguments: { prompt: 'Build UI and add tests.', workspacePath: tmpWs },
      });
      assert.ok(b1.structuredContent.tasks.length >= 2);

      const comp1 = await ag.callRpc('tools/call', {
        name: 'dispatch_compile',
        arguments: { prompt: ENGLISH_PROMPT, selectedNodes: [] },
      });
      const comp2 = await ag.callRpc('tools/call', {
        name: 'dispatch_compile',
        arguments: { prompt: ENGLISH_PROMPT, selectedNodes: [] },
      });
      assert.equal(comp1.structuredContent.compiledPrompt, comp2.structuredContent.compiledPrompt);

      const listEmpty = await ag.callRpc('tools/call', {
        name: 'dispatch_library_list',
        arguments: { workspacePath: tmpWs },
      });
      assert.equal(listEmpty.structuredContent.totalCount, 0);
      assert.equal(listEmpty.structuredContent.libraryPath, isolatedLibPath, 'Isolated HOME/USERPROFILE must redirect library path');

      const expEmpty = await ag.callRpc('tools/call', {
        name: 'dispatch_library_export',
        arguments: {},
      });
      assert.equal(JSON.parse(expEmpty.structuredContent.json).entries.length, 0);
      assert.equal(
        fs.existsSync(path.join(tmpHome, '.eispatch')),
        false,
        'Read-only Antigravity tools must not create ~/.eispatch directory or library file'
      );

      // 1b. dispatch_library_save: mutating, non-idempotent without id, destructive (overwrites) with existing id
      const savePayload = {
        workspacePath: tmpWs,
        originalPrompt: 'Build a clean calculator UI.',
        title: 'Initial Title',
      };
      const save1 = await ag.callRpc('tools/call', {
        name: 'dispatch_library_save',
        arguments: { entry: savePayload },
      });
      assert.equal(fs.existsSync(isolatedLibPath), true, 'dispatch_library_save must persist to disk (readOnlyHint=false)');
      const save2 = await ag.callRpc('tools/call', {
        name: 'dispatch_library_save',
        arguments: { entry: savePayload },
      });
      assert.notEqual(
        save1.structuredContent.entry.id,
        save2.structuredContent.entry.id,
        'dispatch_library_save without id must allocate a fresh id on repeat call (idempotentHint=false)'
      );
      assert.equal(save2.structuredContent.library.totalCount, 2);

      const savedId = save1.structuredContent.entry.id;
      const saveOverwrite = await ag.callRpc('tools/call', {
        name: 'dispatch_library_save',
        arguments: {
          entry: {
            id: savedId,
            workspacePath: tmpWs,
            originalPrompt: 'Overwritten prompt text.',
            title: 'Overwritten Title',
          },
        },
      });
      assert.equal(saveOverwrite.structuredContent.entry.id, savedId);
      assert.equal(saveOverwrite.structuredContent.entry.title, 'Overwritten Title');
      assert.equal(
        saveOverwrite.structuredContent.library.totalCount,
        2,
        'dispatch_library_save with existing id overwrites existing entry in place (destructiveHint=true)'
      );

      // 1c. dispatch_library_validate: read-only check against saved entry
      const rawBeforeValidate = fs.readFileSync(isolatedLibPath, 'utf8');
      const valRes = await ag.callRpc('tools/call', {
        name: 'dispatch_library_validate',
        arguments: { id: savedId, workspacePath: tmpWs },
      });
      assert.equal(valRes.structuredContent.valid, true);
      assert.equal(
        fs.readFileSync(isolatedLibPath, 'utf8'),
        rawBeforeValidate,
        'dispatch_library_validate must not modify library.json (readOnlyHint=true)'
      );

      // 1d. dispatch_library_update: mutating, overwrites fields in place, non-idempotent on duplicate
      const updRes = await ag.callRpc('tools/call', {
        name: 'dispatch_library_update',
        arguments: { id: savedId, patch: { title: 'Updated In Place', originalPrompt: 'Mutated prompt.' } },
      });
      assert.equal(updRes.structuredContent.entry.title, 'Updated In Place');
      assert.equal(updRes.structuredContent.entry.originalPrompt, 'Mutated prompt.');

      const dup1 = await ag.callRpc('tools/call', {
        name: 'dispatch_library_update',
        arguments: { action: 'duplicate', id: savedId },
      });
      const dup2 = await ag.callRpc('tools/call', {
        name: 'dispatch_library_update',
        arguments: { action: 'duplicate', id: savedId },
      });
      assert.notEqual(
        dup1.structuredContent.entry.id,
        dup2.structuredContent.entry.id,
        'dispatch_library_update duplicate must allocate new entry each call (idempotentHint=false)'
      );
      assert.equal(dup2.structuredContent.library.totalCount, 4);

      // 1e. dispatch_library_delete: destructive delete + idempotent on repeated delete of same id
      const del1 = await ag.callRpc('tools/call', {
        name: 'dispatch_library_delete',
        arguments: { id: dup1.structuredContent.entry.id },
      });
      assert.equal(del1.structuredContent.deletedId, dup1.structuredContent.entry.id);
      assert.equal(del1.structuredContent.library.totalCount, 3);
      const rawAfterDelete = fs.readFileSync(isolatedLibPath, 'utf8');

      const del2Raw = await ag.callRpcRaw('tools/call', {
        name: 'dispatch_library_delete',
        arguments: { id: dup1.structuredContent.entry.id },
      });
      assert.ok(del2Raw.error, 'Repeating dispatch_library_delete on deleted id returns an error');
      assert.equal(
        fs.readFileSync(isolatedLibPath, 'utf8'),
        rawAfterDelete,
        'Repeating dispatch_library_delete must cause zero additional store mutation (idempotentHint=true)'
      );

      // 1f. dispatch_library_import: strictly additive (destructiveHint=false) & non-idempotent (idempotentHint=false)
      const exported = await ag.callRpc('tools/call', {
        name: 'dispatch_library_export',
        arguments: {},
      });
      const singleExportJson = JSON.stringify({
        entries: [JSON.parse(exported.structuredContent.json).entries.find((e) => e.id === savedId)],
      });
      const imp1 = await ag.callRpc('tools/call', {
        name: 'dispatch_library_import',
        arguments: { json: singleExportJson },
      });
      assert.equal(imp1.structuredContent.importedCount, 1);
      assert.equal(imp1.structuredContent.library.totalCount, 4);
      const preservedOriginal = imp1.structuredContent.library.entries.find((e) => e.id === savedId);
      assert.equal(
        preservedOriginal.title,
        'Updated In Place',
        'dispatch_library_import must preserve existing colliding entry untouched (destructiveHint=false)'
      );

      const imp2 = await ag.callRpc('tools/call', {
        name: 'dispatch_library_import',
        arguments: { json: singleExportJson },
      });
      assert.equal(imp2.structuredContent.importedCount, 1);
      assert.equal(
        imp2.structuredContent.library.totalCount,
        5,
        'Repeating dispatch_library_import appends another copy with fresh id (idempotentHint=false)'
      );
      console.log('PASS: Antigravity MCP server — all 11 tools verified for exact annotations & runtime behavior');
    } finally {
      ag.close();
    }

    // 2. Codex & Claude Code MCP servers: schema annotation check + local-server lifecycle behavioral verification
    for (const serverRel of ['adapters/codex/mcp-server.mjs', 'adapters/claude-code/mcp-server.mjs']) {
      const client = spawnMcpClient(serverRel, isolatedEnv);
      try {
        await client.callRpc('initialize', { protocolVersion: '2025-03-26' });
        const { tools } = await client.callRpc('tools/list');
        assertServerToolAnnotations(serverRel, tools);

        const call1 = await client.callRpc('tools/call', {
          name: 'dispatch_compose',
          arguments: { prompt: 'Verify local composer annotations', workspacePath: tmpWs },
        });
        const url1 = call1.structuredContent?.composerUrl;
        assert.ok(url1?.startsWith('http://127.0.0.1:'), `${serverRel} must bind loopback-only URL (openWorldHint=false)`);
        const r1 = await fetch(url1);
        assert.equal(r1.status, 200, `${serverRel} call 1 must start a live local HTTP server (readOnlyHint=false)`);

        const call2 = await client.callRpc('tools/call', {
          name: 'dispatch_compose',
          arguments: { prompt: 'Verify local composer annotations', workspacePath: tmpWs },
        });
        const url2 = call2.structuredContent?.composerUrl;
        assert.ok(url2?.startsWith('http://127.0.0.1:'), `${serverRel} call 2 must bind loopback-only URL`);
        assert.notEqual(url1, url2, `${serverRel} repeated calls must bind a new ephemeral port (idempotentHint=false)`);
        const r2 = await fetch(url2);
        assert.equal(r2.status, 200, `${serverRel} call 2 server must be live`);

        let url1Closed = false;
        try {
          await fetch(url1);
        } catch {
          url1Closed = true;
        }
        assert.equal(url1Closed, true, `${serverRel} call 2 must close prior server instance (idempotentHint=false)`);
        assert.equal(
          fs.readFileSync(sentinelFile, 'utf8'),
          'unchanged-workspace-content\n',
          `${serverRel} dispatch_compose must not modify workspace files (destructiveHint=false)`
        );
        console.log(`PASS: ${serverRel} — dispatch_compose verified for exact annotations & runtime behavior`);
      } finally {
        client.close();
      }
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function main() {
  verifyPreInvocationHook();
  verifyCompilerManualOverride();
  await verifyPrivacyAndPortableInstaller();
  await verifyProjectAwarePromptLibrary();
  await verifyMcpServerFlow();
  await verifyMultiHostAdapters();
  await verifyMcpToolAnnotationsAndBehavior();
  console.log('\nALL EISPATCH V1.1 MULTI-HOST CHECKS PASSED.');
  process.exit(0);
}

main().catch((err) => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});
