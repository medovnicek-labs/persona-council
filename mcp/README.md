# personas MCP server

A thin stdio MCP server over the persona-council store. It serves **data and prompts only** — it never calls an LLM API. All reasoning (council critique, walkthroughs, audits) runs in the calling Claude Code session, which is exactly the division of labor that keeps the whole loop inside a Claude Max subscription: server = context + capabilities, client session = reasoning.

**The calibration loop is the IP.** Every council or walkthrough session ends by recording **falsifiable predictions** into an append-only ledger. As reality arrives (tickets, telemetry, interviews), outcomes get recorded against those predictions. Contradicted predictions become proposed persona-file diffs (human-approved, per `validation/CALIBRATION.md`), and every persona carries a running accuracy score. Predictions → real outcomes → persona diffs: an instrument whose error rate is measured and falls over time. No commodity synthetic-user product closes this loop per-product.

## Install

```bash
cd mcp && npm install
```

Node >= 20. Single dependency: `@modelcontextprotocol/sdk` (zod arrives transitively with it).

## Register with Claude Code

```bash
claude mcp add --scope user personas -- node "$PWD/mcp/server.mjs"   # run from the repo root
```

User scope makes the council invocable from any project — the prompts surface as slash commands (`/mcp__personas__convene-council`, …) in every Claude Code session.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PERSONA_COUNCIL_HOME` | the checkout `server.mjs` runs from | Persona store root. Personas are discovered from `examples/<product>/*.md`; the ledger lives at `ledger/<product>.jsonl`. |
| `PERSONA_PROJECT_DIR` | unset | Optional invoking-project root. Its `docs/personas/council/*.md` is loaded on top of the bundled examples and **overrides** them on the same product/slug. Set it per registration if you want a project's own council, e.g. `claude mcp add --scope project personas --env PERSONA_PROJECT_DIR=$PWD -- node /path/to/persona-council/mcp/server.mjs`. |

A `_council.yaml` next to the persona files (product name, routing rules) is parsed leniently and folded into the prompts.

## Resources

| URI | Content |
|---|---|
| `persona://index` | JSON listing of every discovered persona (product, slug, name, role, real/synthetic, `_provenance` presence, source). |
| `persona://<product>/<persona-slug>` | Full markdown of one persona file — the council ground truth. |

## Prompts

All prompt bodies are ports of the `skills/persona-council/` protocols, with the anti-sycophancy rules from `validation/INSIGHT_QUALITY.md` baked in (a council that always approves is broken; verdicts are APPROVE / CONDITIONAL / VETO with falsifiable conditions). Every prompt ends by instructing the session to call `record_session` with falsifiable predictions.

| Prompt | Args | Does |
|---|---|---|
| `convene-council` | `product`, `artifact_description` | Inlines the product's persona files and runs the full council protocol: per-persona in-voice critique against their question battery, verdicts, cross-persona synthesis (agreement / named-but-unresolved conflict / unique surfaces), hand-back to the human. |
| `persona-walkthrough` | `product`, `live_url`, `persona`, `jtbd_mission` | One persona operates the live product via the **gstack browse daemon** (not Playwright MCP) on a JTBD-derived mission — screenshot evidence at every state change and on every surprise, friction scored against the persona's own "What confuses them"/"What they distrust" lists, verdict + at least one falsifiable prediction. |
| `audit-session` | `product`, `session_id` | Inlines the ledger entry and persona files, scores the session 0–10 on the 5-dimension MECE scorecard (Grounding, Thickness, Falsifiability, Actionability, Adversariality; composite gate ≥40 ship / 25–39 caveat / <25 discard), runs the drift check, and proposes — never silently applies — persona-file edits. |

## Tools

Thin wrappers over the ledger (`lib/ledger.mjs`). Handlers stamp dates/ids; the lib itself never reads the clock.

| Tool | Args | Does |
|---|---|---|
| `record_session` | `product`, `artifact`, `personas[]`, `predictions[]` (`persona`, `statement`, `falsifiable_by`, `confidence?`, `id?`), `verdicts[]` (`persona`, `verdict`, `condition` — required for CONDITIONAL/VETO), `id?`, `date?` | Appends a session entry to `ledger/<product>.jsonl`. |
| `record_outcome` | `product`, `prediction_id`, `observed`, `correct` (`true` \| `false` \| `"partial"`), `evidence?`, `date?` | Appends a real-world outcome — the calibration half of the loop. |
| `list_open_predictions` | `product` | The pending-calibration queue: predictions with no recorded outcome. |
| `persona_accuracy` | `product?`, `persona?` | Accuracy = (correct + 0.5·partial) / resolved, with per-persona breakdown. Omit both for portfolio-wide. |

## Ledger format

Append-only JSONL at `$PERSONA_COUNCIL_HOME/ledger/<product>.jsonl`, two entry shapes:

```jsonc
{"type":"session","id":"s-2026-06-10-ab12cd34","date":"2026-06-10T10:00:00Z","product":"ponkoid",
 "artifact":"PRD: wardrobe sharing","personas":["dusan-carpenter","eva-consumer"],
 "predictions":[{"id":"s-…-p1","persona":"eva-consumer","statement":"…","falsifiable_by":"drop-off >30% at step 3 within 14 days","confidence":0.7}],
 "verdicts":[{"persona":"eva-consumer","verdict":"CONDITIONAL","condition":"hide the JSON spec from the consumer surface"}]}

{"type":"outcome","prediction_id":"s-…-p1","date":"2026-06-24","observed":"drop-off was 42%","correct":true,"evidence":"PostHog funnel","product":"ponkoid"}
```

The ledger directory is created on first write and is kept local: `ledger/` is git-ignored, because entries quote your products' artifacts, predictions and verdicts, and this package repo is public. For history, back the directory up, or point `PERSONA_COUNCIL_HOME` at a store of your own (a private repo with an `examples/` and a `ledger/` directory) and commit there.

## Development

```bash
npm test     # node --test — unit tests for store + ledger, plus a stdio JSON-RPC integration test
npm start    # run the server on stdio (for manual poking / MCP inspector)
```

## v2 roadmap

- **gbrain mirror** — mirror ledger + accuracy KPIs into gbrain/Supabase so the flywheel console can chart per-persona calibration trends (gbrain is not installed today; v1 stays local JSONL).
- **HTTP transport** — remote Streamable-HTTP deployment with bearer auth (the gbrain Path-4 pattern) for cross-machine access.
- **Vote analytics** — `vote-roadmap` / `prioritize-backlog` prompts collecting in-voice free-text verdicts converted to scores in a separate step (never "rate 1–5"), aggregated across sessions.
- Automated feedback ingestion (`feedback/` inbox → calibrate prompt), embedding-based drift scoring against behavioral anchors, MCP tasks for long walkthroughs.
