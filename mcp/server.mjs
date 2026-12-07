#!/usr/bin/env node
// personas MCP server — stdio transport.
//
// Serves DATA and PROMPTS only. This server NEVER calls an LLM API: all
// reasoning (council critique, walkthroughs, audits) runs in the calling
// Claude Code session. That division of labor is what keeps the whole loop
// inside a Claude Max subscription — the server is a read/append head over
// the git-canonical persona store plus a JSONL prediction ledger.
//
//   resources  persona://index, persona://<product>/<persona-slug>
//   prompts    convene-council, persona-walkthrough, audit-session
//   tools      record_session, record_outcome, list_open_predictions, persona_accuracy
//
// Env:
//   PERSONA_COUNCIL_HOME  persona store root (default /Users/pavol/my-git/persona-council)
//   PERSONA_PROJECT_DIR   optional invoking-project root; its docs/personas/council/*.md
//                         is loaded on top of (and overrides) the bundled examples.

import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';

import {
  resolveConfig,
  loadPersonas,
  personasForProduct,
  councilConfigForProduct,
  getPersona,
} from './lib/store.mjs';
import {
  recordSession,
  recordOutcome,
  listOpenPredictions,
  accuracy,
  getSession,
} from './lib/ledger.mjs';

const config = resolveConfig(process.env);

const server = new McpServer({ name: 'personas', version: '1.0.0' });

// ---------------------------------------------------------------------------
// Shared prompt fragments
// ---------------------------------------------------------------------------

const ANTI_SYCOPHANCY = `## Anti-sycophancy rules (from validation/INSIGHT_QUALITY.md — non-negotiable)

- **A council that always approves is broken.** Unanimous, flattering output scores 0 on
  Adversariality. If every persona agrees, you were rubber-stamping, not pressure-testing.
- Every verdict is **APPROVE**, **CONDITIONAL** (state the condition), or **VETO** (state
  exactly what would have to change). CONDITIONAL and VETO conditions must be specific and
  falsifiable — a veto needs a falsifiable lift condition.
- **Grounding:** every non-trivial claim must trace to the persona file or the artifact. A
  "concern from a persona" that isn't traceable to their file is the base model wearing
  their name.
- **Adversariality:** surface at least one finding that, if true, would kill or materially
  change the artifact — and that the team cannot easily dismiss. Surface disconfirming
  evidence and real persona disagreement; name conflicts, do NOT resolve them yourself.
- **Falsifiability:** state each major insight so a future observation could prove it
  wrong, with the metric or threshold that would disconfirm it. No unfalsifiable poetry.
- **Voice:** don't water down a persona. If Dušan would say "podla toho by som to
  nespravil", write that — not "this needs improvement".`;

const EVIDENCE_FIRST = `## Evidence first (before any persona speaks)

- Read what the product already knows: its record and SIGNATURE.md (what was chosen on
  purpose), FOUNDER-CASES.md (cases with known answers), the last 28 days of product events
  and search data where the project has them (flywheel: \`gh workflow run events-export.yml\`,
  \`data/aio/gsc/latest.json\`, \`data/signals/\`). Quote numbers with their window and n.
- **A deliberate choice is not a defect.** Before calling something wrong (a metric, a
  gate, a signature move), check whether the product chose it. Changing a deliberate
  choice is a taste call for the owner, never a "clear fix".
- **Two sources or it is a lead.** A finding counts when two independent sources agree
  (walk-through + events, events + search, walk-through + founder case). One source makes
  it a lead: report it separately and act on nothing. Give each finding a confidence
  (high/medium/low) and its n.

## Hand-off format

- Per finding: a "How might we …?" and a hypothesis: "We believe <change> for <persona>
  will <outcome>. We'll know when <metric the product already records> moves from <now>
  to <target> within <days>."
- Do not turn one person's behaviour into a rule for everyone. n=1 goes in as a hypothesis.
- Split the list: **clear fixes** (the product breaks a persona's own journey; hand to the
  product's session, test first) and **taste calls** (signature, pricing, credits, scope;
  2–3 options with a default for the owner).`;

function recordSessionInstruction(product, extra = '') {
  return `## When done (required)

End by calling the \`record_session\` tool with:
- \`product\`: "${product}"
- \`artifact\`: a one-line description of what was reviewed
- \`personas\`: the persona slugs convened
- \`predictions\`: EVERY falsifiable prediction made. Each needs \`persona\`, \`statement\`
  (what will happen in reality), \`falsifiable_by\` (the concrete observation, metric, or
  threshold — with a time window — that would settle it), and \`confidence\` (0–1).
- \`verdicts\`: one per persona — APPROVE | CONDITIONAL | VETO, with \`condition\` for
  CONDITIONAL and VETO.
${extra}
A session that ends without recorded falsifiable predictions did not happen. The
prediction ledger is the calibration loop: predictions → real outcomes (\`record_outcome\`)
→ persona-file diffs. That loop is what keeps this council honest.`;
}

function personaBlock(p) {
  return `<persona slug="${p.slug}" product="${p.product}" source="${p.source || 'unknown'}">\n${p.content.trim()}\n</persona>`;
}

function userMessage(text) {
  return { messages: [{ role: 'user', content: { type: 'text', text } }] };
}

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

server.registerResource(
  'persona-index',
  'persona://index',
  {
    title: 'Persona index',
    description: 'All discovered personas across the persona store (bundled examples + project council, project overrides).',
    mimeType: 'application/json',
  },
  async (uri) => {
    const personas = loadPersonas(config).map((p) => ({
      uri: `persona://${p.product}/${p.slug}`,
      product: p.product,
      slug: p.slug,
      name: p.name,
      role: p.role,
      real_or_synthetic: p.realOrSynthetic,
      has_provenance: p.hasProvenance,
      source: p.source,
    }));
    return {
      contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify({ personas }, null, 2) }],
    };
  },
);

server.registerResource(
  'persona',
  new ResourceTemplate('persona://{product}/{slug}', {
    list: async () => ({
      resources: loadPersonas(config).map((p) => ({
        uri: `persona://${p.product}/${p.slug}`,
        name: `${p.name || p.slug} (${p.product})`,
        description: p.role || undefined,
        mimeType: 'text/markdown',
      })),
    }),
  }),
  {
    title: 'Persona file',
    description: 'Full markdown of one persona (the council ground truth, with _provenance and veto criteria).',
    mimeType: 'text/markdown',
  },
  async (uri, { product, slug }) => {
    const persona = getPersona(config, String(product), String(slug));
    if (!persona) throw new Error(`Persona not found: ${product}/${slug}. Read persona://index for what exists.`);
    return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text: persona.content }] };
  },
);

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

server.registerPrompt(
  'convene-council',
  {
    title: 'Convene persona council',
    description: 'Convene the product\'s persona council to critique an artifact (PRD, prompt, mockup, shipped output). Verdicts + falsifiable predictions go to the ledger.',
    argsSchema: {
      product: z.string().describe('Product whose council to convene (e.g. "ponkoid"). See persona://index.'),
      artifact_description: z.string().describe('What is being reviewed — paste the artifact or describe where it is in the conversation.'),
    },
  },
  ({ product, artifact_description }) => {
    const personas = personasForProduct(config, product);
    if (personas.length === 0) {
      return userMessage(
        `No personas found for product "${product}". Read the persona://index resource to see available products/personas, set PERSONA_PROJECT_DIR to a project with docs/PERSONAS.md or docs/personas/council/*.md, or build personas from the product's evidence (who arrives, from where, what they do) with the /persona-research skill and write them to docs/PERSONAS.md first. Do NOT improvise a council from memory — an ungrounded council is worse than none.`,
      );
    }
    const councilConfig = councilConfigForProduct(config, product);
    const routingNote = councilConfig && Object.keys(councilConfig.routing || {}).length > 0
      ? `\nRouting rules exist for this council (artifact-type → persona subset): ${JSON.stringify(councilConfig.routing)}. If the artifact clearly matches a routing key, convene only that subset and say so.\n`
      : '';

    const text = `You are convening the persona council for product "${product}".

## Artifact under review

${artifact_description}

If the actual artifact (PRD, prompt, mockup, output) is available in the conversation,
quote the relevant parts VERBATIM before critiquing — personas react to the actual
artifact, never to your paraphrase.

## Council members

The persona files below are ground truth. Do not invent traits, soften voices, or merge
distinct personas into a wishy-washy composite.
${routingNote}
${personas.map(personaBlock).join('\n\n')}

${EVIDENCE_FIRST}

## Protocol

1. For each persona in turn, IN THEIR VOICE:
   - Open with one sentence reacting to the artifact from their perspective.
   - Run their "Council role" question battery against the artifact. Answer each
     in-character, 1–2 sentences each, grounded in the artifact.
   - Issue a verdict: APPROVE, CONDITIONAL (state the condition), or VETO (state exactly
     what would have to change — the lift condition must be falsifiable).
2. Synthesize across personas:
   - **Agreement** — what every persona endorses (safe directions).
   - **Conflict** — where personas pull opposite ways. Name the trade-off explicitly.
     Do NOT resolve it yourself; flag it for the human to decide.
   - **Unique surfaces** — concerns only one persona raised (often the most valuable signal).
3. Hand back to the human with a one-line decision prompt
   (e.g. "Council is split on X. Pick a direction and I'll proceed.").

${ANTI_SYCOPHANCY}

${recordSessionInstruction(product)}`;
    return userMessage(text);
  },
);

server.registerPrompt(
  'persona-walkthrough',
  {
    title: 'Persona live-product walkthrough',
    description: 'One persona operates the live product at phone size, arriving the way real visitors arrive, on a JTBD-derived mission, with screenshot evidence, a verdict, and falsifiable predictions.',
    argsSchema: {
      product: z.string().describe('Product name (e.g. "ponkoid").'),
      live_url: z.string().describe('URL of the live product/deployment to walk through.'),
      persona: z.string().describe('Persona slug or name (e.g. "eva-consumer").'),
      jtbd_mission: z.string().describe('The job-to-be-done mission, in the persona\'s terms (e.g. "Eva wants a wardrobe quote she can defend to her partner tonight").'),
    },
  },
  ({ product, live_url, persona, jtbd_mission }) => {
    const p = getPersona(config, product, persona);
    if (!p) {
      return userMessage(
        `Persona "${persona}" not found for product "${product}". Read persona://index for available personas. Do not run a walkthrough with an improvised persona.`,
      );
    }
    const text = `You are running a persona-driven walkthrough of the LIVE product. You stay in the
persona's mindset for the entire session; the persona's file below is ground truth.

Product: ${product}
Live URL: ${live_url}
Mission (JTBD): ${jtbd_mission}

${personaBlock(p)}

## Method — a phone, arriving the way real visitors arrive

1. Drive a headless browser at phone size: Playwright chromium, 390×844, deviceScaleFactor
   2, touch on (the gstack \`browse\` daemon also works if it is running). Leave
   \`navigator.webdriver\` as it is: the products' analytics drop automated visits, so the
   walk-through does not pollute the numbers it is judged against.
2. Start where this persona's visitors start: the top landing pages and referrers from the
   product's data (a search landing on a town page is a different first screen from the
   home page), cold storage, no cookies.
3. Work the mission step by step IN THE PERSONA'S MINDSET:
   - BEFORE each action, state in the persona's voice what they perceive on the screen
     and what they expect to happen.
   - Act (tap, type, scroll).
   - **Take a screenshot at every significant state change, and ALWAYS on surprise,
     confusion, or error**, saved under the project's \`.tmp/walks/<product>/\`.
     Screenshots are the evidence; reference each file next to the step it documents.
4. Score friction against the persona's own lists: their "What confuses them" and "What
   they distrust" sections are the heuristics for this walkthrough — not generic
   usability heuristics. Jargon the persona wouldn't parse, trust-violations, and
   missing next steps all count.
5. Abandon when the persona would abandon (e.g. a consumer leaves after ~60s with no
   preview). Abandonment is a finding, not a failure of the walkthrough. Screenshot the
   abandonment point.

${EVIDENCE_FIRST}

## Report

- **Step log**: action → persona expectation → what actually happened → screenshot path.
- In-voice commentary on every friction point, tied to the persona-file section it violates.
- **Verdict**: APPROVE / CONDITIONAL (condition) / VETO (what must change).
- **At least one falsifiable prediction** about real users in this persona's segment,
  with the metric/threshold and time window that would settle it (e.g. "Eva-segment users
  will abandon at the JSON spec screen; check: drop-off >30% at step 3 in analytics
  within 14 days").

${ANTI_SYCOPHANCY}

${recordSessionInstruction(product, `- Use \`artifact\`: "walkthrough of ${live_url} — ${jtbd_mission}".\n`)}`;
    return userMessage(text);
  },
);

server.registerPrompt(
  'audit-session',
  {
    title: 'Audit a council session',
    description: 'Score a recorded council/walkthrough session on the 5-dimension insight-quality scorecard, detect persona drift, propose (never silently apply) persona edits, and record tested outcomes.',
    argsSchema: {
      product: z.string().describe('Product whose ledger holds the session.'),
      session_id: z.string().describe('The session id to audit (from the ledger / record_session result).'),
    },
  },
  ({ product, session_id }) => {
    let sessionText;
    let entry = null;
    try {
      entry = getSession(config.home, product, session_id);
    } catch {
      entry = null;
    }
    if (entry) {
      sessionText = 'Ledger entry for the session:\n\n```json\n' + JSON.stringify(entry, null, 2) + '\n```\n\nIf the full session transcript is available in this conversation, audit the transcript; the ledger entry is the skeleton (verdicts + predictions) to check it against.';
    } else {
      sessionText = `No ledger entry found for session "${session_id}" in product "${product}". Locate the session transcript in this conversation and audit that. If neither exists, stop and tell the human there is nothing to audit. (Also worth flagging: a council session that never called record_session is itself a process failure.)`;
    }
    const personas = personasForProduct(config, product);
    const personaSection = personas.length > 0
      ? `## Persona files (drift baseline — ground truth)\n\n${personas.map(personaBlock).join('\n\n')}`
      : `## Persona files\n\nNo persona files found for "${product}" — drift checking is impossible. Flag this to the human.`;

    const text = `You are auditing council session "${session_id}" for product "${product}" against the
5-dimension MECE insight-quality scorecard (validation/INSIGHT_QUALITY.md).

## Session under audit

${sessionText}

${personaSection}

## Score 0–10 per dimension, citing specific evidence from the session for each score

1. **Grounding** (inputs) — does every non-trivial claim trace to a specific input
   (persona file, artifact, transcript line, ticket), or could the base model have said it?
2. **Thickness** (interpretation) — does the output explain meaning, intent, and context
   behind behavior, or only the behavioral surface?
3. **Falsifiability** (epistemic form) — is each major claim paired with the observation,
   metric, or threshold that would disconfirm it?
4. **Actionability** (consequence) — does each major finding convert into a named
   opportunity, outcome statement, or experiment with success criteria?
5. **Adversariality** (bias structure) — did at least one persona produce a finding that,
   if true, would kill the artifact and that the team cannot easily dismiss? A unanimous,
   flattering session scores 0 here: **a council that always approves is broken.**

**Composite (max 50):** ≥40 ship the synthesis · 25–39 usable, but flag the weakest
dimension explicitly in the hand-off · <25 discard the session and re-convene after
repairing personas or sharpening the artifact.

## Drift check

Compare what each persona voiced in the session against their file (voice, desires,
distrust list, veto criteria). Any VETO that doesn't match the file's veto criteria means
either the criterion was wrong or the persona drifted — say which. Where the session
contradicts the file, draft the **proposed persona-file edit** (exact section, exact
wording, with provenance). NEVER silently rewrite a persona file — every edit is proposed
to the human for approval, per the calibration protocol (validation/CALIBRATION.md).

${ANTI_SYCOPHANCY}

## When done (required)

- For every session prediction that reality has since tested, call the \`record_outcome\`
  tool (\`product\`: "${product}", \`prediction_id\`, \`observed\`, \`correct\`: true | false |
  "partial", \`evidence\`).
- If the audit itself produced new or sharpened falsifiable predictions, call the
  \`record_session\` tool to record them (product "${product}", artifact: "audit of
  ${session_id}", with full predictions and your verdict on the session).
- Finish with: per-dimension scores + composite, the ship/caveat/discard verdict, the
  proposed persona edits awaiting human approval, and \`persona_accuracy\` output for
  "${product}" so the human sees the running calibration record.`;
    return userMessage(text);
  },
);

// ---------------------------------------------------------------------------
// Tools — thin wrappers over lib/ledger.mjs. Handlers stamp dates/ids;
// the lib never reads the clock.
// ---------------------------------------------------------------------------

const predictionShape = z.object({
  id: z.string().optional().describe('Stable prediction id; generated if omitted.'),
  persona: z.string().describe('Persona slug making the prediction.'),
  statement: z.string().describe('What will happen in reality, stated falsifiably.'),
  falsifiable_by: z.string().describe('Concrete observation/metric/threshold + time window that settles it.'),
  confidence: z.number().min(0).max(1).optional().describe('0–1 confidence.'),
});

const verdictShape = z.object({
  persona: z.string(),
  verdict: z.enum(['APPROVE', 'CONDITIONAL', 'VETO']),
  condition: z.string().optional().describe('Required for CONDITIONAL and VETO: the falsifiable lift condition.'),
});

function textResult(payload, summary) {
  return {
    content: [{ type: 'text', text: `${summary}\n\n${JSON.stringify(payload, null, 2)}` }],
  };
}

function errorResult(err) {
  return { isError: true, content: [{ type: 'text', text: `Error: ${err.message}` }] };
}

server.registerTool(
  'record_session',
  {
    title: 'Record council session',
    description: 'Append a council/walkthrough session (verdicts + falsifiable predictions) to the product\'s prediction ledger (JSONL, append-only). Call this at the end of every convene-council / persona-walkthrough session.',
    inputSchema: {
      product: z.string().describe('Product name — selects the ledger file.'),
      artifact: z.string().describe('One-line description of what was reviewed.'),
      personas: z.array(z.string()).describe('Persona slugs convened.'),
      predictions: z.array(predictionShape).describe('Every falsifiable prediction made in the session.'),
      verdicts: z.array(verdictShape).describe('One verdict per persona.'),
      id: z.string().optional().describe('Session id; generated if omitted.'),
      date: z.string().optional().describe('ISO date; stamped with now if omitted.'),
    },
  },
  async (args) => {
    try {
      const date = args.date || new Date().toISOString();
      const id = args.id || `s-${date.slice(0, 10)}-${randomUUID().slice(0, 8)}`;
      const predictions = (args.predictions || []).map((p, i) => ({
        ...p,
        id: p.id || `${id}-p${i + 1}`,
      }));
      const entry = recordSession(config.home, {
        id,
        date,
        product: args.product,
        artifact: args.artifact,
        personas: args.personas,
        predictions,
        verdicts: args.verdicts,
      });
      return textResult(
        entry,
        `Recorded session ${entry.id} (${entry.predictions.length} prediction(s), ${entry.verdicts.length} verdict(s)) to the ${entry.product} ledger. Audit later with the audit-session prompt; close predictions with record_outcome as reality arrives.`,
      );
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.registerTool(
  'record_outcome',
  {
    title: 'Record prediction outcome',
    description: 'Append a real-world outcome for a recorded prediction (the calibration half of the loop). correct: true = prediction held, false = contradicted, "partial" = partially held.',
    inputSchema: {
      product: z.string().describe('Product whose ledger holds the prediction.'),
      prediction_id: z.string().describe('Id of the prediction being resolved.'),
      observed: z.string().describe('What actually happened.'),
      correct: z.union([z.boolean(), z.literal('partial')]).describe('true | false | "partial".'),
      evidence: z.string().optional().describe('Source of the signal (ticket, telemetry, interview…). Per CALIBRATION.md signal hierarchy.'),
      date: z.string().optional().describe('ISO date; stamped with now if omitted.'),
    },
  },
  async (args) => {
    try {
      const open = listOpenPredictions(config.home, args.product);
      const known = open.some((p) => p.id === args.prediction_id);
      const entry = recordOutcome(config.home, args.product, {
        prediction_id: args.prediction_id,
        date: args.date || new Date().toISOString(),
        observed: args.observed,
        correct: args.correct,
        evidence: args.evidence,
      });
      const note = known
        ? ''
        : ' Note: this prediction_id was not among the open predictions (already resolved, or never recorded) — the outcome is appended regardless; verify the id.';
      return textResult(entry, `Recorded outcome for ${entry.prediction_id} (correct: ${JSON.stringify(entry.correct)}).${note} Remember CALIBRATION.md: contradicted predictions should produce a proposed persona-file edit for human approval.`);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.registerTool(
  'list_open_predictions',
  {
    title: 'List open predictions',
    description: 'Predictions in a product\'s ledger with no recorded outcome yet — the pending-calibration queue.',
    inputSchema: {
      product: z.string().describe('Product name.'),
    },
  },
  async ({ product }) => {
    try {
      const open = listOpenPredictions(config.home, product);
      return textResult(open, `${open.length} open prediction(s) for ${product}.`);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.registerTool(
  'persona_accuracy',
  {
    title: 'Persona accuracy',
    description: 'Calibration record: prediction accuracy (correct=1, partial=0.5, incorrect=0 over resolved predictions), filterable by product and/or persona, with per-persona breakdown. 3+ consecutive failed calibration cycles for a persona = re-research / replace / re-route (CALIBRATION.md).',
    inputSchema: {
      product: z.string().optional().describe('Scope to one product; omit for portfolio-wide.'),
      persona: z.string().optional().describe('Scope to one persona slug.'),
    },
  },
  async ({ product, persona }) => {
    try {
      const stats = accuracy(config.home, { product, persona });
      const scope = [product && `product=${product}`, persona && `persona=${persona}`].filter(Boolean).join(', ') || 'portfolio-wide';
      const acc = stats.accuracy === null ? 'n/a (nothing resolved yet)' : stats.accuracy.toFixed(2);
      return textResult(stats, `Accuracy ${acc} over ${stats.resolved} resolved / ${stats.total} total predictions (${scope}).`);
    } catch (err) {
      return errorResult(err);
    }
  },
);

// ---------------------------------------------------------------------------
// Start. stdout belongs to the protocol — diagnostics go to stderr only.
// ---------------------------------------------------------------------------

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(
  `[personas] MCP server ready (home=${config.home}${config.projectDir ? `, project=${config.projectDir}` : ''})`,
);
