# PERSONAS.md — persona-council

Personas for the people who run this tool, with concrete journeys, built by the flywheel
recipe (`flywheel/docs/standards/persona-journeys.md`). They are not the council personas
the tool convenes (those live in `examples/<product>/` and in each project's
`docs/personas/council/`). Each one is a trigger, a constraint and a finish line. A change to
the skills or the MCP server names the journey and the step it improves.

**Evidence.** The README, `mcp/README.md`, the flywheel playbook (`flywheel/docs/PLAYBOOK.md`
stage 3: "persona council convened with predictions logged to the ledger") and the portfolio
record (`flywheel/data/products/persona-council.json`: parked in maintain on 2026-10-25, "no
external adopter, no share"). The local ledger (`ledger/`, git-ignored) held four sessions on
2026-12-07 (bohosluzby, council, logika-kviz, medicina) and no recorded outcome. P1 and P4 are
that use. P2 is the README's named daily-use partner (Ponkoid), whose own use is not visible
from this repo. P3 and P5 are what the skills offer; nobody outside the studio is known to
have run them.

**Automation.** `cd mcp && npm test` (CI) runs the store and ledger unit tests and a stdio
JSON-RPC integration test that lists the prompts and tools, reads persona resources, gets
`convene-council` and `audit-session`, and walks the ledger round trip. The reasoning itself
happens in the calling Claude Code session, so every journey's middle step (personas speaking,
the synthesis) is manual and is judged by the audit rubric, not by a test. This is a library:
there is no UI to shoot.

---

## P1 · A flywheel session at a discovery gate (anchor)

A Claude Code session working a product through the flywheel's discovery stage. The playbook
requires a council with predictions logged before the gate.

- **Trigger:** a gate decision (triage → discovery → validation).
- **Constraint:** no API calls (Max subscription only); the council must disagree where the
  personas would, not approve by default.
- **Journey (partial — `server.test.mjs` covers the protocol; the council is manual):**
  1. `personas` MCP registered (`claude mcp add --scope user personas -- node …/mcp/server.mjs`).
  2. Get the `convene-council` prompt with `product` and the artifact (a PRD or a landing
     draft); the prompt inlines each persona file and the anti-sycophancy rules.
  3. Each persona answers in voice with APPROVE, CONDITIONAL or VETO; CONDITIONAL and VETO
     carry a condition; the synthesis names the conflict and does not resolve it.
  4. `record_session` writes the verdicts and falsifiable predictions to
     `ledger/<product>.jsonl`.
- **Done:** the gate decision cites the council, and each prediction has a "falsifiable by"
  line and a date to check.
- **Watch for:** a council that approves everything (the README calls that broken); dates
  are required from the caller, the ledger never stamps its own; product names that try path
  traversal are refused.

## P2 · Ponkoid's two-person studio critiquing a PRD

Medovnicek Labs, building Ponkoid (furniture design). Dušan the carpenter (a real user)
and Eva the consumer (synthetic until three consumer interviews exist) sit in
`examples/ponkoid/` (`_council.yaml`).

- **Trigger:** a new PRD or a mockup before build.
- **Constraint:** two people, no research team; the personas must stay rooted in real
  conversations.
- **Journey (manual — the skill):**
  1. `./setup` links the skills; in the Ponkoid repo run `/persona-council` with the PRD.
  2. Routing in `_council.yaml` skips a persona the artifact does not concern (Eva does not
     review prompt engineering).
  3. Dušan vetoes a spec without the right-side panel dimension; Eva makes it conditional on
     hiding the JSON spec from the consumer screen (README example).
  4. They pick a side of the conflict and change the PRD.
- **Done:** the PRD that goes to build carries the condition each persona set, or a written
  reason for overruling it.
- **Watch for:** the README example and the bundled files must still agree; persona files
  carry a `_provenance` block and a real-or-synthetic marker (`detectRealOrSynthetic` tests).

## P3 · Turning interview notes into persona files

Someone with interview transcripts, support tickets or NPS comments and no persona files
yet.

- **Trigger:** raw user material piling up.
- **Constraint:** every claim in a persona must trace to a source line; no invented users.
- **Journey (manual — `/persona-research`):**
  1. Put transcripts in the project; run `/persona-research`.
  2. Get persona files in the `research/persona-template.md` shape with a `_provenance`
     block, written to `docs/personas/council/`.
  3. Run `/persona-council` on the next artifact with those files.
- **Done:** the council speaks with quotes from their own users.
- **Watch for:** `research/METHODOLOGY.md` and the template stay in step with what
  `parsePersona` reads (heading `# Name — role`, frontmatter wins).

## P4 · A prediction comes due

Weeks after a council, the date in a prediction has passed and real data exists.

- **Trigger:** a release, a probe read or a weekly review (playbook stage 7: "calibration run
  scores council predictions vs reality").
- **Constraint:** outcomes are evidence, not opinion; a wrong persona gets a diff a human
  approves.
- **Journey (e2e — `ledger.test.mjs`, tool round trip in `server.test.mjs`):**
  1. `list_open_predictions` for the product.
  2. `record_outcome` with `true`, `false` or `partial` and the evidence.
  3. `persona_accuracy`: correct = 1, partial = 0.5, wrong = 0, over resolved predictions.
  4. The `audit-session` prompt proposes persona-file edits; a human approves them.
- **Done:** each persona carries an accuracy score from real outcomes.
- **Watch for:** none of the four sessions of 2026-12-07 has an outcome yet, so this journey
  has not run on real data; the ledger is git-ignored, while `mcp/README.md` says it is meant
  to be committed, so the audit trail is one disk.

## P5 · An outside Claude Code user installing it (hypothesis)

A solo builder who read the README and wants a council on their own product.

- **Trigger:** a shared link or a search for "persona" skills.
- **Constraint:** one command to install; their own personas, not Ponkoid's.
- **Journey (manual, on a machine without the repo):**
  1. `git clone --depth 1 … ~/.claude/skills/persona-council && cd … && ./setup`.
  2. Copy `research/persona-template.md` to `docs/personas/council/<name>.md` and fill it.
  3. `/persona-council` on their own artifact.
- **Done:** their council gives a verdict with a condition they act on.
- **Watch for:** `./setup` exits with a re-clone hint when the repo is not under
  `~/.claude/skills/`; the MCP server defaults `PERSONA_COUNCIL_HOME` to
  `/Users/pavol/my-git/persona-council` (`mcp/lib/store.mjs`), so an outside user must set it.

---

## Journey ↔ automation map

| Persona | Journey | Where it runs |
|---------|---------|---------------|
| P1 flywheel gate | convene → verdicts → record_session | `server.test.mjs` (protocol); council manual |
| P2 Ponkoid studio | `/persona-council` on a PRD | manual |
| P3 research to personas | `/persona-research` → council | manual; `store.test.mjs` parses the files |
| P4 prediction due | open predictions → outcome → accuracy → audit | `ledger.test.mjs`, `server.test.mjs` |
| P5 outside installer | clone → setup → own council | manual |

## Gaps

- No outcome recorded on any real prediction; P4 is tested only on fixtures.
- No user outside the studio is known (record, 2026-10-25).
- The real ledger is git-ignored, against `mcp/README.md`.
