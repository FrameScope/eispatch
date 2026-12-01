/**
 * Host-independent, deterministic, multilingual capability recommendation engine.
 * Uses capability descriptions + multilingual intent mapping with zero external AI subscriptions.
 */

import { isSelfCapability } from './discovery.mjs';

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'to', 'for', 'of', 'in', 'on', 'with', 'and', 'or', 'is',
  'are', 'be', 'do', 'make', 'build', 'create', 'write', 'please', 'me', 'my',
  'this', 'that', 'it', 'using', 'use', 'want', 'need', 'help',
  'र', 'को', 'मा', 'लागि', 'गर्नुहोस्', 'बनाउनुहोस्', 'दिनुहोस्', 'एउटा',
]);

// Multilingual intent dictionary (English, Nepali Devanagari, Romanized Nepali, common global terms)
const DOMAIN_INTENTS = [
  {
    id: 'ui-app',
    promptTerms: [
      // English
      'calculator', 'app', 'ui', 'ux', 'widget', 'dashboard', 'page', 'component',
      'frontend', 'web', 'interface', 'form', 'button', 'screen', 'visual', 'website', 'design', 'landing',
      // Nepali (Devanagari & Romanized)
      'क्याल्कुलेटर', 'गणक', 'वेबसाइट', 'एप', 'डिजाइन', 'इन्टरफेस', 'बनाउनुहोस्', 'बनाउ',
      'banaunu', 'banau', 'hisab',
      // Spanish / French / Hindi / Japanese / Chinese common UI terms
      'calculadora', 'calculatrice', 'कैलकुलेटर', '計算機', '计算器',
    ],
    capabilityTerms: [
      'ui', 'ux', 'design', 'widget', 'interactive', 'html', 'visual', 'screen',
      'mobbin', 'react', 'frontend', 'layout', 'tailwind', 'browser', 'preview', 'accessibility', 'contrast',
    ],
    instructionTemplates: {
      skill: (cap, prompt) => `Use ${cap.name} to craft a clean, accessible interface and layout for: "${prompt}".`,
      mcp: (cap, prompt) => `Query ${cap.name} for UI layout patterns and references relevant to: "${prompt}".`,
      plugin: (cap, prompt) => `Use ${cap.name} design capabilities where helpful for: "${prompt}".`,
      subagent: (cap, prompt) => `Use the ${cap.name} subagent to verify visual rendering, keyboard access, and interactive flows for: "${prompt}".`,
      rule: (cap, prompt) => `Apply ${cap.name} UI/accessibility rules while implementing: "${prompt}".`,
    },
  },
  {
    id: 'verification',
    promptTerms: [
      'calculator', 'app', 'code', 'function', 'build', 'implement', 'fix', 'api', 'cli', 'tool', 'test', 'verify',
      'क्याल्कुलेटर', 'परीक्षण', 'जाँच', 'कोड', 'test', 'verify',
    ],
    capabilityTerms: ['verify', 'verification', 'test', 'browser', 'audit', 'review', 'qa', 'lint', 'check', 'research'],
    instructionTemplates: {
      skill: (cap, prompt) => `Run ${cap.name} quality and edge-case checks for: "${prompt}".`,
      mcp: (cap, prompt) => `Use ${cap.name} tools strictly for targeted verification of: "${prompt}".`,
      plugin: (cap, prompt) => `Use ${cap.name} verification helpers where relevant to: "${prompt}".`,
      subagent: (cap, prompt) => `Delegate isolated verification or research checks to ${cap.name} for: "${prompt}".`,
      rule: (cap, prompt) => `Validate final output against ${cap.name}.`,
    },
  },
  {
    id: 'backend-data',
    promptTerms: [
      'database', 'firebase', 'auth', 'deploy', 'cloud', 'sheet', 'doc', 'email', 'seo', 'keyword', 'backlink',
      'डाटाबेस', 'इमेल', 'फाइल', 'ड्राइभ',
    ],
    capabilityTerms: ['firebase', 'firestore', 'gsheets', 'gdocs', 'gmail', 'gdrive', 'semrush', 'seo', 'keyword', 'backlink'],
    instructionTemplates: {
      skill: (cap, prompt) => `Follow ${cap.name} workflow steps for: "${prompt}".`,
      mcp: (cap, prompt) => `Invoke ${cap.name} MCP tools only for operations required by: "${prompt}".`,
      plugin: (cap, prompt) => `Use ${cap.name} integration capabilities for: "${prompt}".`,
      subagent: (cap, prompt) => `Delegate ${cap.name} operations cleanly.`,
      rule: (cap, prompt) => `Apply ${cap.name} rules.`,
    },
  },
];

// Explicit exclusion/demotion lists for noisy meta or specialized skills when not explicitly asked
const META_ADMIN_SKILLS = new Set([
  'agy-customizations', 'plugin', 'migrate-workflows', 'migrate-agent-settings',
  'conversations', 'automation', 'antigravity-guide', 'dispatch', 'swarm',
  'swarm_pane', 'swarm_monitor', 'run-workflow', 'ui-plugin-navigation',
  'reverse-engineer-anything', 'od-pr-review', 'cookout', 'magnitude', 'find-skills',
]);

const SAAS_SPECIFIC = new Set([
  'gmail', 'gdocs', 'gdrive', 'gsheets', 'semrush', 'semrush_mcp',
  'backlink-audit', 'competitor-gap', 'content-brief', 'internal-link-audit',
  'keyword-research', 'schema-markup', 'serp-analysis', 'technical-seo-audit',
  'firebase-mcp-server',
]);

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

function defaultInstruction(cap, prompt) {
  const shortDesc = cap.description
    ? cap.description.split(/[.!?]/)[0].trim().slice(0, 90)
    : '';
  switch (cap.kind) {
    case 'mcp':
      return `Use ${cap.name} MCP tools only when needed for: "${prompt}".`;
    case 'skill':
      return shortDesc
        ? `Apply ${cap.name} (${shortDesc}) for: "${prompt}".`
        : `Follow ${cap.name} guidance for: "${prompt}".`;
    case 'plugin':
      return `Use capabilities from the ${cap.name} plugin for: "${prompt}".`;
    case 'subagent':
      return `Delegate specialized subtasks to the ${cap.name} subagent for: "${prompt}".`;
    case 'rule':
      return `Enforce ${cap.name} constraints during: "${prompt}".`;
    default:
      return `Apply ${cap.name} to support: "${prompt}".`;
  }
}

/**
 * Score discovered capabilities against a user prompt (multilingual) using
 * capability descriptions, tool names, and domain intents.
 *
 * @param {string} prompt
 * @param {object[]} capabilities
 * @param {{ maxRecommended?: number }} [options]
 */
export function recommendCapabilities(prompt, capabilities, options = {}) {
  const maxRecommended = options.maxRecommended ?? 4;
  const promptLower = String(prompt || '').toLowerCase();
  const promptTokens = new Set(tokenize(prompt));

  const activeIntents = DOMAIN_INTENTS.filter((intent) =>
    intent.promptTerms.some((term) => promptLower.includes(term.toLowerCase()))
  );

  const scored = capabilities
    .filter((cap) => cap.enabled !== false && !isSelfCapability(cap))
    .map((cap) => {
      const descLower = String(cap.description || '').toLowerCase();
      const nameLower = String(cap.name || '').toLowerCase();
      const toolsText = (cap.tools || []).join(' ').toLowerCase();
      const capText = `${nameLower} ${descLower} ${toolsText} ${(cap.tags || []).join(' ')}`.toLowerCase();
      const descTokens = new Set(tokenize(descLower));
      const nameTokens = new Set(tokenize(nameLower));

      let score = 0;
      const reasons = [];
      let matchedIntent = null;

      // 1. Direct lexical match against name & description
      let nameHits = 0;
      let descHits = 0;
      for (const token of promptTokens) {
        if (nameTokens.has(token) || nameLower.includes(token)) nameHits++;
        else if (descTokens.has(token) || descLower.includes(token)) descHits++;
      }
      if (nameHits > 0) {
        score += nameHits * 40;
        reasons.push(`Name match (${nameHits})`);
      }
      if (descHits > 0) {
        score += descHits * 22;
        reasons.push(`Description match (${descHits})`);
      }

      // 2. Description-aware domain intent alignment
      for (const intent of activeIntents) {
        const descMatches = intent.capabilityTerms.filter((t) => descLower.includes(t));
        const nameMatches = intent.capabilityTerms.filter((t) => nameLower.includes(t));
        const uniqueMatches = [...new Set([...nameMatches, ...descMatches])];
        if (uniqueMatches.length > 0) {
          const boost = Math.min(48, nameMatches.length * 16 + descMatches.length * 12);
          score += boost;
          if (!matchedIntent) matchedIntent = intent;
          reasons.push(`Matches ${intent.id} (${uniqueMatches.slice(0, 3).join(', ')})`);
        }
      }

      // 3. High-signal boosts for interactive UI tasks
      if (activeIntents.some((i) => i.id === 'ui-app')) {
        if (nameLower === 'generative_ui' || nameLower === 'ui-ux-pro-max') {
          score += 35;
          reasons.push('Primary UI rendering & accessibility skill');
        }
        if (cap.kind === 'subagent' && nameLower === 'browser') {
          score += 30;
          reasons.push('Interactive browser UI verification');
        }
        if (cap.kind === 'mcp' && nameLower.includes('mobbin')) {
          score += 22;
          reasons.push('UI design pattern reference MCP');
        }
      }

      // 4. Demote meta/admin or unrelated SaaS capabilities unless explicitly named
      if (META_ADMIN_SKILLS.has(nameLower) && !promptLower.includes(nameLower)) {
        score = Math.max(0, score - 70);
      }
      if (
        SAAS_SPECIFIC.has(nameLower) &&
        !promptLower.includes(nameLower) &&
        !activeIntents.some((i) => i.id === 'backend-data')
      ) {
        score = Math.max(0, score - 60);
      }

      const instruction = matchedIntent?.instructionTemplates?.[cap.kind]
        ? matchedIntent.instructionTemplates[cap.kind](cap, prompt)
        : defaultInstruction(cap, prompt);

      return {
        capability: cap,
        score,
        recommended: false,
        reasons: reasons.length > 0 ? reasons : ['Available in active host environment'],
        suggestedInstruction: instruction,
      };
    })
    .sort((a, b) => b.score - a.score || a.capability.name.localeCompare(b.capability.name));

  // Select non-redundant top recommendations
  let selectedCount = 0;
  let hasBrowserSubagent = false;
  let hasOpenDesignerSkill = false;

  for (const item of scored) {
    if (selectedCount >= maxRecommended || item.score < 25) continue;
    const nameLower = item.capability.name.toLowerCase();

    if (item.capability.kind === 'subagent' && nameLower === 'browser') {
      hasBrowserSubagent = true;
    } else if (hasBrowserSubagent && item.capability.kind === 'skill' && nameLower.includes('browser')) {
      continue;
    }

    // Avoid recommending multiple opendesigner-* sub-skills simultaneously unless explicitly asked
    if (nameLower.startsWith('opendesigner') && !promptLower.includes('opendesigner')) {
      if (hasOpenDesignerSkill) continue;
      hasOpenDesignerSkill = true;
    }

    item.recommended = true;
    selectedCount++;
  }

  if (selectedCount === 0) {
    for (const item of scored.slice(0, Math.min(2, scored.length))) {
      item.recommended = true;
    }
  }

  return scored;
}

/**
 * Deterministic, multilingual prompt decomposer (zero external AI subscriptions).
 * Splits complex prompts on numbered/bulleted lines, semicolons, or clause
 * conjunctions (English + Nepali) into editable task sections.
 *
 * @param {string} prompt
 * @returns {Array<{ id: string, title: string, prompt: string }>}
 */
export function suggestTaskBreakdown(prompt) {
  const clean = String(prompt || '').trim();
  if (!clean) return [];

  // 1. Check for explicit multi-line bullets or numbered items
  const lines = clean
    .split(/\r?\n+/)
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter(Boolean);

  let rawParts = [];
  if (lines.length >= 2) {
    rawParts = lines;
  } else {
    // 2. Split single-paragraph prompts on semicolons, Nepali "र", or English conjunctions
    const clauseParts = clean
      .split(/(?:\s*;\s*|\s*,\s+(?:and|then)\s+|\s+(?:and then|then|and|र|अनि|तथा)\s+|\s*,\s+)/iu)
      .map((p) => p.replace(/^[,\s।.]+|[,\s।.]+$/g, '').trim())
      .filter((p) => p.length >= 3);

    if (clauseParts.length >= 2) {
      rawParts = clauseParts;
    } else {
      // 3. Fallback: provide 2 clean editable starter sections preserving the original intent
      rawParts = [
        `Design & implement core functionality for: ${clean}`,
        `Verify behavior, edge cases, and polish for: ${clean}`,
      ];
    }
  }

  return rawParts.slice(0, 6).map((part, idx) => {
    const words = part.split(/\s+/).slice(0, 5).join(' ');
    const title = words.length > 36 ? `${words.slice(0, 35).trim()}…` : words;
    return {
      id: `task-${idx + 1}`,
      title: title.charAt(0).toUpperCase() + title.slice(1),
      prompt: part,
    };
  });
}

/**
 * Run capability recommendations independently for each task section.
 *
 * @param {Array<{ id?: string, title: string, prompt: string }>} tasks
 * @param {object[]} capabilities
 * @param {{ maxRecommendedPerTask?: number }} [options]
 */
export function recommendForTasks(tasks, capabilities, options = {}) {
  const maxPerTask = options.maxRecommendedPerTask ?? 3;
  return (tasks || []).map((task, idx) => {
    const id = String(task.id || `task-${idx + 1}`);
    const title = String(task.title || `Task ${idx + 1}`).trim();
    const taskPrompt = String(task.prompt || title).trim();
    const recommendations = recommendCapabilities(taskPrompt, capabilities, {
      maxRecommended: maxPerTask,
    });
    return {
      id,
      title,
      prompt: taskPrompt,
      order: idx + 1,
      recommendations,
    };
  });
}
