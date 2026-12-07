---
name: persona-council
description: Convene a multi-persona critique council for any feature, PRD, prompt, mockup, or shipped output. Auto-discovers personas from the current project's docs/personas/council/ or docs/PERSONAS.md, falls back to bundled examples. Use when the team needs cross-persona pressure-testing, when a stakeholder review feels too friendly and you suspect groupthink, or before declaring a feature done. Includes /persona-council audit mode for insight-quality validation.
---

# Persona Council — Universal

Convenes a council of user/stakeholder personas to critique a piece of work. Each persona reviews from their own perspective and surfaces concerns, blind spots, or contradictions the team would otherwise ship past.

This skill is **portfolio-aware** and **project-agnostic** — it discovers personas from the current project's filesystem. Drop persona files in the right place and the skill picks them up automatically.

## Discovery order

When invoked, the skill loads personas from the **first** of these paths that contains `*.md` files:

1. `<cwd>/docs/personas/council/*.md` — preferred for repo-rooted projects (e.g., Ponkoid)
2. `<cwd>/docs/PERSONAS.md` — the flywheel persona-journeys file; each `## P<n> · Name — role` section is one persona
3. `<cwd>/personas/council/*.md` — alt path for monorepos with different layouts
4. `<cwd>/.persona-council/*.md` — fully opt-in, hides personas from the docs tree
5. The skill's bundled `examples/<product>/` — fallback for first-time users (with a console warning)

No personas at all: build 3–5 from the product's evidence (who arrives, from where, what they do) with `/persona-research`, write them to `docs/PERSONAS.md` marked synthetic, then convene. Do not improvise a council from memory.

## Evidence first (every mode)

- Before any persona speaks, read what the product already knows: its record and `SIGNATURE.md` (what was chosen on purpose), `FOUNDER-CASES.md`, and the last 28 days of events and search data where the project has them (flywheel: `gh workflow run events-export.yml`, `data/aio/gsc/latest.json`, `data/signals/`). Quote numbers with their window and n.
- A deliberate choice is not a defect. Changing a metric, gate or signature move the product chose on purpose is a taste call for the owner, not a clear fix.
- Two sources or it is a lead. A finding counts when two independent sources agree (walk-through + events, events + search, walk-through + founder case). Give each finding a confidence (high/medium/low) and its n.
- Hand-off: per finding a "How might we …?" and a hypothesis — "We believe <change> for <persona> will <outcome>. We'll know when <metric the product already records> moves from <now> to <target> within <days>." No rules for everyone from one person's behaviour.
- Split the list into clear fixes (the product breaks a persona's own journey; the product's session fixes it test-first) and taste calls (2–3 options with a default for the owner).

A `_council.yaml` in the same directory configures the council. See "Council config" below.

## Modes

### Default — convene a council

Invocation: `/persona-council` (with the artifact in the conversation), or proactively when you notice a review needs pressure-testing.

1. **Load personas.** Read every `*.md` in the discovered persona directory. Each persona's `Council role` section is the question battery for this session.

2. **Quote the input verbatim.** Do not paraphrase what the council is reviewing — quote it directly so personas react to the actual artifact, not your summary.

3. **For each persona in turn, IN THEIR VOICE:**
   - Open with one sentence reacting to the input from their perspective.
   - Run their `Council role` questions against the input. Answer each in-character (1–2 sentences each).
   - Issue a verdict: **APPROVE**, **CONDITIONAL** (state the condition), or **VETO** (state what would have to change).

4. **Synthesize across personas:**
   - **Agreement** — what every persona endorses (safe directions).
   - **Conflict** — where personas pull opposite ways. Name the trade-off explicitly. **Do NOT resolve it yourself; flag it for the human.**
   - **Unique surfaces** — concerns only one persona raised (often the most valuable signal).

5. **Hand back to the human** with a one-line decision prompt, e.g. "Council is split on X. Pick a direction and I'll proceed."

### Walk-through mode — one persona on the live product

Invocation: `/persona-council walk <url> <persona>`, or the MCP `persona-walkthrough` prompt.

Headless Playwright chromium at 390×844, touch, cold storage. Leave `navigator.webdriver` as it is so the products' analytics drop the visit. Start where that persona's visitors start (top landing pages and referrers from the product's data, not only the home page). Screenshot every state change and every surprise into `<repo>/.tmp/walks/<product>/`; narrate expectation before each action in the persona's voice; abandon where the persona would. Show the screenshots to the owner on one phone-friendly page, not as file paths.

### Audit mode — validate insight quality

Invocation: `/persona-council audit` (after a recent council session in the same conversation).

Scores the most recent council output on the 5-dimension MECE scorecard from `validation/INSIGHT_QUALITY.md`:

- **Grounding** (inputs) — does each claim trace to a specific input?
- **Thickness** (interpretation) — does the output explain meaning + intent + context, or only behavior?
- **Falsifiability** (epistemic form) — could each insight be proven wrong by a future observation?
- **Actionability** (consequence) — does each finding convert into a named opportunity, JTBD outcome, or experiment?
- **Adversariality** (bias structure) — did the council surface disconfirming evidence and persona disagreement, or collapse to consensus?

Returns:
- 0–10 score per dimension + composite (max 50).
- Specific evidence cited from the session for each score.
- A **proposed list of persona-file edits** if drift was detected (council voiced something contradicting the persona file). The human approves or rejects — the skill never silently rewrites a persona.
- Verdict: ship the synthesis (≥40), use with caveat (25–39), or discard and re-convene (<25).

### Research handoff

This skill does NOT do persona research itself. Use the sibling `/persona-research` skill (in the same repo) to convert raw user-research notes into persona files compatible with this skill's discovery format.

## Council config (`_council.yaml`)

Optional file in the persona directory that configures defaults:

```yaml
# personas/council/_council.yaml
product: ponkoid
description: Consumer + carpenter personas for the Ponkoid wardrobe designer.

# Default council composition. Omit to convene every persona file in this dir.
default_personas:
  - dusan-carpenter
  - eva-consumer

# Optional: artifact-type → persona subset routing.
# Lets you skip irrelevant personas based on what's being reviewed.
routing:
  prd: [dusan-carpenter, eva-consumer]
  prompt: [dusan-carpenter]               # eva won't see raw prompt engineering
  ui-mockup: [eva-consumer]               # dusan only cares about cut lists
  cut-list: [dusan-carpenter]
  marketing-copy: [eva-consumer]

# Optional: cross-portfolio overlay. If set, this skill will additionally
# load personas from <cross_portfolio_path>/<persona-name>.md before the
# project-local ones (the latter override). Useful for personas shared
# across multiple Medovnicek products (e.g., the founder persona).
cross_portfolio_path: ~/my-git/persona-council/examples/_shared
```

Routing rules let you avoid wasting Eva's tokens on a JSON spec she'd never see. The skill picks routing keys from your invocation phrasing — "review this PRD" → `prd`, "review this prompt" → `prompt`, etc. Default if no match: convene `default_personas`.

## Anti-patterns

- **Don't water down their voice.** If Dušan would say "podla toho by som to nespravil," write that — not "this needs improvement."
- **Don't resolve conflicts in the synthesis.** The point of a council is to surface disagreement. If every persona agrees, you weren't pressure-testing — you were rubber-stamping.
- **Don't invoke the council for trivial decisions.** Naming a CSS variable doesn't need it. Use it for input that would meaningfully affect a real persona's experience.
- **Don't run the council against itself** ("should we add a third persona?") — that's a meta-decision for the human.
- **Don't silently update persona files.** When `audit` mode finds drift, it proposes edits. The human approves.

## When to update a persona file

After a real user does something the persona did not predict (positive or negative), update the persona file with the contradicting signal **before** the next council session. The file is a living record, not a write-once artifact. See `validation/CALIBRATION.md` for the protocol.

## Repo

This skill ships from [`medovnicek-labs/persona-council`](https://github.com/medovnicek-labs/persona-council). Install by linking, so the skill and the MCP server read the same checkout:

```bash
ln -s ~/my-git/persona-council/skills/persona-council ~/.claude/skills/persona-council
ln -s ~/my-git/persona-council/skills/persona-research ~/.claude/skills/persona-research
```

`git pull` in the checkout updates both. PRs and forks welcome.
