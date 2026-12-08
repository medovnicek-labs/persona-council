# AGENTS.md — persona-council

The build/test/release contract for this repo. An agent should be able to read only this file and
ship correctly. Keep every command copy-pasteable and current. Taste rules that apply to every
flywheel product live in the hub: `flywheel/docs/standards/taste.md`.

> One-liner: Multi-persona critique councils for AI-native product development (a Claude Code skill package).
> Stack: Markdown skills (`skills/`) + a stdio MCP server (`mcp/`, plain Node `.mjs`, no build/typecheck step).
> Repo: `github.com/medovnicek-labs/persona-council`

## Build
The skills are Markdown — nothing to build. The only code is the MCP server:
```bash
cd mcp && npm ci        # installs @modelcontextprotocol/sdk (Node >= 20)
```
Install the skills into Claude Code's discovery layout (symlinks each `skills/<name>/SKILL.md`):
```bash
./setup                 # run from the repo root; idempotent, re-run after git pull
```

## Test (TDD required)
```bash
cd mcp && npm test      # node --test test/*.test.mjs — currently 59 tests, all green
```
There is no typecheck or build gate (the server is plain `.mjs`). CI (`.github/workflows/ci.yml`)
runs `npm ci` + `npm test` in `mcp/` on push and PR. Block only on the test gate.

## Personas
`docs/PERSONAS.md` holds the journeys of the people who run this tool (not the council personas
in `examples/`). A change is buildable only when it names the journey it serves and the step it improves.
`FOUNDER-CASES.md` lists real sessions with known answers; check a change against them before it merges.

## Run / verify a change in the real app
- MCP server: `cd mcp && npm start` (stdio; it will wait for a client). Register it with a session via
  `claude mcp add --scope user personas -- node "$PWD/mcp/server.mjs"`, then exercise the
  `convene-council` / `persona-walkthrough` / `audit-session` prompts and the ledger tools.
- Skills: after `./setup`, open Claude Code in any project and run `/persona-council` or
  `/persona-research`. Personas auto-discover from `<cwd>/docs/personas/council/*.md`.

## Release
No web deploy, no binary. Distribution is `git clone … ~/.claude/skills/persona-council && ./setup`
(see README). "Released" = the change is on `main` with green CI; users update via `git pull` + `./setup`.

## Done means
Green CI (test gate) · change on `main` · README/docs updated if the install or command surface changed
· (outward promotion only after Pavol's sign-off).
