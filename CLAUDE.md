## Model Routing
- **Main coding:** Handed off to Codex (`gpt-6.2-sol`) via `scripts/overnight.ps1` and `AGENTS.md`. Do not take over main sprint coding unless explicitly asked.
- **Mandatory diff QA (Sonnet 5.5, read-only):** Invoked via `scripts/qa-diff.ps1` (`--model sonnet --permission-mode plan`). Report Critical/High/Medium/Low findings with `file:line`, concrete failure scenarios, missing tests, and a final `VERDICT:` line.
- **Tough-decision advisor (Opus 5.5, read-only):** Invoked via `scripts/ask-advisor.ps1` (`--model claude-opus-5-5 --permission-mode plan`) for hard architecture, schema, security/IPC, safety interlock, recovery-race, and XR/bundle-budget decisions.
- **Haiku (`scout` subagent):** Keep prompts strictly under 100k tokens (Haiku 5.5 jumps 5x past 100k input tokens, including cache reads). Use only for short `rg` lookups and small file slices; never read `HANDOFF.md`, `src/App.tsx`, `src/engine/StageEngine.ts`, or any >30 KB file whole.

## Git
- Same rule as AGENTS.md for every agent (Codex, Claude, Gemini): push `main` after every round that passes QA. Never bypass hooks or guards, never use `--no-verify`, never rewrite history.
