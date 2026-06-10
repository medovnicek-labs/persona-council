// Prediction ledger — append-only JSONL, one file per product, at
// $PERSONA_COUNCIL_HOME/ledger/<product>.jsonl.
//
// Two entry shapes:
//
//   { type: 'session', id, date, product, artifact, personas: [slug],
//     predictions: [{ id, persona, statement, falsifiable_by, confidence }],
//     verdicts:    [{ persona, verdict: 'APPROVE'|'CONDITIONAL'|'VETO', condition }] }
//
//   { type: 'outcome', prediction_id, date, observed,
//     correct: true | false | 'partial', evidence, product }
//
// Dates are ALWAYS passed in as ISO strings by the caller. This module never
// reads the system clock — that keeps every function deterministic and
// unit-testable. (Tool handlers in server.mjs are the place that stamps dates.)

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const VERDICTS = ['APPROVE', 'CONDITIONAL', 'VETO'];

export function ledgerDir(home) {
  return join(home, 'ledger');
}

function assertProductName(product) {
  if (typeof product !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(product)) {
    throw new Error(`Invalid product name: ${JSON.stringify(product)} (letters/digits/._- only)`);
  }
}

export function ledgerPath(home, product) {
  assertProductName(product);
  return join(ledgerDir(home), `${product}.jsonl`);
}

function assertIsoDate(date, label) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(date)) {
    throw new Error(`${label} must be an ISO date string (got ${JSON.stringify(date)})`);
  }
}

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${label} must be a non-empty string`);
  }
}

function append(home, product, entry) {
  const dir = ledgerDir(home);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  appendFileSync(ledgerPath(home, product), JSON.stringify(entry) + '\n', 'utf8');
  return entry;
}

/**
 * Validate and append a session entry. Returns the appended entry.
 * session: { id, date, product, artifact, personas, predictions, verdicts }
 */
export function recordSession(home, session) {
  const s = session || {};
  assertNonEmptyString(s.id, 'session.id');
  assertIsoDate(s.date, 'session.date');
  assertProductName(s.product);
  assertNonEmptyString(s.artifact, 'session.artifact');
  if (!Array.isArray(s.personas) || s.personas.length === 0) {
    throw new Error('session.personas must be a non-empty array of persona slugs');
  }
  if (!Array.isArray(s.predictions)) throw new Error('session.predictions must be an array');
  if (!Array.isArray(s.verdicts)) throw new Error('session.verdicts must be an array');

  const seenIds = new Set();
  for (const p of s.predictions) {
    assertNonEmptyString(p.id, 'prediction.id');
    if (seenIds.has(p.id)) throw new Error(`duplicate prediction id within session: ${p.id}`);
    seenIds.add(p.id);
    assertNonEmptyString(p.persona, 'prediction.persona');
    assertNonEmptyString(p.statement, 'prediction.statement');
    assertNonEmptyString(p.falsifiable_by, 'prediction.falsifiable_by');
    if (p.confidence !== undefined && p.confidence !== null) {
      if (typeof p.confidence !== 'number' || p.confidence < 0 || p.confidence > 1) {
        throw new Error(`prediction.confidence must be a number in [0,1] (got ${p.confidence})`);
      }
    }
  }

  for (const v of s.verdicts) {
    assertNonEmptyString(v.persona, 'verdict.persona');
    if (!VERDICTS.includes(v.verdict)) {
      throw new Error(`verdict.verdict must be one of ${VERDICTS.join('|')} (got ${JSON.stringify(v.verdict)})`);
    }
    if (v.verdict !== 'APPROVE') {
      // CONDITIONAL and VETO must carry a falsifiable lift condition (INSIGHT_QUALITY rule).
      assertNonEmptyString(v.condition, `verdict.condition (required for ${v.verdict})`);
    }
  }

  const entry = {
    type: 'session',
    id: s.id,
    date: s.date,
    product: s.product,
    artifact: s.artifact,
    personas: s.personas,
    predictions: s.predictions.map((p) => ({
      id: p.id,
      persona: p.persona,
      statement: p.statement,
      falsifiable_by: p.falsifiable_by,
      ...(p.confidence !== undefined && p.confidence !== null ? { confidence: p.confidence } : {}),
    })),
    verdicts: s.verdicts.map((v) => ({
      persona: v.persona,
      verdict: v.verdict,
      ...(v.condition ? { condition: v.condition } : {}),
    })),
  };
  return append(home, s.product, entry);
}

/**
 * Validate and append an outcome entry. Returns the appended entry.
 * outcome: { prediction_id, date, observed, correct: true|false|'partial', evidence? }
 */
export function recordOutcome(home, product, outcome) {
  assertProductName(product);
  const o = outcome || {};
  assertNonEmptyString(o.prediction_id, 'outcome.prediction_id');
  assertIsoDate(o.date, 'outcome.date');
  assertNonEmptyString(o.observed, 'outcome.observed');
  if (!(o.correct === true || o.correct === false || o.correct === 'partial')) {
    throw new Error(`outcome.correct must be true, false, or 'partial' (got ${JSON.stringify(o.correct)})`);
  }
  const entry = {
    type: 'outcome',
    prediction_id: o.prediction_id,
    date: o.date,
    observed: o.observed,
    correct: o.correct,
    ...(o.evidence ? { evidence: o.evidence } : {}),
    product,
  };
  return append(home, product, entry);
}

/**
 * Read and parse a product's ledger. Missing file -> []. Malformed lines are
 * skipped (append-only logs survive partial writes; we never let one bad line
 * poison the whole history).
 */
export function readLedger(home, product) {
  const path = ledgerPath(home, product);
  if (!existsSync(path)) return [];
  const entries = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      // skip malformed line
    }
  }
  return entries;
}

/** Products that have a ledger file. */
export function listLedgerProducts(home) {
  const dir = ledgerDir(home);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => f.replace(/\.jsonl$/, ''))
    .sort();
}

/** Find one session entry by id. Searches one product's ledger. Returns entry or null. */
export function getSession(home, product, sessionId) {
  return readLedger(home, product).find((e) => e.type === 'session' && e.id === sessionId) || null;
}

function latestOutcomesByPrediction(entries) {
  const outcomes = new Map(); // prediction_id -> latest outcome (file order = chronological)
  for (const e of entries) {
    if (e.type === 'outcome' && e.prediction_id) outcomes.set(e.prediction_id, e);
  }
  return outcomes;
}

function predictionsFromSessions(entries) {
  const predictions = [];
  for (const e of entries) {
    if (e.type !== 'session' || !Array.isArray(e.predictions)) continue;
    for (const p of e.predictions) {
      predictions.push({ ...p, session_id: e.id, session_date: e.date, product: e.product });
    }
  }
  return predictions;
}

/**
 * Predictions from a product's ledger that have no recorded outcome yet.
 * Returns [{ id, persona, statement, falsifiable_by, confidence?, session_id, session_date, product }].
 */
export function listOpenPredictions(home, product) {
  const entries = readLedger(home, product);
  const outcomes = latestOutcomesByPrediction(entries);
  return predictionsFromSessions(entries).filter((p) => !outcomes.has(p.id));
}

/**
 * Accuracy stats. filter: { product?, persona? } — give a product to scope to one
 * ledger file, a persona to scope to one persona's predictions; neither scans the
 * whole ledger directory (portfolio-wide).
 *
 * Scoring: correct=1, partial=0.5, incorrect=0, over resolved predictions only.
 * Returns { total, open, resolved, correct, partial, incorrect, score, accuracy, by_persona }.
 * accuracy is null when nothing is resolved yet.
 */
export function accuracy(home, { product, persona } = {}) {
  const products = product ? [product] : listLedgerProducts(home);
  let predictions = [];
  const outcomes = new Map();
  for (const prod of products) {
    const entries = readLedger(home, prod);
    predictions = predictions.concat(predictionsFromSessions(entries));
    for (const [id, o] of latestOutcomesByPrediction(entries)) outcomes.set(id, o);
  }
  if (persona) predictions = predictions.filter((p) => p.persona === persona);

  const stats = { total: predictions.length, open: 0, resolved: 0, correct: 0, partial: 0, incorrect: 0, score: 0, accuracy: null, by_persona: {} };
  const personaStats = new Map();

  for (const p of predictions) {
    const key = p.persona || '(unknown)';
    if (!personaStats.has(key)) personaStats.set(key, { total: 0, open: 0, resolved: 0, correct: 0, partial: 0, incorrect: 0, score: 0, accuracy: null });
    const ps = personaStats.get(key);
    ps.total += 1;
    const o = outcomes.get(p.id);
    if (!o) {
      stats.open += 1;
      ps.open += 1;
      continue;
    }
    stats.resolved += 1;
    ps.resolved += 1;
    if (o.correct === true) { stats.correct += 1; ps.correct += 1; stats.score += 1; ps.score += 1; }
    else if (o.correct === 'partial') { stats.partial += 1; ps.partial += 1; stats.score += 0.5; ps.score += 0.5; }
    else { stats.incorrect += 1; ps.incorrect += 1; }
  }

  if (stats.resolved > 0) stats.accuracy = stats.score / stats.resolved;
  for (const [key, ps] of personaStats) {
    if (ps.resolved > 0) ps.accuracy = ps.score / ps.resolved;
    stats.by_persona[key] = ps;
  }
  return stats;
}
