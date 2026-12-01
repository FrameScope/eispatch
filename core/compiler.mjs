/**
 * Host-independent prompt and capability-manifest compiler (EISPATCH v1.0).
 * Supports both simple prompts (Objective -> Capabilities) and hierarchical
 * task breakdowns (Objective -> Tasks -> Task-scoped Capabilities).
 * Preserves multilingual prompts verbatim, respects user-edited final text,
 * and labels capabilities honestly as advisory unless host-enforced.
 */

export const COMPILED_PROMPT_MARKER = '<!-- DISPATCH_COMPILED_PROMPT v1.0 -->';

/**
 * Compile user-approved graph state (simple or task-breakdown) into a finalized prompt and manifest.
 *
 * @param {object} input
 * @param {string} input.prompt - Original user objective (any language)
 * @param {object[]} [input.selectedNodes] - Approved capability nodes (simple mode)
 * @param {object[]} [input.tasks] - Optional task sections with independent capability assignments
 * @param {string} [input.globalNotes] - Optional user-added constraints
 * @param {string} [input.manualFinalPrompt] - Optional user-edited final prompt text (sent verbatim if provided)
 * @param {string} [input.host] - Host identifier for metadata only
 */
export function compileDispatchPlan({
  prompt,
  selectedNodes = [],
  tasks = [],
  globalNotes = '',
  manualFinalPrompt = '',
  host = 'generic',
}) {
  const cleanPrompt = String(prompt || '').trim();
  const hasTasks = Array.isArray(tasks) && tasks.length > 0;

  const lines = [
    COMPILED_PROMPT_MARKER,
    '## Objective',
    cleanPrompt,
    '',
  ];

  const allSelectedCaps = [];

  if (hasTasks) {
    const orderedTasks = [...tasks].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    lines.push('## Task Breakdown & Assigned Capabilities');
    lines.push('Execute the following user-approved task sections in order, applying each section’s assigned capabilities:');
    lines.push('');

    orderedTasks.forEach((task, tIdx) => {
      const title = String(task.title || `Task ${tIdx + 1}`).trim();
      const taskPrompt = String(task.prompt || '').trim();
      lines.push(`### ${tIdx + 1}. ${title}`);
      if (taskPrompt && taskPrompt !== title) {
        lines.push(`- Task focus: ${taskPrompt}`);
      }

      const taskCaps = Array.isArray(task.capabilities) ? task.capabilities : [];
      if (taskCaps.length > 0) {
        taskCaps.forEach((node, cIdx) => {
          allSelectedCaps.push({ ...node, taskId: task.id, taskTitle: title });
          const tag = String(node.kind || 'capability').toUpperCase();
          const enforcementLabel = node.enforceable === true
            ? 'host-enforced tool scope'
            : 'advisory guidance';
          lines.push(`  ${cIdx + 1}. **[${tag}] \`${node.label}\`** *(${enforcementLabel})*`);
          if (node.instruction && String(node.instruction).trim()) {
            lines.push(`     - Instruction: ${String(node.instruction).trim()}`);
          }
          if (Array.isArray(node.tools) && node.tools.length > 0) {
            lines.push(
              `     - Scoped Tools: ${node.tools.slice(0, 8).map((t) => `\`${t}\``).join(', ')}${
                node.tools.length > 8 ? ` (+${node.tools.length - 8} more)` : ''
              }`
            );
          }
        });
      } else {
        lines.push('- Capabilities: Default host tools only.');
      }
      lines.push('');
    });
  } else {
    const ordered = [...selectedNodes].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    if (ordered.length > 0) {
      lines.push('## Approved Capabilities & Node Instructions');
      lines.push('Use the following user-approved capabilities in support of the objective above:');
      lines.push('');

      ordered.forEach((node, index) => {
        allSelectedCaps.push(node);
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

  const enforceableMcpServers = [...new Set(
    allSelectedCaps.filter((n) => n.enforceable === true).map((n) => n.label)
  )];

  const advisoryCapabilities = allSelectedCaps
    .filter((n) => n.enforceable !== true)
    .map((n) => ({
      id: n.capabilityId || n.id,
      kind: n.kind,
      name: n.label,
      ...(n.taskId ? { taskId: n.taskId } : {}),
    }));

  const manifest = {
    version: '1.0',
    host,
    mode: hasTasks ? 'breakdown' : 'simple',
    taskCount: hasTasks ? tasks.length : 0,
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
      mode: hasTasks ? 'breakdown' : 'simple',
      taskCount: hasTasks ? tasks.length : 0,
      selectedCount: allSelectedCaps.length,
      enforceableCount: enforceableMcpServers.length,
      advisoryCount: advisoryCapabilities.length,
      manuallyEdited: hasManualOverride,
      charCount: compiledPrompt.length,
    },
  };
}
