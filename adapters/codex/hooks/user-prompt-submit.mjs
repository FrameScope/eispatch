#!/usr/bin/env node
/**
 * OpenAI Codex CLI `UserPromptSubmit` Hook for EISPATCH.
 *
 * Deterministic pre-approval blocking:
 *   - Reads JSON from stdin (`{ prompt, session_id, cwd, ... }`)
 *   - Passes through (`{}`) if prompt already contains `<!-- DISPATCH_COMPILED_PROMPT`
 *     (recursion prevention) or does not trigger `/eispatch`.
 *   - On `/eispatch ...`: spawns the detached hardened Local Composer server, waits briefly
 *     for its localhost URL, and returns `{ decision: "block", reason: "..." }` so Codex
 *     deterministically prevents the unapproved task from reaching the model.
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LAUNCHER_PATH = path.resolve(__dirname, '../../../core/launch-local-composer.mjs');

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function launchLocalComposer(prompt, cwd) {
  if (process.env.EISPATCH_NO_SPAWN === '1') {
    return null;
  }
  const readyFile = path.join(os.tmpdir(), `eispatch-codex-${crypto.randomBytes(6).toString('hex')}.json`);
  try {
    const child = spawn(
      process.execPath,
      [LAUNCHER_PATH, '--host', 'codex', '--prompt', prompt, '--workspace', cwd, '--ready-file', readyFile],
      { detached: true, stdio: 'ignore', windowsHide: true }
    );
    child.unref();

    const deadline = Date.now() + 2500;
    while (Date.now() < deadline) {
      if (fs.existsSync(readyFile)) {
        const info = JSON.parse(fs.readFileSync(readyFile, 'utf8'));
        try { fs.unlinkSync(readyFile); } catch { /* ignore */ }
        return info;
      }
      sleepSync(30);
    }
  } catch {
    // Fall back to MCP instruction in block reason if detached launch is restricted
  }
  try { if (fs.existsSync(readyFile)) fs.unlinkSync(readyFile); } catch { /* ignore */ }
  return null;
}

function main() {
  const raw = readStdin().trim();
  if (!raw) {
    process.stdout.write('{}\n');
    return;
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    process.stdout.write('{}\n');
    return;
  }

  const userPrompt = String(payload.prompt || payload.user_prompt || '').trim();
  if (!userPrompt || userPrompt.includes('<!-- DISPATCH_COMPILED_PROMPT')) {
    process.stdout.write('{}\n');
    return;
  }

  const explicitMatch = userPrompt.match(/^(?:\/(?:e|d)ispatch|(?:e|d)ispatch:)\s*(.+)$/is);
  const autoIntercept = process.env.EISPATCH_AUTO_INTERCEPT === '1';
  if (!explicitMatch && !autoIntercept) {
    process.stdout.write('{}\n');
    return;
  }

  const capturedPrompt = explicitMatch ? explicitMatch[1].trim() : userPrompt;
  const cwd = String(payload.cwd || process.cwd());
  const launched = launchLocalComposer(capturedPrompt, cwd);

  const reason = launched?.url
    ? `[EISPATCH] Prompt blocked before execution until approved.\n` +
      `Open EISPATCH Local Composer (Codex — Clipboard Fallback): ${launched.url}\n` +
      `1. Review capabilities & edit instructions.\n` +
      `2. Click Approve, then Dispatch to copy the approved prompt.\n` +
      `3. Paste and submit the copied prompt here (prompts containing <!-- DISPATCH_COMPILED_PROMPT --> pass through automatically).`
    : `[EISPATCH] Prompt blocked before execution until approved.\n` +
      `Start EISPATCH Composer via MCP tool \`dispatch_compose\` or run \`npm run preview\`, approve the prompt, and paste the compiled prompt (containing <!-- DISPATCH_COMPILED_PROMPT -->) to execute.`;

  const output = {
    decision: 'block',
    reason,
    ...(launched?.url ? { composerUrl: launched.url } : {}),
  };

  process.stdout.write(`${JSON.stringify(output)}\n`);
}

main();
