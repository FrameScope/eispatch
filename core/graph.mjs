/**
 * Host-independent dynamic node graph builder.
 * Connects the root user prompt node to discovered/recommended capability nodes.
 */

import { EDGE_RELATIONS } from './schema.mjs';

/**
 * Build an editable node graph connecting the original prompt to capabilities.
 *
 * @param {string} prompt
 * @param {object[]} recommendations - Output from recommendCapabilities()
 * @returns {{
 *   prompt: string,
 *   rootId: string,
 *   nodes: object[],
 *   edges: object[]
 * }}
 */
export function buildCompositionGraph(prompt, recommendations) {
  const rootId = 'node:prompt';

  const rootNode = {
    id: rootId,
    type: 'prompt',
    label: 'Original Prompt',
    text: String(prompt || '').trim(),
    x: 420,
    y: 48,
    selected: true,
    locked: true,
  };

  const selectedRecs = recommendations.filter((r) => r.recommended);
  const availableRecs = recommendations.filter((r) => !r.recommended);
  const ordered = [...selectedRecs, ...availableRecs];

  const nodes = [rootNode];
  const edges = [];

  // Layout selected nodes in an arc below the root prompt node
  const cols = Math.max(1, Math.min(4, selectedRecs.length || 1));
  const spacingX = 240;
  const startX = 420 - ((cols - 1) * spacingX) / 2;

  ordered.forEach((rec, idx) => {
    const cap = rec.capability;
    const isSelected = rec.recommended;
    const col = idx % cols;
    const row = Math.floor(idx / cols);

    const nodeId = `node:${cap.id}`;
    nodes.push({
      id: nodeId,
      type: 'capability',
      capabilityId: cap.id,
      kind: cap.kind,
      label: cap.name,
      description: cap.description,
      source: cap.source,
      tools: cap.tools || [],
      enforceable: Boolean(cap.enforceable),
      recommended: Boolean(rec.recommended),
      score: rec.score,
      reasons: rec.reasons,
      instruction: rec.suggestedInstruction,
      suggestedInstruction: rec.suggestedInstruction,
      selected: isSelected,
      order: idx + 1,
      x: Math.round(startX + col * spacingX),
      y: 220 + row * 170,
    });

    edges.push({
      id: `edge:${rootId}->${nodeId}`,
      from: rootId,
      to: nodeId,
      relation: EDGE_RELATIONS[cap.kind] || 'supports',
      active: isSelected,
    });
  });

  return {
    prompt: rootNode.text,
    rootId,
    nodes,
    edges,
  };
}

/**
 * Build a 3-tier hierarchical breakdown structure:
 *   Original Prompt -> Tasks -> Task-scoped Capabilities
 *
 * Allows the same capability to be attached to multiple tasks with
 * completely independent instructions.
 *
 * @param {string} prompt
 * @param {Array<{ id: string, title: string, prompt: string, order?: number, recommendations: object[] }>} tasksWithRecs
 */
export function buildHierarchicalTasks(prompt, tasksWithRecs) {
  return (tasksWithRecs || []).map((task, idx) => {
    const taskId = String(task.id || `task-${idx + 1}`);
    const capabilities = (task.recommendations || [])
      .filter((r) => r.recommended)
      .map((rec, cIdx) => {
        const cap = rec.capability;
        return {
          instanceId: `node:${taskId}:cap:${cap.id}`,
          capabilityId: cap.id,
          kind: cap.kind,
          label: cap.name,
          description: cap.description,
          source: cap.source,
          tools: cap.tools || [],
          enforceable: cap.enforceable === true,
          recommended: true,
          score: rec.score,
          instruction: rec.suggestedInstruction,
          order: cIdx + 1,
        };
      });

    return {
      id: taskId,
      title: String(task.title || `Task ${idx + 1}`).trim(),
      prompt: String(task.prompt || '').trim(),
      order: task.order ?? idx + 1,
      recommendedIds: capabilities.map((c) => c.capabilityId),
      capabilities,
    };
  });
}
