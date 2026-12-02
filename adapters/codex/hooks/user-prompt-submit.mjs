#!/usr/bin/env node
/**
 * OpenAI Codex CLI `UserPromptSubmit` Hook for EISPATCH.
 *
 * Contract:
 *   - Reads JSON from stdin (`{ prompt, session_id, cwd, ... }`)
 *   - Writes JSON to stdout:
 *       { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "..." } }
 *   - Loop prevention: ignores prompts containing `<!-- DISPATCH_COMPILED_PROMPT`
 */

import fs from 'node:fs';

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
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
  const sessionId = String(payload.session_id || payload.sessionId || '');
  const cwd = String(payload.cwd || process.cwd());

  const output = {
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext:
        `[EISPATCH UserPromptSubmit Hook] Do NOT execute the task "${capturedPrompt}" yet. ` +
        `Call the MCP tool \`dispatch_compose\` with {"prompt": ${JSON.stringify(capturedPrompt)}, "workspacePath": ${JSON.stringify(cwd)}${sessionId ? `, "sessionId": ${JSON.stringify(sessionId)}` : ''}} ` +
        `to open the EISPATCH Visual Prompt Composer, share the local composer URL with the user, and wait for explicit Approve -> Dispatch.`,
    },
  };

  process.stdout.write(`${JSON.stringify(output)}\n`);
}

main();
