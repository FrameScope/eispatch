/**
 * Host-independent prompt and capability-manifest compiler (DISPATCH v1.0).
 * Separates advisory prompt instructions from enforceable tool allowlists,
 * preserves multilingual prompts verbatim, and respects user-edited final text.
 */

export const COMPILED_PROMPT_MARKER = '<!-- DISPATCH_COMPILED_PROMPT v1.0 -->';

/**
 * Compile user-approved graph state into a finalized prompt and manifest.
 *
 * @param {object} input
 * @param {string} input.prompt - Original user objective (any language)
 * @param {object[]} input.selectedNodes - Approved capability nodes with edited instructions
 * @param {string} [input.globalNotes] - Optional user-added constraints
 * @param {string} [input.manualFinalPrompt] - Optional user-edited final prompt text (sent verbatim if provided)
 * @param {string} [input.host] - Host identifier for metadata only
 */
export function compileDispatchPlan({
  prompt,
  selectedNodes = [],
  globalNotes = '',
  manualFinalPrompt = '',
  host = 'generic',
}) {
  const cleanPrompt = String(prompt || '').trim();
  const ordered = [...selectedNodes].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));

  const lines = [
    COMPILED_PROMPT_MARKER,
    '## Objective',
    cleanPrompt,
    '',
  ];

  if (ordered.length > 0) {
    lines.push('## Approved Capabilities & Node Instructions');
    lines.push('Use the following user-approved capabilities in support of the objective above:');
    lines.push('');

    ordered.forEach((node, index) => {
      const tag = String(node.kind || 'capability').toUpperCase();
      const enforcementLabel = node.enforceable === true
        ? 'host-enforced tool scope'
        : 'advisory guidance';
      lines.push(`${index + 1}. **[${tag}] \`${node.label}\`** *(${enforcementLabel})*`);
      if (node.instruction && String(node.instruction).trim()) {
        lines.push(`   - Instruction: ${String(node.instruction).trim()}`);
      }
      if (Array.isArray(node.tools) && node.tools.length > 0) {
        lines.push(
          `   - Scoped Tools: ${node.tools.slice(0, 8).map((t) => `\`${t}\``).join(', ')}${
            node.tools.length > 8 ? ` (+${node.tools.length - 8} more)` : ''
          }`
        );
      }
    });
    lines.push('');
  } else {
    lines.push('## Approved Capabilities');
    lines.push('No extra capabilities selected; proceed with default host tools only.');
    lines.push('');
  }

  if (globalNotes && String(globalNotes).trim()) {
    lines.push('## Additional User Constraints');
    lines.push(String(globalNotes).trim());
    lines.push('');
  }

  lines.push('## Execution Guardrail');
  lines.push('This prompt was explicitly reviewed and approved by the user in EISPATCH. Proceed with execution.');

  const generatedPrompt = lines.join('\n');
  const hasManualOverride = Boolean(manualFinalPrompt && String(manualFinalPrompt).trim());
  const compiledPrompt = hasManualOverride ? String(manualFinalPrompt) : generatedPrompt;

  const enforceableMcpServers = ordered
    .filter((n) => n.enforceable === true)
    .map((n) => n.label);

  const advisoryCapabilities = ordered
    .filter((n) => n.enforceable !== true)
    .map((n) => ({ id: n.capabilityId || n.id, kind: n.kind, name: n.label }));

  const manifest = {
    version: '1.0',
    host,
    approvedAt: new Date().toISOString(),
    originalPrompt: cleanPrompt,
    manuallyEdited: hasManualOverride,
    controls: {
      enforceable: {
        allowedMcpServers: enforceableMcpServers,
        enforcementNote: 'Populated only when active host-level PreToolUse / BeforeToolSelection enforcement is enabled.',
      },
      advisory: {
        capabilities: advisoryCapabilities,
        enforcementNote: 'Delivered via compiled prompt instructions; model adherence is advisory.',
      },
    },
  };

  return {
    compiledPrompt,
    generatedPrompt,
    manifest,
    summary: {
      selectedCount: ordered.length,
      enforceableCount: enforceableMcpServers.length,
      advisoryCount: advisoryCapabilities.length,
      manuallyEdited: hasManualOverride,
      charCount: compiledPrompt.length,
    },
  };
}
