# StageForge Agent Rules (all agents: Codex, Claude, Gemini / Antigravity)

## Model Roles
- **Main coder (`gpt-6.2-sol`, Codex):** Owns all feature implementation, refactors, tests, gates, and local commits.
- **Mandatory diff QA (Claude Sonnet 5.5, read-only):** Run `scripts\qa-diff.ps1 -Base <baseSha> -Label "Sprint N"` on every code sprint.
- **Tough-decision advisors (Claude Opus 5.5 or GPT-6.3 Astra, read-only):** Run `scripts\ask-advisor.ps1 -Advisor auto -QuestionFile <path>` ONLY for hard schema, Electron IPC/CSP, safety interlock, recovery-race, XR/bundle-budget, or 4+ core-file decisions. Skip on straightforward work.

## Token Hygiene (Mandatory)
- **Never read `HANDOFF.md`, `src/App.tsx`, `src/engine/StageEngine.ts`, or any file >30 KB** (including `offlineExport.ts`, `StageDesigner.tsx`, `docs/implementation-plan.md`, `show-v24.schema.json`, `XrShowApp.tsx`) whole. Always locate symbols/sections with `rg -n` and read targeted line ranges.
- Use `scripts\check-sprint.ps1 -Gate fast|wave` instead of raw `npm run gate:*` so passing test logs do not flood context.
- **HANDOFF.md log cap:** Keep Overnight log entries concise (10–15 lines) and keep **at most 5 entries** in `HANDOFF.md`. When appending a 6th entry, move older entries into `docs/archive/handoff-history.md` in the same commit. Never load `docs/archive/handoff-history.md` unless researching a specific regression.

## Non-Negotiables
- **Compatibility:** Keep v1–v24 show files loadable. Released schemas in `src/schemas/` are frozen. Update normalized SHA-256 digests in `tests/f6-lagoon.test.mjs` in the same commit only when edits to `presets.ts`, `demoLooks.ts`, or `StageEngine.ts` are required.
- **Startup bundle budget:** Preserve the +1,536 B `/stageforge/` limit (`scripts\check-sprint.ps1` verifies it automatically); keep new UI, importers, codecs, and render features in lazy chunks.
- **Quest 3S budget:** ≤165 calls and ≤420,000 triangles/eye; gate decorative/heavy geometry off when `xrShowLighting` or WebXR is active.
- **Safety & Desktop security:** Loopback/mocks only; never arm real DMX/laser output. Preserve `stopLiveOutputBeforeStructuralChange`, Electron sandbox/CSP, preload whitelist, and Pitch Viewer read-only boundaries.
- **Desktop Pro freeze & phone scope:** Desktop Pro authoring tools & live-output protocols (DMX, Art-Net, sACN, Laser/ILDA, MVR/GDTF, Stage Designer, Graphical Patch, Show Control, Linked Views, Lux/Measure) are **feature-frozen** — bugfixes and safety maintenance only, no new Pro features. Active development focuses on Watch, Easy Build, sharing, VR, and phone performance/MIDI desk (`Lights` + `APC40` touch desk stay on phone; a phone can't open Pro authoring or I/O (Sprint 133); a screen that shrinks to phone size keeps what was open, and keeps Pro while output is live).
- **Git & process hygiene:** Push `main` after every round that passes QA (the owner always wants work pushed; nothing left only on the PC). Never bypass pre-push hooks or guards, never use `--no-verify`, and never rewrite history. Leave zero stray Vite/Playwright/Electron processes.
