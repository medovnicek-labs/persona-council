# Changelog

## Unreleased

- MCP server: `PERSONA_COUNCIL_HOME` defaults to the checkout the server runs from, not a fixed path.
- The prediction ledger is kept local (git-ignored); `mcp/README.md` no longer says to commit it.

## v0.3.0 — 2026-12-07

- Reads `docs/PERSONAS.md` (flywheel persona-journeys format): each `## P<n> · Name — role` section is one persona. A `docs/personas/council/` directory still wins.
- Evidence first in every mode: product data and deliberate choices are read before any persona speaks; a finding needs two independent sources, a confidence and its n.
- Hand-off as "How might we" plus a hypothesis with a metric the product already records; clear fixes split from taste calls.
- Walk-throughs run at phone size from the pages real visitors land on, without polluting product analytics.
- Install by symlink so the skill and the MCP server read one checkout.

## v0.1.0 — 2026-05-09

Initial public release.

- `/persona-council` skill: convenes auto-discovered personas from `<cwd>/docs/personas/council/*.md`. Routing rules via `_council.yaml`. Cross-portfolio overlay support.
- `/persona-council audit` mode: validates voice consistency, verdict diversity, specificity, veto traceability, persona drift. Proposes (never silently writes) persona-file edits.
- `/persona-research` skill: turns raw user-research notes into council-ready persona files.
- Research methodology (`research/`): METHODOLOGY, INTERVIEW_GUIDE, SYNTHESIS_TEMPLATE, persona-template.
- Insight quality framework (`validation/`): INSIGHT_QUALITY scorecard, CALIBRATION protocol against real user behavior.
- Portfolio mapping (`docs/PORTFOLIO_MAPPING.md`, `mapping.yaml`): how to share personas across multiple products.
- Examples: Ponkoid's Dušan (real carpenter) + Eva (synthetic consumer) with `_council.yaml`.
- MIT licensed.
