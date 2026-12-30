import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  resolveConfig,
  DEFAULT_HOME,
  slugify,
  parseFrontmatter,
  detectRealOrSynthetic,
  parsePersona,
  parseCouncilConfig,
  discoverSources,
  loadPersonas,
  personasForProduct,
  getPersona,
  listProducts,
  councilConfigForProduct,
  splitJourneys,
} from '../lib/store.mjs';

describe('resolveConfig', () => {
  test('defaults home, null projectDir', () => {
    const c = resolveConfig({});
    assert.equal(c.home, DEFAULT_HOME);
    assert.equal(c.projectDir, null);
  });
  test('default home is the checkout the server runs from, not a fixed path', () => {
    assert.equal(DEFAULT_HOME, fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, ''));
  });
  test('reads env overrides', () => {
    const c = resolveConfig({ PERSONA_COUNCIL_HOME: '/x', PERSONA_PROJECT_DIR: '/y' });
    assert.equal(c.home, '/x');
    assert.equal(c.projectDir, '/y');
  });
});

describe('slugify', () => {
  test('strips dir and .md', () => {
    assert.equal(slugify('/a/b/eva-consumer.md'), 'eva-consumer');
    assert.equal(slugify('Dusan-Carpenter.MD'), 'Dusan-Carpenter');
  });
});

describe('parseFrontmatter', () => {
  test('no frontmatter -> empty data, body untouched', () => {
    const { data, body } = parseFrontmatter('# Title\n\nbody');
    assert.deepEqual(data, {});
    assert.equal(body, '# Title\n\nbody');
  });
  test('parses simple key: value pairs', () => {
    const md = '---\nname: Eva\nproduct: ponkoid\n---\n# Eva — consumer\n';
    const { data, body } = parseFrontmatter(md);
    assert.equal(data.name, 'Eva');
    assert.equal(data.product, 'ponkoid');
    assert.match(body, /^# Eva/);
  });
  test('unclosed fence is treated as body', () => {
    const { data, body } = parseFrontmatter('---\nname: x\n# no close');
    assert.deepEqual(data, {});
    assert.match(body, /^---/);
  });
});

describe('detectRealOrSynthetic', () => {
  test('template declaration', () => {
    assert.equal(detectRealOrSynthetic('**Real / Synthetic:** Real (one person)'), 'real');
    assert.equal(detectRealOrSynthetic('**Real / Synthetic:** Synthetic (composite)'), 'synthetic');
  });
  test('lenient markers (the bundled examples use these)', () => {
    assert.equal(detectRealOrSynthetic('# D\n\n**Real human, not synthetic.** Feedback verbatim.'), 'real');
    assert.equal(detectRealOrSynthetic('# E\n\n**Synthetic but representative.** Built from research.'), 'synthetic');
  });
  test('no marker -> null', () => {
    assert.equal(detectRealOrSynthetic('# Nobody\n\nJust text.'), null);
  });
});

describe('parsePersona', () => {
  test('canonical heading "# Name — role"', () => {
    const p = parsePersona('# Dušan — Slovak/Czech master carpenter\n\n## _provenance\n\n- 2026-04-18 interview\n', {
      slug: 'dusan-carpenter', product: 'ponkoid', source: 'examples', path: '/x/dusan-carpenter.md',
    });
    assert.equal(p.name, 'Dušan');
    assert.equal(p.role, 'Slovak/Czech master carpenter');
    assert.equal(p.slug, 'dusan-carpenter');
    assert.equal(p.product, 'ponkoid');
    assert.equal(p.hasProvenance, true);
    assert.equal(p.source, 'examples');
  });
  test('frontmatter wins over heading; product from frontmatter', () => {
    const p = parsePersona('---\nname: Override\nproduct: otherprod\n---\n# Eva — consumer\n', { slug: 'eva', product: 'ponkoid' });
    assert.equal(p.name, 'Override');
    assert.equal(p.product, 'otherprod');
  });
  test('no provenance detected when absent', () => {
    const p = parsePersona('# X — y\n\nNothing sourced here.\n', { slug: 'x' });
    assert.equal(p.hasProvenance, false);
  });
  test('keeps full content', () => {
    const md = '# A — b\n\nbody text\n';
    assert.equal(parsePersona(md, { slug: 'a' }).content, md);
  });
});

describe('parseCouncilConfig', () => {
  const yaml = `# comment
product: ponkoid
description: |
  Multi-line
  description here.

default_personas:
  - dusan-carpenter
  - eva-consumer

routing:
  prd: [dusan-carpenter, eva-consumer]
  prompt: [dusan-carpenter]
  ui-mockup: [eva-consumer]
`;
  test('extracts product', () => {
    assert.equal(parseCouncilConfig(yaml).product, 'ponkoid');
  });
  test('extracts default_personas list', () => {
    assert.deepEqual(parseCouncilConfig(yaml).default_personas, ['dusan-carpenter', 'eva-consumer']);
  });
  test('extracts routing map', () => {
    const c = parseCouncilConfig(yaml);
    assert.deepEqual(c.routing.prd, ['dusan-carpenter', 'eva-consumer']);
    assert.deepEqual(c.routing.prompt, ['dusan-carpenter']);
    assert.deepEqual(c.routing['ui-mockup'], ['eva-consumer']);
  });
  test('tolerates garbage', () => {
    const c = parseCouncilConfig('not yaml at all');
    assert.equal(c.product, null);
    assert.deepEqual(c.default_personas, []);
  });
});

describe('discovery over a temp store', () => {
  let home;
  let projectDir;

  before(() => {
    home = mkdtempSync(join(tmpdir(), 'pc-home-'));
    projectDir = mkdtempSync(join(tmpdir(), 'pc-proj-'));

    // (a) home examples: two products
    const ponkoid = join(home, 'examples', 'ponkoid');
    mkdirSync(ponkoid, { recursive: true });
    writeFileSync(join(ponkoid, 'dusan-carpenter.md'), '# Dušan — carpenter\n\n**Real human, not synthetic.**\n\n## _provenance\n\n- 2026-01-01 interview\n');
    writeFileSync(join(ponkoid, 'eva-consumer.md'), '# Eva — consumer\n\n**Synthetic but representative.**\n');
    writeFileSync(join(ponkoid, '_council.yaml'), 'product: ponkoid\nrouting:\n  prd: [dusan-carpenter, eva-consumer]\n');
    const widget = join(home, 'examples', 'widgetco');
    mkdirSync(widget, { recursive: true });
    writeFileSync(join(widget, 'bob.md'), '# Bob — buyer\n');
    // dirs that must be ignored
    mkdirSync(join(home, 'examples', '_shared'), { recursive: true });
    writeFileSync(join(home, 'examples', '_shared', 'founder.md'), '# F — founder\n');

    // (b) project council: overrides eva, adds new persona; _council.yaml names the product
    const council = join(projectDir, 'docs', 'personas', 'council');
    mkdirSync(council, { recursive: true });
    writeFileSync(join(council, '_council.yaml'), 'product: ponkoid\n');
    writeFileSync(join(council, 'eva-consumer.md'), '# Eva — consumer v2 (project-local)\n\n**Synthetic but representative.**\n\n## _provenance\n\n- 2026-06-01 interviews\n');
    writeFileSync(join(council, 'karel-installer.md'), '# Karel — installer\n\n**Real human.**\n');
  });

  after(() => {
    rmSync(home, { recursive: true, force: true });
    rmSync(projectDir, { recursive: true, force: true });
  });

  test('discoverSources finds example products and project council, skips _shared', () => {
    const sources = discoverSources({ home, projectDir });
    const tags = sources.map((s) => `${s.source}:${s.product}`).sort();
    assert.deepEqual(tags, ['examples:ponkoid', 'examples:widgetco', 'project:ponkoid']);
  });

  test('home-only discovery works without projectDir', () => {
    const sources = discoverSources({ home, projectDir: null });
    assert.deepEqual(sources.map((s) => s.source), ['examples', 'examples']);
  });

  test('loadPersonas: project overrides example on same product/slug', () => {
    const personas = loadPersonas({ home, projectDir });
    const eva = personas.find((p) => p.product === 'ponkoid' && p.slug === 'eva-consumer');
    assert.match(eva.content, /project-local/);
    assert.equal(eva.source, 'project');
    assert.equal(eva.hasProvenance, true);
  });

  test('loadPersonas: union of all sources', () => {
    const personas = loadPersonas({ home, projectDir });
    const keys = personas.map((p) => `${p.product}/${p.slug}`).sort();
    assert.deepEqual(keys, [
      'ponkoid/dusan-carpenter',
      'ponkoid/eva-consumer',
      'ponkoid/karel-installer',
      'widgetco/bob',
    ]);
  });

  test('personasForProduct filters', () => {
    assert.equal(personasForProduct({ home, projectDir }, 'widgetco').length, 1);
    assert.equal(personasForProduct({ home, projectDir }, 'ponkoid').length, 3);
  });

  test('getPersona: slug exact, slug ci, name ci, miss -> null', () => {
    const opts = { home, projectDir };
    assert.equal(getPersona(opts, 'ponkoid', 'dusan-carpenter').name, 'Dušan');
    assert.equal(getPersona(opts, 'ponkoid', 'DUSAN-CARPENTER').slug, 'dusan-carpenter');
    assert.equal(getPersona(opts, 'widgetco', 'bob').name, 'Bob');
    assert.equal(getPersona(opts, 'widgetco', 'Bob').slug, 'bob');
    assert.equal(getPersona(opts, 'ponkoid', 'nobody'), null);
  });

  test('listProducts', () => {
    assert.deepEqual(listProducts({ home, projectDir }), ['ponkoid', 'widgetco']);
  });

  test('councilConfigForProduct surfaces routing', () => {
    const c = councilConfigForProduct({ home, projectDir }, 'ponkoid');
    assert.ok(c);
    assert.deepEqual(c.routing.prd, ['dusan-carpenter', 'eva-consumer']);
  });
});

describe('docs/PERSONAS.md (flywheel persona-journeys format)', () => {
  let dir;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'pc-journeys-'));
    const proj = join(dir, 'bohosluzby');
    mkdirSync(join(proj, 'docs'), { recursive: true });
    writeFileSync(join(proj, 'docs', 'PERSONAS.md'), [
      '# PERSONAS.md — Bohoslužby', '', 'Intro text.', '',
      '## P1 · Marie — "mše hned" (anchor persona)', '', '- **Trigger:** spontaneous', '',
      '## P2 · James — tourist, Sunday mass', '', '- **Constraint:** English', '',
      '## Journey ↔ automation map', '', '| P1 | e2e |', '',
    ].join('\n'));
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  test('each ## P<n> section becomes one persona; other sections are skipped', () => {
    const personas = loadPersonas({ home: join(dir, 'nohome'), projectDir: join(dir, 'bohosluzby') });
    assert.deepEqual(personas.map((p) => p.slug), ['p1-marie', 'p2-james']);
    const marie = personas[0];
    assert.equal(marie.product, 'bohosluzby');
    assert.equal(marie.name, 'Marie');
    assert.equal(marie.source, 'project');
    assert.match(marie.content, /Trigger:\*\* spontaneous/);
    assert.doesNotMatch(marie.content, /James|automation map/);
  });

  test('also reads the "## P1 — Name · role" heading order', () => {
    const [p] = splitJourneys('## P1 — Barefoot Watcher (anchor) · narrow-market monitoring · `e2e`\n\nbody\n');
    assert.equal(p.slug, 'p1-barefoot-watcher-anchor');
    assert.equal(p.name, 'Barefoot Watcher (anchor)');
  });

  test('a docs/personas/council/ directory wins over PERSONAS.md', () => {
    const proj = join(dir, 'bohosluzby');
    mkdirSync(join(proj, 'docs', 'personas', 'council'), { recursive: true });
    writeFileSync(join(proj, 'docs', 'personas', 'council', 'eva.md'), '# Eva — consumer\n');
    const personas = loadPersonas({ home: join(dir, 'nohome'), projectDir: proj });
    assert.deepEqual(personas.map((p) => p.slug), ['eva']);
    rmSync(join(proj, 'docs', 'personas'), { recursive: true, force: true });
  });
});

describe('founder cases', () => {
  test('founder case: PERSONAS.md without a council dir lists 8 bohosluzby personas p1-marie to p8-hana', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pc-fc1-'));
    const proj = join(dir, 'bohosluzby');
    mkdirSync(join(proj, 'docs'), { recursive: true });
    const names = ['Marie', 'James', 'Jana', 'Petr', 'Eva', 'Karel', 'Ondrej', 'Hana'];
    writeFileSync(join(proj, 'docs', 'PERSONAS.md'), '# PERSONAS.md\n\n' +
      names.map((n, i) => `## P${i + 1} · ${n} — role\n\n- **Trigger:** x\n`).join('\n'));
    const personas = loadPersonas({ home: join(dir, 'nohome'), projectDir: proj });
    rmSync(dir, { recursive: true, force: true });
    assert.equal(personas.length, 8);
    assert.equal(personas[0].slug, 'p1-marie');
    assert.equal(personas[7].slug, 'p8-hana');
  });

  test('founder case: the server marks Dusan real and Eva synthetic in the bundled ponkoid example', () => {
    const opts = { home: DEFAULT_HOME, projectDir: null };
    assert.equal(getPersona(opts, 'ponkoid', 'dusan-carpenter').realOrSynthetic, 'real');
    assert.equal(getPersona(opts, 'ponkoid', 'eva-consumer').realOrSynthetic, 'synthetic');
  });
});
