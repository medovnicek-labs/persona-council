# Signature of persona-council

The part of persona-council that could only have come from Pavol. Standard: flywheel
`docs/standards/signature.md`. Drafted 8 Dec 2026 from the code on `main`, the commit history,
`validation/INSIGHT_QUALITY.md`, `validation/CALIBRATION.md`, `mcp/README.md`,
`docs/PERSONAS.md` and the product record. Pavol has not reviewed this file yet.

Five things in persona-council go beyond a prompt that role-plays users. They were built between
May and July 2026, before the signature standard, so they are listed as `live` and pending his
review. Two new moves are proposed below; none of them is built.

## Lineage

| Source | Year | changes: |
|---|---|---|
| The devil's advocate (*advocatus diaboli*), office set up under Sixtus V ([link](https://en.wikipedia.org/wiki/Devil%27s_advocate)) | 1587 | An appointed voice argues against the cause, and someone else decides. A persona may VETO and must say what would lift it; the synthesis names a conflict and hands it to the human without resolving it (`skills/persona-council/SKILL.md`, step 4). |
| Mishnah Sanhedrin 4:2 ([link](https://www.sefaria.org/Mishnah_Sanhedrin.4.2)) | c. 200 | In capital cases the judges give their opinions starting "from the side, where the least significant judges sit", so the junior are not swayed by the great. Proposal 2 applies it to the order and independence of persona verdicts. |
| Karl Popper, *Logik der Forschung* ([link](https://plato.stanford.edu/entries/popper/)) | 1934 | A claim that cannot be shown wrong says little. Every prediction in the ledger carries `falsifiable_by`, and Falsifiability is one of the five audit dimensions. |
| Glenn W. Brier, "Verification of Forecasts Expressed in Terms of Probability" ([link](https://doi.org/10.1175/1520-0493(1950)078%3C0001:VOFEIT%3E2.0.CO;2)) | 1950 | A forecaster is scored on stated probability against outcome. The ledger already records a 0–1 `confidence` per prediction; proposal 1 scores it. |
| Clifford Geertz, "Thick Description" ([link](https://en.wikipedia.org/wiki/Thick_description)) | 1973 | Meaning is read from context, the wink against the twitch. Thickness is the audit dimension that asks how the council built meaning from its inputs. |
| The Delphi method, RAND ([link](https://en.wikipedia.org/wiki/Delphi_method)) | 1950s | Experts answer alone first, then see the others' answers. The source of proposal 2, option B. |

## Refused

- A council that approves everything. The audit reads all-high scores as a flag, and a session under 25 of 50 is discarded (`validation/INSIGHT_QUALITY.md`).
- Tuning a persona until it agrees. Softening a veto because the team wants to ship is a forbidden move (`CALIBRATION.md`).
- Rewriting persona files or deleting ledger and CHANGELOG entries without a person. The audit proposes edits; the ledger is append-only.
- Resolving a trade-off for the owner. The synthesis names it and stops.
- Model calls of its own. The MCP server serves files and prompts; the reasoning runs in the calling session on the user's own model.
- Committing the ledger to this public repo. Entries quote private products, so `ledger/` is git-ignored (commit f3a6f92).

## Signature moves

| Move | What the user sees | From | Metric | Status |
|---|---|---|---|---|
| Veto s podmínkou | Each persona ends with APPROVE, CONDITIONAL or VETO; the last two must state the condition (`record_session` schema in `mcp/server.mjs`) | devil's advocate | sessions recorded (`record_session`) | live, pending review |
| Konflikt pro člověka | The synthesis lists agreement, conflict and concerns only one persona raised, and ends with one decision prompt for the owner | devil's advocate | none | live, pending review |
| Kniha předpovědí | Every session ends by recording falsifiable predictions; outcomes are added as they arrive; `persona_accuracy` gives correct + 0.5 × partial over resolved, per persona (`mcp/lib/ledger.mjs`, commit 9c652ab) | Popper; Brier (in part) | outcomes recorded per prediction | live, pending review |
| Pět rozměrů | The audit scores a session 0–10 on Grounding, Thickness, Falsifiability, Actionability and Adversariality: 40+ ship, 25–39 ship with the weakest named, under 25 discard (commit c6e6d52) | Geertz; Popper | audit composite per session | live, pending review |
| Skutečný, nebo syntetický | Every persona the server lists says whether it is a real person or synthetic, and whether its file carries a `_provenance` block (`detectRealOrSynthetic` in `mcp/lib/store.mjs`, `real_or_synthetic` in `mcp/server.mjs`) | constitution VIII | none | live, pending review |
| Brierovo skóre | See proposal 1 | Brier | `persona_accuracy` | proposed |
| Nejdřív ten nejmenší | See proposal 2 | Mishnah Sanhedrin 4:2; Delphi | verdict diversity per session | proposed |

Metric: the product record has no `kpi_source`. `docs/PERSONAS.md` counts the use: on 7 Dec the
local ledger held four sessions and no recorded outcome.

### Proposal 1: Brierovo skóre (scoring the stated confidence)

`record_session` accepts a `confidence` of 0–1 for each prediction, and `accuracy()` ignores it: a
prediction made at 0.55 and one made at 0.95 count the same when they come true. On 7 Dec the
ledger held four sessions, no outcome and no due date, so there was no score to read. The window
is in the prose of `falsifiable_by` ("in the 28 days after deploy"), where no tool can sort by it.

- **Option A:** keep accuracy as it is. Cost: none.
- **Option B:** `confidence` becomes required, and `persona_accuracy` returns the Brier score per
  persona next to the accuracy. Cost: one schema change, one function, a test with a known score.
- **Option C:** B, plus a `resolve_by` date on each prediction, `list_open_predictions` sorted by
  it, and a reliability table (stated 70% against observed share) once a persona has 10 resolved
  predictions. Cost: B plus a field, a sort and a table in the tool output.
- **Recommendation:** C. Without a due date, predictions stay open and the score stays empty;
  the date is what brings each one back to be checked.

### Proposal 2: Nejdřív ten nejmenší (the least powerful voice first)

In step 3 of the skill, the personas speak in turn inside one response. Each later persona is
written by a model that has just written the earlier ones, so the verdicts are not independent,
and the persona heard first sets the frame.

- **Option A:** leave it. Cost: none.
- **Option B:** each persona's verdict is written alone, as a separate turn or sub-agent that sees
  the artifact and its own persona file only; the synthesis reads them all afterwards. Cost: a
  change to step 3 of the skill and to the `convene-council` prompt; more tokens per session.
- **Option C:** keep one response, and order it the Sanhedrin way: the persona with the least
  power over the product (the synthetic consumer before the expert, the newest before the oldest)
  speaks first. Cost: one ordering rule in `_council.yaml`.
- **Recommendation:** B. Verdicts written apart can disagree for their own reasons, and the
  Adversariality score can be compared before and after on the same artifacts.

## Visual signature

None needed so far: persona-council is markdown, a skill and an MCP server, with no screen of its
own. Its output appears in the calling session and on the owner's review pages, which follow the
flywheel `taste.md`.

## Founder lens

Constitution articles that bind it: VI, VIII.

- VI: frozen judgment is part of the moat, and this repo is where the portfolio's judgment about
  users is written down and checked against outcomes. It is public, from a two-person studio, and
  has no outside adopter yet (product record, 25 Oct 2026).
- VIII: no claim the evidence cannot back. Predictions are falsifiable, findings need two sources
  and a confidence (v0.3.0), and wrong predictions stay in the ledger.

## Decision log

| Date | Options shown | Pavol chose | Note |
|---|---|---|---|
| 2026-05-09 | scorecard: 9 points or 5 dimensions | 5 dimensions, the same day | commits e9060d8, c6e6d52; no review recorded, the reason is in `INSIGHT_QUALITY.md` |
| 2026-06-10 | (his own ask) | MCP server v1 with the prediction ledger | commit 9c652ab |
| 2026-10-25 | gate: soft-launch | KILL → maintain; "lives on as the library the flywheel and council use" | product record |
| 2026-12-07 | (flywheel persona-journeys standard) | evidence first, two sources per finding, phone walk-throughs | v0.3.0, commit 9075807 |
| open | proposals 1 and 2, and review of the five live moves | not yet reviewed | this draft |
