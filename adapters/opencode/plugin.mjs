/**
 * EISPATCH — OpenCode Plugin (`@opencode-ai/plugin` compatible)
 *
 * Hooks into `chat.message` to admit `/eispatch` or `/dispatch` prompts
 * before model execution (ignoring `<!-- DISPATCH_COMPILED_PROMPT` to prevent loops),
 * opens the local EISPATCH visual composer, and dispatches approved prompts into
 * the active OpenCode session via `client.session.prompt()` (or HTTP/clipboard fallback).
 */

import { startLocalComposerServer } from '../../core/local-composer.mjs';
import { createOpenCodeDiscoveryAdapter } from './discovery-adapter.mjs';

let activeServer = null;

function extractPromptText(input, output) {
  const parts = output?.parts || input?.parts || [];
  const textParts = parts
    .filter((p) => p && p.type === 'text' && typeof p.text === 'string')
    .map((p) => p.text);
  if (textParts.length > 0) return textParts.join('\n').trim();
  if (typeof input?.prompt === 'string') return input.prompt.trim();
  return '';
}

export const EispatchPlugin = async ({ client, directory, serverUrl }) => {
  const workspacePath = directory || process.cwd();
  const baseUrl = serverUrl || process.env.OPENCODE_SERVER_URL || '';

  return {
    'chat.message': async (input, output) => {
      const rawText = extractPromptText(input, output);
      if (!rawText || rawText.includes('<!-- DISPATCH_COMPILED_PROMPT')) {
        return;
      }

      const match = rawText.match(/^(?:\/(?:e|d)ispatch|(?:e|d)ispatch:)\s*(.+)$/is);
      const autoIntercept = process.env.EISPATCH_AUTO_INTERCEPT === '1';
      if (!match && !autoIntercept) {
        return;
      }

      const capturedPrompt = match ? match[1].trim() : rawText;
      const sessionID = input?.sessionID || '';
      const adapter = createOpenCodeDiscoveryAdapter({
        workspacePath,
        serverUrl: baseUrl,
      });

      if (activeServer) {
        await activeServer.close();
        activeServer = null;
      }

      activeServer = await startLocalComposerServer({
        adapter,
        initialPrompt: capturedPrompt,
        workspacePath,
        onDispatch: async (compiledPrompt) => {
          if (client?.session?.prompt && sessionID) {
            await client.session.prompt({
              path: { id: sessionID },
              body: { parts: [{ type: 'text', text: compiledPrompt }] },
            });
            return {
              mode: 'opencode-session-prompt',
              sessionID,
              note: `Dispatched approved prompt into active OpenCode session (${sessionID}).`,
            };
          }
          if (baseUrl && sessionID) {
            const resp = await fetch(`${baseUrl.replace(/\/$/, '')}/session/${sessionID}/message`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ parts: [{ type: 'text', text: compiledPrompt }] }),
            });
            if (resp.ok) {
              return {
                mode: 'opencode-http-session',
                sessionID,
                note: `Dispatched approved prompt via OpenCode HTTP API (${sessionID}).`,
              };
            }
          }
          return {
            mode: 'clipboard-fallback',
            note: 'No active OpenCode session API available. Copy and submit this approved prompt in OpenCode.',
          };
        },
      });

      // Inform the agent/user of the active composer URL without prematurely executing
      if (output && Array.isArray(output.parts)) {
        output.parts.unshift({
          type: 'text',
          text:
            `[EISPATCH] Composer opened at ${activeServer.url} for "${capturedPrompt}". ` +
            `Do NOT execute the task until the user approves and dispatches from the EISPATCH composer.`,
        });
      }
    },

    'experimental.chat.system.transform': async (_input, output) => {
      if (activeServer && output && Array.isArray(output.system)) {
        output.system.push(
          `[EISPATCH Active] Composer UI is available at ${activeServer.url}. Wait for explicit user approval before executing /eispatch requests.`
        );
      }
    },
  };
};

export default EispatchPlugin;
