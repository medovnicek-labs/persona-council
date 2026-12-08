// Persona store — discovers and parses persona markdown files.
//
// Sources, in load order (later sources override earlier on product/slug collision):
//   (a) $PERSONA_COUNCIL_HOME/examples/<product>/*.md   (bundled reference personas)
//   (b) $PERSONA_PROJECT_DIR/docs/personas/council/*.md (the invoking project's council)
//
// Parsing is deliberately lenient ("frontmatter-ish"): a persona file may carry
// YAML-style frontmatter (name:, product:), or just a markdown H1 in the canonical
// template form `# <Name> — <one-line role>`. Presence of a `_provenance` block is
// detected but never required — the audit prompt is what complains about it.
//
// All functions are pure over their inputs except the `fs` reads in discovery,
// which take explicit directories so tests can point them at temp dirs.

import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The checkout this server runs from (mcp/lib/ → repo root), so a fresh clone works unset. */
export const DEFAULT_HOME = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');

/** Resolve store configuration from an env-like object (defaults to process.env shape). */
export function resolveConfig(env = {}) {
  return {
    home: env.PERSONA_COUNCIL_HOME || DEFAULT_HOME,
    projectDir: env.PERSONA_PROJECT_DIR || null,
  };
}

/** Slug = filename without the .md extension. */
export function slugify(filename) {
  return basename(filename).replace(/\.md$/i, '');
}

/**
 * Lenient frontmatter parse. Returns { data, body }.
 * Only recognizes a leading `---` fence with simple `key: value` lines.
 * Anything it can't parse is left in the body untouched.
 */
export function parseFrontmatter(markdown) {
  const data = {};
  if (!/^---\s*\r?\n/.test(markdown)) return { data, body: markdown };
  const end = markdown.indexOf('\n---', 3);
  if (end === -1) return { data, body: markdown };
  const block = markdown.slice(markdown.indexOf('\n') + 1, end);
  for (const line of block.split(/\r?\n/)) {
    const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (m) data[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, '');
  }
  const body = markdown.slice(end + 4).replace(/^\s*\r?\n/, '');
  return { data, body };
}

/** Classify Real vs Synthetic from lenient markers in the text. Returns 'real' | 'synthetic' | null. */
export function detectRealOrSynthetic(markdown) {
  const head = markdown.slice(0, 2000);
  const declared = /Real\s*\/\s*Synthetic:?\*{0,2}\s*\**\s*(Real|Synthetic)/i.exec(head);
  if (declared) return declared[1].toLowerCase();
  if (/real\s+(human|person|user)/i.test(head)) return 'real';
  if (/synthetic/i.test(head)) return 'synthetic';
  return null;
}

/**
 * Parse one persona markdown document.
 * context: { slug, product, source, path } — discovery-supplied fallbacks.
 * Returns { slug, name, role, product, realOrSynthetic, hasProvenance, content, source, path }.
 */
export function parsePersona(markdown, context = {}) {
  const { data, body } = parseFrontmatter(markdown);
  let name = data.name || null;
  let role = data.role || null;

  const h1 = /^#\s+(.+)$/m.exec(body);
  if (h1) {
    const heading = h1[1].trim();
    const split = heading.split(/\s+—\s+|\s+--\s+|\s+-\s+/);
    if (!name) name = split[0].trim();
    if (!role && split.length > 1) role = split.slice(1).join(' — ').trim();
  }
  if (!name && context.slug) name = context.slug;

  return {
    slug: context.slug || (name ? name.toLowerCase().replace(/[^a-z0-9]+/g, '-') : null),
    name,
    role,
    product: data.product || context.product || null,
    realOrSynthetic: detectRealOrSynthetic(body),
    hasProvenance: /^#{1,6}\s*_?provenance\b/im.test(body) || /\b_provenance\b/.test(body),
    content: markdown,
    source: context.source || null,
    path: context.path || null,
  };
}

/**
 * Lenient parse of a _council.yaml. No YAML dependency — line-based extraction of
 * the few keys the server cares about: product, description, default_personas.
 */
export function parseCouncilConfig(text) {
  const config = { product: null, description: null, default_personas: [], routing: {} };
  const productMatch = /^product:\s*(.+)$/m.exec(text);
  if (productMatch) config.product = productMatch[1].trim().replace(/^["']|["']$/g, '');

  const lines = text.split(/\r?\n/);
  let mode = null; // 'default_personas' | 'routing' | 'description' | null
  for (const raw of lines) {
    const line = raw.replace(/#.*$/, '').trimEnd();
    if (/^default_personas:\s*$/.test(line)) { mode = 'default_personas'; continue; }
    if (/^routing:\s*$/.test(line)) { mode = 'routing'; continue; }
    if (/^[A-Za-z0-9_-]+:/.test(line.trim()) && !/^\s/.test(raw)) {
      if (!/^(default_personas|routing):/.test(line.trim())) mode = null;
      continue;
    }
    if (mode === 'default_personas') {
      const m = /^\s*-\s*(.+)$/.exec(line);
      if (m) config.default_personas.push(m[1].trim());
    } else if (mode === 'routing') {
      const m = /^\s+([A-Za-z0-9_-]+):\s*\[([^\]]*)\]/.exec(line);
      if (m) {
        config.routing[m[1]] = m[2].split(',').map((s) => s.trim()).filter(Boolean);
      }
    }
  }
  return config;
}

function isDir(p) {
  try { return statSync(p).isDirectory(); } catch { return false; }
}

function personaFilesIn(dir) {
  if (!isDir(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /\.md$/i.test(f) && !f.startsWith('_') && !/^readme\.md$/i.test(f))
    .sort()
    .map((f) => join(dir, f));
}

function councilConfigIn(dir) {
  const p = join(dir, '_council.yaml');
  if (!existsSync(p)) return null;
  try { return parseCouncilConfig(readFileSync(p, 'utf8')); } catch { return null; }
}

/**
 * Discover persona source directories. Returns [{ product, dir, source, config }].
 * source: 'examples' (persona-council home) or 'project' ($PERSONA_PROJECT_DIR).
 */
export function discoverSources({ home, projectDir }) {
  const sources = [];

  const examplesRoot = join(home, 'examples');
  if (isDir(examplesRoot)) {
    for (const entry of readdirSync(examplesRoot).sort()) {
      if (entry.startsWith('_') || entry.startsWith('.')) continue;
      const dir = join(examplesRoot, entry);
      if (!isDir(dir) || personaFilesIn(dir).length === 0) continue;
      const config = councilConfigIn(dir);
      sources.push({ product: (config && config.product) || entry, dir, source: 'examples', config });
    }
  }

  if (projectDir) {
    const dir = join(projectDir, 'docs', 'personas', 'council');
    const journeys = join(projectDir, 'docs', 'PERSONAS.md');
    if (isDir(dir) && personaFilesIn(dir).length > 0) {
      const config = councilConfigIn(dir);
      sources.push({ product: (config && config.product) || basename(projectDir), dir, source: 'project', config });
    } else if (existsSync(journeys)) {
      // Flywheel products keep personas as `## P<n> · Name — role` sections of one file
      // (flywheel docs/standards/persona-journeys.md).
      sources.push({ product: basename(projectDir), file: journeys, source: 'project', config: null });
    }
  }

  return sources;
}

/**
 * Load every persona from every discovered source.
 * Project personas override example personas on the same product/slug key.
 * Returns array of parsed personas (see parsePersona).
 */
/** Split a persona-journeys file into its `## P<n> · Name — role` sections. */
export function splitJourneys(markdown) {
  const out = [];
  for (const section of markdown.split(/^(?=## )/m)) {
    const m = /^##\s+(P\d+)\s*[·:—–.-]\s*([^—·\n]+?)\s*(?:[—·]\s*(.*))?$/m.exec(section);
    if (!m || section.indexOf(m[0]) !== 0) continue;
    const name = m[2].trim();
    out.push({
      slug: `${m[1]}-${name}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/-+$/, ''),
      name,
      role: m[3] ? m[3].trim() : null,
      content: section.trim() + '\n',
    });
  }
  return out;
}

export function loadPersonas({ home, projectDir }) {
  const byKey = new Map();
  for (const src of discoverSources({ home, projectDir })) {
    if (src.file) {
      for (const j of splitJourneys(readFileSync(src.file, 'utf8'))) {
        const persona = parsePersona(j.content, { slug: j.slug, product: src.product, source: src.source, path: src.file });
        byKey.set(`${persona.product}/${persona.slug}`, { ...persona, name: j.name, role: j.role });
      }
      continue;
    }
    for (const file of personaFilesIn(src.dir)) {
      const slug = slugify(file);
      const persona = parsePersona(readFileSync(file, 'utf8'), {
        slug,
        product: src.product,
        source: src.source,
        path: file,
      });
      byKey.set(`${persona.product}/${persona.slug}`, persona);
    }
  }
  return [...byKey.values()];
}

/** Personas for one product. */
export function personasForProduct(opts, product) {
  return loadPersonas(opts).filter((p) => p.product === product);
}

/**
 * Council config for one product, or null. When several sources declare a config
 * for the same product (bundled example + project council), configs are shallow-
 * merged in discovery order: a later (project) source overrides each key it
 * actually sets; empty keys fall back to the earlier source.
 */
export function councilConfigForProduct(opts, product) {
  let merged = null;
  for (const src of discoverSources(opts)) {
    if (src.product !== product || !src.config) continue;
    if (!merged) {
      merged = { ...src.config, routing: { ...src.config.routing } };
      continue;
    }
    if (src.config.description) merged.description = src.config.description;
    if (src.config.default_personas.length > 0) merged.default_personas = src.config.default_personas;
    if (Object.keys(src.config.routing).length > 0) merged.routing = { ...src.config.routing };
  }
  return merged;
}

/**
 * Look up a single persona by product + identifier.
 * Matches slug exactly, then slug case-insensitively, then persona name case-insensitively.
 */
export function getPersona(opts, product, identifier) {
  const personas = personasForProduct(opts, product);
  const id = String(identifier || '').trim();
  return (
    personas.find((p) => p.slug === id) ||
    personas.find((p) => p.slug.toLowerCase() === id.toLowerCase()) ||
    personas.find((p) => (p.name || '').toLowerCase() === id.toLowerCase()) ||
    null
  );
}

/** Distinct product names across all sources. */
export function listProducts(opts) {
  return [...new Set(loadPersonas(opts).map((p) => p.product))].sort();
}
