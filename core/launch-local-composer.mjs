#!/usr/bin/env node
/**
 * Detached Local Composer Launcher for UserPromptSubmit hooks (Codex & Claude Code).
 *
 * Starts the hardened EISPATCH local composer server on 127.0.0.1:<ephemeral-port>,
 * writes `{ url, port, pid }` to `--ready-file <path>`, and stays alive until idle timeout
 * (default 30 minutes) so the hook process can exit immediately after blocking the prompt.
 */

import fs from 'node:fs';
import { startLocalComposerServer } from './local-composer.mjs';
import { createCodexDiscoveryAdapter } from '../adapters/codex/discovery-adapter.mjs';
import { createClaudeCodeDiscoveryAdapter } from '../adapters/claude-code/discovery-adapter.mjs';
import { createOpenCodeDiscoveryAdapter } from '../adapters/opencode/discovery-adapter.mjs';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key.startsWith('--') && i + 1 < argv.length) {
      args[key.slice(2)] = argv[++i];
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const host = args.host || 'codex';
  const prompt = args.prompt || 'Create a calculator.';
  const workspacePath = args.workspace || process.cwd();
  const readyFile = args['ready-file'] || '';
  const idleTimeoutMs = Number(args['idle-ms'] || 30 * 60 * 1000);

  let adapter;
  if (host === 'claude-code') {
    adapter = createClaudeCodeDiscoveryAdapter({ workspacePath });
  } else if (host === 'opencode') {
    adapter = createOpenCodeDiscoveryAdapter({ workspacePath });
  } else {
    adapter = createCodexDiscoveryAdapter({ workspacePath });
  }

  const server = await startLocalComposerServer({
    adapter,
    initialPrompt: prompt,
    workspacePath,
    idleTimeoutMs,
  });

  if (readyFile) {
    const tmp = `${readyFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ url: server.url, port: server.port, pid: process.pid }), 'utf8');
    fs.renameSync(tmp, readyFile);
  }
}

main().catch((err) => {
  process.stderr.write(`[EISPATCH launcher error] ${err.message}\n`);
  process.exit(1);
});
