// Integration test: boots server.mjs as a child process and speaks raw
// newline-delimited JSON-RPC over stdio — the same handshake any MCP client
// (Claude Code included) performs. Uses a temp PERSONA_COUNCIL_HOME so the
// real store/ledger is untouched.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../server.mjs', import.meta.url));

let home;
let child;
let nextId = 1;
const pending = new Map();
let buffer = '';

function send(message) {
  child.stdin.write(JSON.stringify(message) + '\n');
}

function request(method, params = {}) {
  const id = nextId++;
  const promise = new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    setTimeout(() => {
      if (pending.delete(id)) reject(new Error(`timeout waiting for response to ${method} (id ${id})`));
    }, 10_000).unref();
  });
  send({ jsonrpc: '2.0', id, method, params });
  return promise;
}

before(async () => {
  home = mkdtempSync(join(tmpdir(), 'pc-server-'));
  const dir = join(home, 'examples', 'testprod');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'tina-tester.md'), '# Tina — pragmatic tester\n\n**Synthetic but representative.**\n\n## Council role\n\n- "Does it actually work?"\n\n## _provenance\n\n- 2026-06-01: synthesized for tests.\n');

  child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PERSONA_COUNCIL_HOME: home },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(`JSON-RPC error: ${JSON.stringify(msg.error)}`));
        else resolve(msg.result);
      }
    }
  });
});

after(() => {
  child?.kill();
  rmSync(home, { recursive: true, force: true });
});

test('initialize handshake', async () => {
  const result = await request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'handshake-test', version: '0.0.0' },
  });
  assert.equal(result.serverInfo.name, 'personas');
  assert.ok(result.capabilities.tools);
  assert.ok(result.capabilities.prompts);
  assert.ok(result.capabilities.resources);
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
});

test('tools/list exposes the four ledger tools', async () => {
  const { tools } = await request('tools/list');
  const names = tools.map((t) => t.name).sort();
  assert.deepEqual(names, ['list_open_predictions', 'persona_accuracy', 'record_outcome', 'record_session']);
});

test('prompts/list exposes the three prompts with required args', async () => {
  const { prompts } = await request('prompts/list');
  const names = prompts.map((p) => p.name).sort();
  assert.deepEqual(names, ['audit-session', 'convene-council', 'persona-walkthrough']);
  const convene = prompts.find((p) => p.name === 'convene-council');
  assert.deepEqual(convene.arguments.map((a) => a.name).sort(), ['artifact_description', 'product']);
});

test('resources: index + per-persona template listing and reads', async () => {
  const { resources } = await request('resources/list');
  const uris = resources.map((r) => r.uri);
  assert.ok(uris.includes('persona://index'));
  assert.ok(uris.includes('persona://testprod/tina-tester'));

  const index = await request('resources/read', { uri: 'persona://index' });
  const parsed = JSON.parse(index.contents[0].text);
  assert.equal(parsed.personas.length, 1);
  assert.equal(parsed.personas[0].slug, 'tina-tester');
  assert.equal(parsed.personas[0].has_provenance, true);

  const persona = await request('resources/read', { uri: 'persona://testprod/tina-tester' });
  assert.match(persona.contents[0].text, /Tina — pragmatic tester/);
});

test('prompts/get convene-council inlines persona + anti-sycophancy + record_session instruction', async () => {
  const result = await request('prompts/get', {
    name: 'convene-council',
    arguments: { product: 'testprod', artifact_description: 'PRD: the test artifact' },
  });
  const text = result.messages[0].content.text;
  assert.match(text, /Tina — pragmatic tester/);
  assert.match(text, /PRD: the test artifact/);
  assert.match(text, /council that always approves is broken/);
  assert.match(text, /APPROVE/);
  assert.match(text, /VETO/);
  assert.match(text, /record_session/);
  assert.match(text, /deliberate choice is not a defect/);
  assert.match(text, /Two sources or it is a lead/);
  assert.match(text, /We'll know when/);
});

test('prompts/get persona-walkthrough mentions the browse daemon and screenshots', async () => {
  const result = await request('prompts/get', {
    name: 'persona-walkthrough',
    arguments: { product: 'testprod', live_url: 'https://example.test', persona: 'tina-tester', jtbd_mission: 'Tina wants to verify the thing works' },
  });
  const text = result.messages[0].content.text;
  assert.match(text, /browse/);
  assert.match(text, /screenshot/i);
  assert.match(text, /https:\/\/example\.test/);
  assert.match(text, /390×844/);
  assert.match(text, /Two sources or it is a lead/);
  assert.match(text, /record_session/);
});

test('tool round-trip: record_session -> list_open_predictions -> record_outcome -> persona_accuracy', async () => {
  const recorded = await request('tools/call', {
    name: 'record_session',
    arguments: {
      product: 'testprod',
      artifact: 'integration-test artifact',
      personas: ['tina-tester'],
      predictions: [
        { persona: 'tina-tester', statement: 'it breaks on empty input', falsifiable_by: 'a bug report within 7 days', confidence: 0.9 },
      ],
      verdicts: [{ persona: 'tina-tester', verdict: 'CONDITIONAL', condition: 'add an empty-input test' }],
    },
  });
  assert.ok(!recorded.isError);
  assert.match(recorded.content[0].text, /Recorded session/);

  const open = await request('tools/call', { name: 'list_open_predictions', arguments: { product: 'testprod' } });
  assert.match(open.content[0].text, /1 open prediction/);
  const predictionId = JSON.parse(open.content[0].text.slice(open.content[0].text.indexOf('\n'))).at(0).id;

  const outcome = await request('tools/call', {
    name: 'record_outcome',
    arguments: { product: 'testprod', prediction_id: predictionId, observed: 'it did break', correct: true, evidence: 'CI failure' },
  });
  assert.ok(!outcome.isError);

  const acc = await request('tools/call', { name: 'persona_accuracy', arguments: { product: 'testprod' } });
  assert.match(acc.content[0].text, /Accuracy 1\.00 over 1 resolved \/ 1 total/);

  // and the ledger file is real JSONL on disk
  const lines = readFileSync(join(home, 'ledger', 'testprod.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[0]).type, 'session');
  assert.equal(JSON.parse(lines[1]).type, 'outcome');
});

test('prompts/get audit-session inlines the recorded ledger entry and the 5-dim rubric', async () => {
  const sessionId = JSON.parse(readFileSync(join(home, 'ledger', 'testprod.jsonl'), 'utf8').split('\n')[0]).id;
  const result = await request('prompts/get', {
    name: 'audit-session',
    arguments: { product: 'testprod', session_id: sessionId },
  });
  const text = result.messages[0].content.text;
  assert.match(text, /Grounding/);
  assert.match(text, /Adversariality/);
  assert.match(text, /integration-test artifact/);
  assert.match(text, /record_outcome/);
  assert.match(text, /record_session/);
  assert.match(text, /NEVER silently rewrite/);
});

test('tool validation errors surface as isError, not crashes', async () => {
  const bad = await request('tools/call', {
    name: 'record_session',
    arguments: {
      product: 'testprod',
      artifact: 'x',
      personas: ['tina-tester'],
      predictions: [],
      verdicts: [{ persona: 'tina-tester', verdict: 'VETO' }], // VETO without condition
    },
  });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /condition/);
});
