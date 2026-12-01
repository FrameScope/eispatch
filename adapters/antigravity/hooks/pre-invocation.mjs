#!/usr/bin/env node
/**
 * Antigravity `PreInvocation` Lifecycle Hook for DISPATCH.
 *
 * Contract (from Antigravity docs/hooks.md):
 *   - Reads camelCase JSON payload from stdin:
 *       { conversationId, workspacePaths, lastUserInput, invocationNum, cwd, ... }
 *   - Writes JSON to stdout:
 *       { injectSteps?: [...], terminationBehavior?: "" | "terminate" }
 *
 * Behavior:
 *   - Intercepts prompts prefixed with `/dispatch ` or `dispatch:` on invocationNum === 1
 *     (or all prompts if DISPATCH_AUTO_INTERCEPT=1 is set).
 *   - Never re-intercepts already-compiled DISPATCH prompts (`<!-- DISPATCH_COMPILED_PROMPT`).
 *   - Injects a systemMessage directing the agent to open `dispatch_compose` and wait for
 *     explicit user approval instead of immediately executing the raw request.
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

  const userInput = String(payload.lastUserInput || '').trim();
  const invocationNum = Number(payload.invocationNum ?? 1);

  // Only evaluate at the start of a user turn; never intercept already-approved DISPATCH prompts
  if (!userInput || invocationNum > 1 || userInput.includes('<!-- DISPATCH_COMPILED_PROMPT')) {
    process.stdout.write('{}\n');
    return;
  }

  const explicitMatch = userInput.match(/^(?:\/(?:e|d)ispatch|(?:e|d)ispatch:)\s*(.+)$/is);
  const autoIntercept = process.env.EISPATCH_AUTO_INTERCEPT === '1' || process.env.DISPATCH_AUTO_INTERCEPT === '1';

  if (!explicitMatch && !autoIntercept) {
    process.stdout.write('{}\n');
    return;
  }

  const capturedPrompt = explicitMatch ? explicitMatch[1].trim() : userInput;
  const workspacePath = Array.isArray(payload.workspacePaths) && payload.workspacePaths[0]
    ? payload.workspacePaths[0]
    : (payload.cwd || '');

  const output = {
    injectSteps: [
      {
        systemMessage: {
          systemMessage:
            `[EISPATCH PreInvocation Hook] The user requested visual prompt composition before execution. ` +
            `Do NOT execute the task "${capturedPrompt}" yet. ` +
            `Immediately call the MCP tool \`dispatch_compose\` with {"prompt": ${JSON.stringify(capturedPrompt)}, "workspacePath": ${JSON.stringify(workspacePath)}} ` +
            `(for complex multi-part prompts, you may optionally include suggested \`tasks: [{"title": "...", "prompt": "..."}]\`; keep simple prompts without \`tasks\`), ` +
            `and then STOP and wait for the user to review the visual graph, click Approve, and click Dispatch.`,
          metadata: {
            user_markdown: `**EISPATCH** captured your prompt (\`"${capturedPrompt}"\`) before execution and is opening the Visual Prompt Composer.`,
          },
        },
      },
    ],
    terminationBehavior: '',
  };

  process.stdout.write(`${JSON.stringify(output)}\n`);
}

main();
