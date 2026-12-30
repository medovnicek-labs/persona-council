import { test, describe, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync, appendFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  recordSession,
  recordOutcome,
  readLedger,
  listOpenPredictions,
  listLedgerProducts,
  getSession,
  accuracy,
  ledgerPath,
  ledgerDir,
  VERDICTS,
} from '../lib/ledger.mjs';

let home;
const dirs = [];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'pc-ledger-'));
  dirs.push(home);
});

after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function makeSession(overrides = {}) {
  return {
    id: 's-1',
    date: '2026-06-10T10:00:00Z',
    product: 'ponkoid',
    artifact: 'PRD: wardrobe sharing',
    personas: ['dusan-carpenter', 'eva-consumer'],
    predictions: [
      { id: 'p1', persona: 'eva-consumer', statement: 'Eva-segment users abandon at the JSON screen', falsifiable_by: 'drop-off >30% at step 3 within 14 days', confidence: 0.7 },
      { id: 'p2', persona: 'dusan-carpenter', statement: 'Carpenters file tickets about missing edge-banding', falsifiable_by: '>=2 tickets citing edge-banding within 30 days', confidence: 0.8 },
    ],
    verdicts: [
      { persona: 'eva-consumer', verdict: 'CONDITIONAL', condition: 'hide the JSON spec from the consumer surface' },
      { persona: 'dusan-carpenter', verdict: 'VETO', condition: 'cut list must mark the right-side panel visible-decor' },
    ],
    ...overrides,
  };
}

describe('paths', () => {
  test('ledgerPath under home/ledger', () => {
    assert.equal(ledgerPath('/h', 'ponkoid'), join('/h', 'ledger', 'ponkoid.jsonl'));
    assert.equal(ledgerDir('/h'), join('/h', 'ledger'));
  });
  test('rejects path-traversal product names', () => {
    assert.throws(() => ledgerPath('/h', '../evil'), /Invalid product/);
    assert.throws(() => ledgerPath('/h', ''), /Invalid product/);
    assert.throws(() => ledgerPath('/h', 'a/b'), /Invalid product/);
  });
});

describe('recordSession', () => {
  test('appends one JSONL line with type session', () => {
    const entry = recordSession(home, makeSession());
    assert.equal(entry.type, 'session');
    const lines = readFileSync(ledgerPath(home, 'ponkoid'), 'utf8').trim().split('\n');
    assert.equal(lines.length, 1);
    const parsed = JSON.parse(lines[0]);
    assert.equal(parsed.id, 's-1');
    assert.equal(parsed.predictions.length, 2);
    assert.equal(parsed.verdicts[1].verdict, 'VETO');
  });

  test('append-only: second session adds a second line', () => {
    recordSession(home, makeSession());
    recordSession(home, makeSession({ id: 's-2', predictions: [], verdicts: [{ persona: 'eva-consumer', verdict: 'APPROVE' }] }));
    const entries = readLedger(home, 'ponkoid');
    assert.equal(entries.length, 2);
    assert.deepEqual(entries.map((e) => e.id), ['s-1', 's-2']);
  });

  test('APPROVE needs no condition; CONDITIONAL and VETO require one', () => {
    assert.doesNotThrow(() => recordSession(home, makeSession({ id: 'a', verdicts: [{ persona: 'x', verdict: 'APPROVE' }] })));
    for (const verdict of ['CONDITIONAL', 'VETO']) {
      assert.throws(
        () => recordSession(home, makeSession({ id: `bad-${verdict}`, verdicts: [{ persona: 'x', verdict }] })),
        /condition/,
      );
    }
  });

  test('rejects unknown verdicts', () => {
    assert.throws(() => recordSession(home, makeSession({ verdicts: [{ persona: 'x', verdict: 'MAYBE' }] })), /APPROVE\|CONDITIONAL\|VETO/);
    assert.deepEqual(VERDICTS, ['APPROVE', 'CONDITIONAL', 'VETO']);
  });

  test('rejects missing/invalid fields', () => {
    assert.throws(() => recordSession(home, makeSession({ id: '' })), /session\.id/);
    assert.throws(() => recordSession(home, makeSession({ date: 'yesterday' })), /ISO date/);
    assert.throws(() => recordSession(home, makeSession({ artifact: '' })), /artifact/);
    assert.throws(() => recordSession(home, makeSession({ personas: [] })), /personas/);
    assert.throws(() => recordSession(home, makeSession({ predictions: [{ id: 'p1', persona: 'x', statement: 's' }] })), /falsifiable_by/);
    assert.throws(() => recordSession(home, makeSession({ predictions: [{ id: 'p1', persona: 'x', statement: 's', falsifiable_by: 'f', confidence: 1.5 }] })), /confidence/);
    assert.throws(
      () => recordSession(home, makeSession({
        predictions: [
          { id: 'p1', persona: 'x', statement: 's', falsifiable_by: 'f' },
          { id: 'p1', persona: 'y', statement: 's2', falsifiable_by: 'f2' },
        ],
      })),
      /duplicate prediction id/,
    );
    // nothing was written by the failed attempts above
    assert.equal(existsSync(ledgerPath(home, 'ponkoid')), false);
  });

  test('never stamps dates itself — date is required from the caller', () => {
    assert.throws(() => recordSession(home, makeSession({ date: undefined })), /ISO date/);
  });
});

describe('recordOutcome', () => {
  test('appends outcome with true/false/partial', () => {
    recordSession(home, makeSession());
    recordOutcome(home, 'ponkoid', { prediction_id: 'p1', date: '2026-06-20', observed: 'drop-off was 42%', correct: true, evidence: 'PostHog funnel' });
    recordOutcome(home, 'ponkoid', { prediction_id: 'p2', date: '2026-06-25', observed: '1 ticket only', correct: 'partial' });
    const entries = readLedger(home, 'ponkoid');
    assert.equal(entries.length, 3);
    assert.equal(entries[1].type, 'outcome');
    assert.equal(entries[1].correct, true);
    assert.equal(entries[2].correct, 'partial');
    assert.equal(entries[2].evidence, undefined);
  });

  test('rejects invalid correct values and missing fields', () => {
    assert.throws(() => recordOutcome(home, 'ponkoid', { prediction_id: 'p1', date: '2026-06-20', observed: 'x', correct: 'yes' }), /correct/);
    assert.throws(() => recordOutcome(home, 'ponkoid', { prediction_id: 'p1', date: '2026-06-20', observed: '', correct: true }), /observed/);
    assert.throws(() => recordOutcome(home, 'ponkoid', { prediction_id: '', date: '2026-06-20', observed: 'x', correct: true }), /prediction_id/);
    assert.throws(() => recordOutcome(home, 'ponkoid', { prediction_id: 'p1', observed: 'x', correct: true }), /ISO date/);
  });
});

describe('readLedger', () => {
  test('missing file -> []', () => {
    assert.deepEqual(readLedger(home, 'nothing'), []);
  });
  test('skips malformed lines', () => {
    recordSession(home, makeSession());
    appendFileSync(ledgerPath(home, 'ponkoid'), 'NOT JSON {\n');
    recordSession(home, makeSession({ id: 's-2' }));
    const entries = readLedger(home, 'ponkoid');
    assert.equal(entries.length, 2);
  });
});

describe('listOpenPredictions', () => {
  test('all open before any outcome; closes as outcomes arrive', () => {
    recordSession(home, makeSession());
    let open = listOpenPredictions(home, 'ponkoid');
    assert.deepEqual(open.map((p) => p.id).sort(), ['p1', 'p2']);
    assert.equal(open[0].session_id, 's-1');
    assert.equal(open[0].product, 'ponkoid');

    recordOutcome(home, 'ponkoid', { prediction_id: 'p1', date: '2026-06-20', observed: 'x', correct: false });
    open = listOpenPredictions(home, 'ponkoid');
    assert.deepEqual(open.map((p) => p.id), ['p2']);

    recordOutcome(home, 'ponkoid', { prediction_id: 'p2', date: '2026-06-21', observed: 'y', correct: true });
    assert.deepEqual(listOpenPredictions(home, 'ponkoid'), []);
  });

  test('empty ledger -> []', () => {
    assert.deepEqual(listOpenPredictions(home, 'ponkoid'), []);
  });
});

describe('accuracy', () => {
  function seed() {
    recordSession(home, makeSession()); // p1 (eva), p2 (dusan)
    recordSession(home, makeSession({
      id: 's-2',
      date: '2026-06-11T09:00:00Z',
      predictions: [
        { id: 'p3', persona: 'eva-consumer', statement: 's3', falsifiable_by: 'f3' },
        { id: 'p4', persona: 'dusan-carpenter', statement: 's4', falsifiable_by: 'f4' },
      ],
      verdicts: [{ persona: 'eva-consumer', verdict: 'APPROVE' }],
    }));
    recordOutcome(home, 'ponkoid', { prediction_id: 'p1', date: '2026-06-20', observed: 'held', correct: true });
    recordOutcome(home, 'ponkoid', { prediction_id: 'p2', date: '2026-06-21', observed: 'half held', correct: 'partial' });
    recordOutcome(home, 'ponkoid', { prediction_id: 'p3', date: '2026-06-22', observed: 'missed', correct: false });
    // p4 stays open
  }

  test('math: correct=1, partial=0.5, incorrect=0 over resolved', () => {
    seed();
    const stats = accuracy(home, { product: 'ponkoid' });
    assert.equal(stats.total, 4);
    assert.equal(stats.resolved, 3);
    assert.equal(stats.open, 1);
    assert.equal(stats.correct, 1);
    assert.equal(stats.partial, 1);
    assert.equal(stats.incorrect, 1);
    assert.equal(stats.score, 1.5);
    assert.equal(stats.accuracy, 0.5); // (1 + 0.5 + 0) / 3
  });

  test('per-persona filter and breakdown', () => {
    seed();
    const eva = accuracy(home, { product: 'ponkoid', persona: 'eva-consumer' });
    assert.equal(eva.total, 2);
    assert.equal(eva.resolved, 2);
    assert.equal(eva.accuracy, 0.5); // p1 true + p3 false

    const all = accuracy(home, { product: 'ponkoid' });
    assert.equal(all.by_persona['eva-consumer'].accuracy, 0.5);
    assert.equal(all.by_persona['dusan-carpenter'].resolved, 1);
    assert.equal(all.by_persona['dusan-carpenter'].accuracy, 0.5); // p2 partial
    assert.equal(all.by_persona['dusan-carpenter'].open, 1); // p4
  });

  test('no product filter scans every ledger file', () => {
    seed();
    recordSession(home, makeSession({
      id: 'w-1', product: 'widgetco',
      personas: ['bob'],
      predictions: [{ id: 'w-p1', persona: 'bob', statement: 's', falsifiable_by: 'f' }],
      verdicts: [{ persona: 'bob', verdict: 'APPROVE' }],
    }));
    recordOutcome(home, 'widgetco', { prediction_id: 'w-p1', date: '2026-06-23', observed: 'held', correct: true });

    assert.deepEqual(listLedgerProducts(home), ['ponkoid', 'widgetco']);
    const stats = accuracy(home, {});
    assert.equal(stats.total, 5);
    assert.equal(stats.resolved, 4);
    assert.equal(stats.score, 2.5);
    assert.equal(stats.accuracy, 0.625);
  });

  test('nothing resolved -> accuracy null', () => {
    recordSession(home, makeSession());
    const stats = accuracy(home, { product: 'ponkoid' });
    assert.equal(stats.resolved, 0);
    assert.equal(stats.accuracy, null);
    assert.equal(stats.open, 2);
  });

  test('empty ledger dir -> zeroes', () => {
    const stats = accuracy(home, {});
    assert.deepEqual([stats.total, stats.resolved, stats.open], [0, 0, 0]);
    assert.equal(stats.accuracy, null);
  });

  test('latest outcome wins when a prediction is resolved twice', () => {
    recordSession(home, makeSession());
    recordOutcome(home, 'ponkoid', { prediction_id: 'p1', date: '2026-06-20', observed: 'looked wrong', correct: false });
    recordOutcome(home, 'ponkoid', { prediction_id: 'p1', date: '2026-07-01', observed: 'actually held after more data', correct: true });
    const stats = accuracy(home, { product: 'ponkoid' });
    assert.equal(stats.correct, 1);
    assert.equal(stats.incorrect, 0);
  });
});

describe('getSession', () => {
  test('finds by id, null on miss', () => {
    recordSession(home, makeSession());
    assert.equal(getSession(home, 'ponkoid', 's-1').artifact, 'PRD: wardrobe sharing');
    assert.equal(getSession(home, 'ponkoid', 'nope'), null);
  });
});

describe('founder cases', () => {
  test('founder case: four sessions with 3 predictions each and no outcome report 12 open, accuracy null', () => {
    for (const product of ['bohosluzby', 'council', 'logika-kviz', 'medicina']) {
      recordSession(home, makeSession({
        id: `s-${product}`,
        product,
        predictions: [1, 2, 3].map((n) => ({ id: `${product}-p${n}`, persona: 'eva-consumer', statement: `s${n}`, falsifiable_by: 'f', confidence: 0.6 })),
      }));
      assert.equal(listOpenPredictions(home, product).length, 3);
    }
    const stats = accuracy(home, {});
    assert.deepEqual([stats.total, stats.open, stats.resolved], [12, 12, 0]);
    assert.equal(stats.accuracy, null);
  });
});
