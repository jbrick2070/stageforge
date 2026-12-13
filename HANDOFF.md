# StageForge handoff: next improvement passes

## Mandatory quality gates

1. Run `scripts/qa-diff.ps1` (Sonnet 5.5) for every code sprint. Follow the current plan review rule.
2. **Frontier review on major decisions.** Get review from Astra, Fable, or Opus before implementing major design, architecture, schema, or sprint plan changes. Record the decision and verified findings.
3. **Final post-code diff.** Include a verified diff for all written and implemented changes from the reviewed base to the candidate SHA. For a candidate left in the working tree, include the full working-tree diff and new files for review. Record the exact candidate and test results.

Implement one sprint with tests, run its software gate, then review the final code and record the evidence. Commit locally only when the task calls for it. For an unattended round, append the results to the Overnight log before handing off to the runner.

**Never push without explicit approval.** Keep runner push guards intact.

## Overnight run

Use `scripts/overnight.ps1` (Codex `gpt-6.2-sol`) on main. Follow the wave table and test policy. Use `scripts/check-sprint.ps1` for gates and Pages, `scripts/ask-advisor.ps1` for difficult decisions (Opus 5.5 or GPT-6.3 Astra), and `scripts/wave-review.ps1` for integrated review. Record decisions and failed probes. Only start self-directed work when explicitly requested. Earlier instructions and logs are in [history](docs/archive/handoff-history.md).

- **Tests stay on this machine.** DMX, OSC and MIDI tests send only to `127.0.0.1`.
- **Hardware steps:** anything needing hardware or a person (a cross-tool check, a real DMX node, a USB interface) becomes a checklist in the docs, not a blocker.
- **Leave the PC tidy:** after each gate, stop any Vite, preview or Electron processes you started.

## Non-negotiables

- **Compatibility.** Keep existing v1–v20 show files loadable. Released schemas are frozen. The writer selects the minimum format version that can represent the authored show.
- **Licences:** MIT, ISC, BSD or Apache-2.0 only. No GPL, LGPL, AGPL or noncommercial code. The roadmap's "Do not bundle" list is binding.
- **Dependencies:**
  - Pin exact versions.
  - `npm run desktop:prepare` regenerates `THIRD_PARTY_NOTICES.txt`; check it lists any new package.
- **Coordinates:**
  - StageForge is Y up, metres, with +Z toward the audience. Yaw is about +Y, with front = (sin yaw, cos yaw).
  - MVR is Z up, millimetres: SF (x, y, z) → MVR (1000x, −1000z, 1000y).
- **Placement:**
  - Fixture placement has one source of truth: `src/data/fixturePlacement.ts` (`placeFixtures`, `mountSlotIndex`).
  - The renderer, DXF export and MVR export all use it, so don't fork the formula.
- **Untrusted input:**
  - Treat every opened file (show JSON, zip, MVR, GDTF, DXF, audio) as hostile.
  - Use size caps and no DTDs.
  - Every failure should be a readable `Error`, never a stray TypeError.
- **Desktop security:**
  - Keep the sandbox and CSP.
  - New IPC goes through the preload whitelist, and main validates every argument and the sender.
- **Clean tree:** no temp files, logs or build output in commits. `desktop/build/`, `dist/` and `test-results/` are ignored.
- **No unilateral changes:** don't change permission settings, CI workflows or the Pages deploy unless the user asks.

## The gate (all must pass)

| Tier | Command | What it runs |
| --- | --- | --- |
| Candidate | `npm run gate:fast` | Unit tests, the TypeScript and Vite production build, and the `@safety` browser cohort on hardware with four workers. |
| Integrated wave | `npm run gate:wave` | Production build, hardware browser coverage in a four-worker pass followed by a one-worker `@serial-perf` pass, then desktop preparation and the Electron suite. |
| Nightly or pre-release | `npm run gate:nightly` | Full SwiftShader browser suite in dev mode, with one worker and one retry. |

Run the card's own browser cases with the candidate gate and include targeted Electron smoke for desktop or preload changes. Run wave verification for integrated waves and high-risk changes such as E2, XR2, PWA, and schema work. Before release, also cover applicable dev-only buffer cases and the packaged app on Windows (`npm run desktop:win`) and macOS (`npm run desktop:mac`). Record retries separately and investigate failures that reproduce on only one adapter or host. Record `git diff --check` and `git status --short` with the final review evidence. Keep physical DMX and laser transmission disabled during tests.

Historical baseline at `78ec7af` recorded 88 unit, 6 desktop and 39 browser tests, all green.

## Backlog (in this order)

### Current plan (owner-authorized re-baseline 2026-12-12): Sprints 40 to 89

**Source.** This plan draws on:
- the owner's decisions of 2026-12-11 and 2026-12-12;
- `main` at `a522824`;
- the [implementation plan and status ledger](docs/implementation-plan.md) and the [Quest checklist](docs/quest-prep-checklist.md);
- the 2026-12-12 repository review and graphics review (GPT-6.3-Astra, read-only);
- the look plan, and the Opus graphics convergence. The last three are kept outside the repo in `C:\Users\jeffr\stageforge-backups-20261211\`.

Where this section disagrees with the previous queue, wave list, test cadence or push instructions, this section wins. **Plan check (2026-12-12):** drafted by GPT-6.3-Astra (ultra), converged by Claude Opus 5.5, checked by the lead session and an advisor consult. Verdict: go. The owner pre-approved it in chat ("I pre approve the re baseline e sprint", "let the schedule run"), so plan mode's approval card was skipped to keep the schedule unattended. Sprints 0 to 24 and the older sections below this one are history.

**Objective.**
- Protect existing work first, then land the owner's graphics upgrades as early as safety allows: "Especially, I want those graphic updates added."
- Fix light and picture before new shapes. New shapes come before the 50 new gear housings and the 60 rebuilt crowd figures.
- Then deliver the rest of the authorized queue with as little repeated testing as is safe.
- Commit locally on main. Push only with explicit owner approval.

**Who runs it.**
- The lead session coordinates Codex and Antigravity on the owner's PC.
- Run one writer. `scripts\overnight.ps1 -Sprints N -Hours 3` accepts one sprint or a comma-separated queue in wave order.
- The lead checks the local result after the runner exits.
- A wave is an integration and review boundary that spans several invocations.

**Current position.**
- Sprints 40 to 45 are done; Sprint 45 is pushed (`a522824`).
- Handoff snapshot (2026-12-12) — Look 1 began at `ae1b784`. Sprint 83 shipped at `d0b30ab`. Sprint 73 is validated through `8e6913a`. Next **74** after confirming the Sprint 73 Pages deployment.
- Sprint 69 builds on `a522824`, which pins full frame rate in the two sprint23 phone CPU checks.
- The `xr2-pwa` first-install flake held Sprint 45's `gate:wave` again; Sprint 70 owns it (finding 28).

#### Waves

Read top to bottom. The numbers are IDs, not an order; pass each one to the runner separately. Allow about three hours per sprint, QA included.

| Wave | `-Sprints` | Work | Show-schema owner | Full gate before push |
|---|---|---|---|---|
| Complete | `40,41,42,43,44,45` | Ledger, release preview, manifests, schema loader, V3, Quest asset report | Shipped through v24 | Closed |
| A | `66,69` | Unsaved work; reliable performance tests and explicit safety coverage | None | 66 and 69 |
| Look 1 | `83,73,74` | Look-sheet tool and neon off; beams, haze, bloom; grounding | None | 74 |
| B | `67,68,70` | Native file transactions; whole-document preservation; PWA install, update and offline media | None | 70 |
| Look 2 | `84,76,85` | Cameras, first views, LED walls; decks, risers, stairs, rails; truss, metal, reflections | None | 85 |
| C | `71,72,46` | Portable assets and MVR; GLB identity and Quest texture memory; compressed GLBs | None | 46 |
| D | `75` | XR budget enforcement, cue fidelity, immersive warning | None | 75 |
| Look 3 | `77,86,89` | Gear housings: loader and moving heads; fixtures and FX; speakers, booth, hoists, scenery | None | 89 |
| Look 4 | `78,87,88` | Crowd figures: contract, 21 costume slots and 13 rebuilds; 26 new characters and the frame-rate check; poses, seating, sky | None | 88 |
| Owner, parallel | — | Quest 3S checklist after Look 4, then packaging when eligible | None | Separate qualification |
| F | `79,80,81` | Recording and export efficiency, video accuracy, OSC and controller integrity | None | 81 |
| G | `51,52` | Custom performers and audience members (needs 78) | 51 | 52 |
| H | `47,48` | D4 custom fields, filtered drawings, overlays | None, uses v20 | 48 |
| I | `49,50` | D6 labels and production templates | 49 only if indispensable | 50 |
| J | `53,54` | G1 and G2 cable graph, routes, diagnostics | 53, covering 53 to 56 | 54 |
| K | `55,56` | G3 schedules and diagrams | None | 56 |
| L | `57,58` | V4 authored venue and seating | 57 | 58 |
| M | `59,60` | V5 sightlines, stairs, ramps, drapes (60 reuses 76's stair builder) | 59 | 60 |
| N | `61,62,63` | A1 and A2: LED geometry, projectors, cameras | 61 | 63 |
| O | `64,65` | A3 browser capture, A4 pixel-map preview | 64 | 65 |
| P (conditional) | `82` | A3 Desktop capture, only after explicit owner permission | None, reuses 64 | 82 |

**Why this order.**
- Findings 1 to 3 (silent loss of unsaved work) go first, as the review found.
- 69 is paired with them because every later wave's push depends on gates that pass or fail for real. Two recent `gate:wave` runs were held by timing noise and a first-install flake.
- Graphics then alternates with the remaining integrity waves. The first visible upgrade lands in round 3 (Sprint 83), not round 9 as in the draft.
- 75 (XR budget enforcement) lands before any new model.
- 78 lands before 51, because 51 validates against the bundled-human contract that 78 changes.

Keep Wave P out of the runner until it is authorized. Its absence never blocks Wave O. If the owner gives permission early, run 82 right after 65.

#### Test policy

This policy replaces the general full-gate wording in the runner prompt, its follow-ups and earlier handoff instructions for this queue.

**While coding**

- Run `npm run typecheck` and the affected unit and browser files. Use the existing Vite unit setup. Checkpoint-commit as needed.
- Run focused experiments before expensive suites. Leave the GPU machine idle during performance measurements.
- Develop regression coverage alongside each fix. Do not run a complete browser sweep to diagnose one failing case.

**Pre-push tier — every ordinary sprint**

1. Run `npm run gate:fast` once on the final candidate. It already runs typecheck, all units including packaging, the production web build, the default bundle guard, four-worker hardware browser `@safety` tests and the one-worker `@safety` / `@serial-perf` intersection. Do not run those steps separately again.
2. Run the sprint’s new, changed and directly affected browser tests outside that cohort, against the production build with `PW_PRODUCTION=1` and `PW_HARDWARE=1`. Use four workers for ordinary cases and one for `@serial-perf`. Exclude already-covered tests.
3. The fast and wave gates automatically check `node scripts/check-safety-inventory.mjs` against [the reviewed safety inventory](docs/receipts/sprint-69-safety.txt). The fast gate covers tagged browser safety cases. For additional browser specs use `--grep-invert '@safety|@serial-perf'` with four workers, then `--grep '@serial-perf' --grep-invert '@safety'` with one. Omit empty cohorts.
4. Run `npm run desktop:prepare:built` once, then `npx playwright test --config=playwright.desktop.config.mjs --workers=1 --grep '@safety'`. Run affected Desktop specs outside this cohort with `--grep-invert '@safety'`. Use only mocks and isolated loopback.
5. Check the actual deployment base last with `npm run build:web -- --base=/stageforge/` followed by `node scripts/check-bundle.mjs dist --expect-base=/stageforge/`. Record both startup deltas. The normal gate checks the default build and cannot substitute for this deployment-base check.
6. Apply the additional schema, asset and rendering checks below whenever applicable.

**Full pre-push tier — wave ends and exceptional risk**

Run `npm run gate:wave` on the final candidate at every full-gate position in the table. It covers the fast tier’s standard steps and both safety cohorts, the entire production hardware browser suite, single-worker performance tests and the complete built Electron suite. Run the separate Pages-base check and any additional acceptance checks that the wave gate does not perform. **Do not run `gate:fast` as well.**

Promote an ordinary sprint to the full tier if its actual diff changes any of the following.

- Physical-output authorization, arming, interlock ownership, flash-governor logic, emergency blackout or hold-release semantics.
- Electron permission boundaries, CSP, preload privileges or external network exposure.
- Service-worker installation, activation, cache ownership or deployment routing.
- Shared schema loading, migration or validation behavior across existing versions, or destructive recovery-store migration.
- Gate selection or test infrastructure in a way that could silently omit required tests.

Routine use of an existing editor, engine, export or schema extension point receives the ordinary tier and its affected tests. Adding a version through Sprint 43’s existing loader requires the complete compatibility matrix below. It does not automatically require two full sweeps within the same wave.

Sprint 66 gets a full gate because it changes the protection of unsaved work across the application, and Sprint 69 because it changes which tests run. Sprint 46 receives full security and Desktop coverage at its wave end.

**What the lighter tier does not check before a push (the live-site risk).** `gate:fast` (see `scripts/run-gate.mjs` `fastSteps`) runs typecheck, unit, build, bundle, the `@safety` browser cohort and the `@safety @serial-perf` intersection. Compared with `gate:wave` (`unifiedShipSteps`: typecheck, unit, build, bundle, browser, perf, desktop), an ordinary push does **not** run the following. Counts below use Playwright discovery at Sprint 69.
- 185 of 509 browser cases are outside the 324 safety cases unless selected as affected. Mixed-purpose cases stay whole to preserve output-off, pre-flight, accessibility and isolation assertions.
- 13 of 25 serial cases are outside the 12 serial safety cases.
- Every Desktop test (32 in `tests/desktop`) except what step 4 runs by hand. `gate:fast` itself never uses `playwright.desktop.config.mjs`.

The Pages workflow (`.github/workflows/pages.yml`) runs only `npm test` (with `STAGEFORGE_CPU_BUDGET_SCALE=4`), typecheck, the Pages-base build and `check-bundle.mjs`. It never runs a browser or Desktop test, and it relaxes CPU budgets 4x. So a frame-time regression, a broken non-safety panel, a visual regression or a Desktop-only break can reach the live site and be caught only at the next wave gate. For graphics sprints, the sprint's named look, render-budget and XR specs are therefore mandatory in step 2.

**Live-site rule** — An ordinary push can deploy a regression in an unrelated browser workflow, a performance-sensitive scene or a Desktop integration that the selected tests did not exercise. The complete sweep may discover it one or two deployments later. The Pages workflow does not run the complete browser suite. The owner accepts that interval in exchange for faster delivery. Safety, bundle and required compatibility checks remain pre-deployment obligations. If a wave gate discovers an already-deployed regression, suspend feature work and prioritize a tested corrective commit or a normal revert commit on `main`. Never rewrite history.

**Failures and retries**

- A failed or inconclusive required check is not green. Keep its trace, raw measurements, input and revision.
- Diagnose the failing test first. Re-run its focused case, then resume the appropriate gate from the earliest invalidated step using, for example, `npm run gate:wave -- --from perf`. `--from` runs that step and every later step.
- Preserve successful evidence only where the subsequent change could not have invalidated it. Rebuild and repeat affected checks after code fixes.
- Never raise a performance threshold, introduce a pass-by-retry rule, silently skip a test or use CI’s relaxed CPU scale on the owner’s machine.
- `gate:ship` is reserved for a release tag. `gate:nightly` is optional diagnostic coverage and does not replace a required gate.

**Reviews**

- Every code sprint receives one Claude Sonnet 5.5 review of the complete sprint diff. Verify each finding against the candidate and add regression coverage for real defects. Allow one targeted re-check for a verified Critical or High fix.
- At the end of each wave, the lead runs one Antigravity review over the integrated diff using `scripts\wave-review.ps1 -Base <commit-before-wave>`, after the runner exits and before the final wave push.
- Resolve real findings and revalidate affected code. Record an unavailable review as pending and have the lead resolve it before declaring the round reviewed.
- No extra routine Codex QA cycle. No second complete gate after a review that caused no code changes.

#### Rules for every sprint

1. **Pickup.** Check the actual `HEAD`, clean `main`, upstream position, completed sprint entries, prerequisites and relevant ledger rows. Record the wave base before its first sprint. If already complete, skip without editing. If a prerequisite is missing, record `BLOCKED` with the exact dependency and continue independent work at the next lead dispatch.
2. **One writer.** One active implementation checkout, one sprint per invocation and no side branches. Read-only research and reviews may proceed independently. Use the owner’s wired-first network rules for cross-machine work.
3. **Stop every round.** Run one sprint per scheduled invocation. Do not start self-directed work. Use the STOP file to interrupt queued rounds.
4. **Commit and push discipline.** The unattended agent never pushes, removes guards, changes the push URL, uses `--no-verify`, tags or rewrites history. Finish QA, commit the implementation and Overnight log locally, and return `DONE` only with a clean tree and green required checks. After the runner exits and restores its guards, the lead checks the final diff, review evidence and unchanged upstream, only with explicit owner approval pushes `main`, verifies the remote SHA and checks the resulting Pages deployment before beginning the next sprint. No partial implementation or failed candidate is pushed.
5. **Safety.** No physical DMX or laser hardware is connected. Never arm real output. Only test doubles, isolated loopback and simulated fixtures may exercise output paths. Preserve arming, flash limits, output interlocks, laser and CO2 holds, emergency blackout and AI-bridge mutual exclusion. Keep Pitch Viewer read-only.
6. **Document integrity.** Validate untrusted data before installation or expensive allocation. Structural mutations execute the synchronous `stopLiveOutputBeforeStructuralChange` barrier, invalidate pre-flight acknowledgements and require fresh authorization. Preserve D2 Undo/Redo, durable references and the previous usable document on rejection.
7. **Schema ownership.** At most one new show-schema version per wave, defined by its first sprint with all later fields needed by that wave. Declare the actual next version, the minimum writer with each feature present, and the lower writer when absent. Allocate versions consecutively from the current registry. Avoid unused bumps. Version bundle assets independently where required.
8. **Compatibility.** Upon every show-schema change, export and cold-reopen a representative show for **every** previous version, initially v1–v24 and subsequently every released successor, plus the new version. Extend `tests/show-schema-loader.test.mjs` to exercise actual serialized writer output, cold readers, lowest-version selection, mixed fields, legacy fixture hashes and applicable bundle/recovery/MVR/Viewer/XR paths. Exercise offline schema availability. A parse-only fixture test is insufficient.
9. **Frozen files.** Released schemas never change. `tests/show-file.test.mjs` retains every published digest. If editing `src/data/presets.ts`, `src/data/demoLooks.ts` or `src/engine/StageEngine.ts` is necessary, update its normalized SHA-256 in `tests/f6-lagoon.test.mjs` in the same commit and log the path, reason, old digest and new digest. Never remove the freeze test. `src/schemas/show-v24.schema.json` remains immutable.
10. **Bundle budget.** Sprint 43 superseded the old 333 B Pages estimate: its [receipt](docs/receipts/sprint-43-schema-loader.md) left about 1,415 B of Studio headroom on `/stageforge/` (non-schema `+121 B` of 1,536 B). Sprints 44 and 45 have since used about 500 B. Measured 2026-12-12 after Sprint 66, `/stageforge/` base: `index.html` non-schema is -59 B against the baseline (**1,595 B left**) and `xr-show.html` +237 B (**1,299 B left**). Measure the Pages base from PowerShell, or with `MSYS_NO_PATHCONV=1`: Git Bash rewrites `/stageforge/` into a Windows path and inflates the figures by 220 to 240 B. `StageEngine` is imported statically by `App.tsx`, so engine, shader and geometry-builder code counts at startup; graphics sprints put new builders and loaders in lazy chunks (`src/engine/stageDetail.ts`, `src/engine/gearModels.ts`). Re-measure at pickup. The current limits remain +1,536 B against [the baseline](docs/receipts/wave-f-bundle-baseline.json), +80,000 B for the separately measured validator and 1,870,000 B for XR startup. Keep UI, importers, model data, codecs and optional render features lazy. Target zero added startup bytes. Recover space through extraction where necessary. Never raise a budget or move a baseline to pass.
11. **Rendering evidence.** From Sprint 83 on, use `node scripts/look-sheet.mjs --sprint N` and its `--compare` flag. Keep pictures in `%LOCALAPPDATA%\stageforge-overnight\look\sprint-N\` and commit only `docs/receipts/look-sprint-N.json`. Each visual sprint captures matching before-and-after pictures using fixed camera, cue, time, seed, resolution and tier. Use Arena Rock bright and dim cues, front row, FOH, side and overhead, plus relevant `z-crowd`, `z-truss`, `z-deck` and Detroit views. Use `stageforgeProbe.redrawAndCapture()` and `measureFrames()` with 60 warmup and 240 measured frames, counterbalanced A/B/B/A comparisons, CPU/GPU p50, p95 and p99, frame rate, calls, triangles and textures. Include feature-off cost, phone checks and disposal evidence.
12. **Quest budget.** At most **165 calls and 420,000 triangles per eye**, with the existing static admission reserve and stricter subordinate budgets preserved. Historical Signal Tower peaks are 149 calls and 415,130 triangles. Detroit peaks are 149 and 416,798. That leaves 4,870 and 3,202 triangles respectively. Every Quest replacement must cost no more than the geometry it replaces. Measure the worst eye in both scenes after each relevant change. Desktop XR results are provisional until the Quest 3S witness. **XR gate:** new models, figures and decorative geometry load only when the engine is not the standalone XR show engine (`xrShowLighting` option, `StageEngine.ts:1275`) and no main-app WebXR session is active. Render tier alone does not protect Quest: `resolveRenderTier` returns `high` without a coarse pointer or small window. Check with `tests/e2e/xr2-show.spec.mjs` and `stageforgeXrShowProbe.xrBudgetPeak()`.
13. **Rights and assets.** The externally built models are incoming assets in `C:\Users\jeffr\stageforge-backups-20261211\model-rebuild\`. The runner may read that folder (`overnight.ps1` allows non-workspace access); each model sprint names the exact files it copies and the records that go with them. Verify delivery, source, redistribution rights, hashes and technical suitability before committing them. Preserve existing attribution and the respectful-crowd rules. Keep source-authoring tools and unused reference geometry out of the deployed application.
14. **Cards.** Read the relevant status row, acceptance criteria, dependency table and implementation gate in `docs/implementation-plan.md`. Update the ledger with dated evidence. Register new Desktop file filters and export suffixes. Deliver the full stated slice with units and a browser spec for UI. A card becomes COMPLETE only when every acceptance criterion is demonstrated.
15. **Review findings.** Findings 1–3 are confirmed. For each finding 4–29, reproduce or verify the relevant code path before changing it. Record confirmed, already fixed, disproved or blocked, with supporting evidence. Fix confirmed findings and add a regression test. Preserve the assigned number in the log.
16. **Scope and logging.** Log `Sprint N`, applicable `Plan card` IDs, review finding numbers, revisions, tests, timings, performance receipts, pending witnesses and deployment outcome. No CI or workflow change without explicit owner approval. No automatic expansion into parked work.

#### Completed baseline

| Sprint | Evidence in the snapshot | Disposition |
|---|---|---|
| 40 | Dated status ledger, V3 audit, D4 audit and A2/A3 overlap audit in `docs/implementation-plan.md` | Complete |
| 41 | `publish-preview-draft` in `.github/workflows/desktop-release.yml`, job-scoped write permission, preview-push condition, checksums, release checklist and workflow tests | Complete |
| 42 | Separate Studio and XR manifests, HTML links, PWA precache, offline spec, `docs/android.md` and `docs/conference-demo.md` | Complete |
| 43 | Per-version schema loaders, asynchronous entry points, offline precache, compatibility tests and the Sprint 43 bundle receipt | Complete |
| 44 | GLB preview and placement, allocation limits, material fallback, Desktop picker, cold bundle reopen, Undo and structural-load exclusion evidence | Complete, V3 closed |
| 45 | `userGlbQuestProfile.ts`, advisory report, Quest profile tests and asset documentation (`439fef8`, `b41f02c`, `5114ec1`, log `55f2684`) | Complete, pushed |

#### Earlier owner requests already on main

| Request | Verified implementation | Remaining work |
|---|---|---|
| Computer audio | `AudioEngine.startSystemAudio`, Studio Computer audio control, `tests/e2e/system-audio.spec.mjs` | Browser sharing and loopback exist. Desktop uses a loopback recording device. Preserve both. |
| Live window or virtual camera on LED wall | `src/data/liveWall.ts`, `App.tsx`, `tests/e2e/live-wall.spec.mjs` | Browser main wall supports window capture and virtual cameras such as OBS. Extend in 64 and conditionally 82. Direct Spout integration is absent and unnecessary for the requested OBS route. |
| Non-APC controller presets and learn | `ApcPerformance.tsx`, `controllerPresets.ts`, APC40 browser tests | On-screen learning, device-local named presets and JSON import/export exist. Verify representative hardware separately. |
| Every APC40 mkII button | `apc40Pack.ts`, `apc40Midi.ts`, `tests/apc40-pack.test.mjs` | 147 logical controls, including 65 additional buttons, are mapped. Physical completeness remains a witness. A "Stop note 92" discrepancy is claimed but was not found in `docs/apc40-deep-house.md` or `src/input/apc40*.ts`; Sprint 81 first locates its source and logs "not found" if there is none. |
| Forward assigned controls to Resolume | `resolumeMidi.ts`, `apc40Midi.ts`, controller UI and browser routing tests | Lights, Resolume, Both and Video page already exist. Preserve the implemented routing and verify its isolation. No new native bridge or forwarding redesign. |

#### Sprint 40: plan-ledger triage (no feature code)
Audit every card in `docs/implementation-plan.md` that is not marked COMPLETE (D4 Slice B, D6, V1, V3, V4, V5, A1 to A5, A7, G1 to G4, E1, E4, P5 multicast, P7) against `main`. Read the code and tests, and update the ledger with an accurate dated status (done, partly done with what is missing, or not started) and the evidence. Check three in detail:
- **V3.** A user GLB import already exists (`src/data/userGlb*.ts`, `tests/v2-builder-glb.test.mjs`, `tests/e2e/v2-builder-glb.spec.mjs`) but the card is not marked complete. Check it against V3's acceptance criteria: a 1 m test cube matches stage scale, survives a v2 bundle export and reopen, moves and undoes; files just above each cap fail before allocation with zero network requests and no partial scene state; unsupported materials fall back visibly; untrusted prop meshes are excluded from structural load calculations by default. List exactly what is missing.
- **D4 Slice B** (custom fields, DXF/MVR layer mapping, colour overlays). The v20 contract already defines bounded custom fields and optional layer parents; check what exists and whether Slice B needs a new schema at all. An older, unmerged attempt is kept under the tag `archive/local-only-20261211` (the `14b` work; it was a branch until 2026-12-12; run `git fetch origin --tags` first); use it only as reference.
- **A2 slice 2** (camera sensor and lens frustums): `src/data/cameraTrack.ts` and `show.cameraShots` (schema v23) already ship a camera track. Record exactly what overlaps so Sprint 63 extends it instead of duplicating it.
Also run `npm run build:web` and `node scripts/check-bundle.mjs` and record the headroom numbers in the ledger.
**Out:** feature code. **Done when:** every open card has a dated, evidence-backed status and the Overnight log has a short "what is left" list.

#### Sprint 41: release preview publish job
`.github/workflows/desktop-release.yml` builds the Windows installers (NSIS and portable) and the macOS installers (DMG and ZIP, arm64 and x64); its preview lane passed on 2026-12-11. It only uploads build artifacts, and its top-level permission is `contents: read`. Add a final job that attaches the installers and a SHA-256 checksum file to a **draft pre-release**. Give only that job `permissions: contents: write`, make it depend on the build jobs, and gate it with `if: github.event_name == 'push' && contains(github.ref_name, '-preview')` so a manual run or a signed-lane tag never creates a release. Use the built-in `GITHUB_TOKEN` and the `gh` CLI, never publish (draft only), and add no third-party action. Leave both build lanes unchanged. Write the smoke checklist in `docs/release-checklist.md`: open the app, open a show, open the desk, play the demo, confirm DMX, Art-Net and sACN output stay interlocked off, quit, reopen a saved show. Including Sprint 41 in `-Sprints` counts as the owner's OK to edit this workflow. Never push or create a tag; the owner does that.
**Done when:** the workflow parses, both build lanes are unchanged apart from the new job and its gate, and the checklist exists.

#### Sprint 42: Studio install manifest, Android doc and demo runbook
`public/manifest.webmanifest` has `id` and `start_url` `./xr-show.html` ("StageForge XR"), so installing from Android opens the XR viewer. Add a Studio manifest with its own distinct `id` (`./index.html`), `start_url` `./` and name "StageForge 3D", and link it from `index.html` (at most about 100 B added to the startup closure). Keep the XR manifest for `xr-show.html`. Add the new manifest to `PUBLIC_FILES` in `scripts/xr2-pwa.mjs` so it is precached, and extend `tests/e2e/xr2-pwa.spec.mjs` to cover offline install of both. Add `docs/android.md` (installing from Chrome; using an APC40 over USB-C with Web MIDI) and `docs/conference-demo.md` (an offline run-through: install, open the demo, what to do if the network or MIDI fails, and the `track.mp3` licence status as written in `docs/assets.md`, without deciding it). Including Sprint 42 in `-Sprints` counts as the owner's OK for the manifest change.

#### Sprint 43: show-schema loader and bundle re-baseline
`src/data/showFile.ts` statically imports all 24 `show-vNN.schema.json` files into one deferred chunk (`showFile-*.js`, 738,506 B), which `scripts/check-bundle.mjs` caps at +80,000 B over `docs/receipts/wave-f-bundle-baseline.json`. Make validation load only what it needs, so a new schema stops growing a shared chunk, then re-baseline `docs/receipts/wave-f-bundle-baseline.json` to the current release with a receipt in `docs/receipts/`. Constraints you must respect: `parseShowFile` is synchronous and is called from `src/App.tsx`, `src/data/showBundle.ts`, `src/viewer/parseViewer.ts`, `src/aiBridge/aiBridgeProtocol.ts` and `src/xr/xrHandoffVerify.ts`; the XR startup closure must not contain any show schema (`tests/xr2-pwa.test.mjs` asserts it), yet the service worker's `xrPrecache` must still include the schema validator closure for offline walks (the same test, and `scripts/check-bundle.mjs`, assert that); every released schema stays byte-identical (`tests/show-file.test.mjs` already pins their hashes, so keep that test as it is); startup bytes stay at +0 B. Stripping annotation keys from the bundled copies saves only about 8%, so do not rely on it.
Begin with a short written design (a Codex `gpt-6-astra` consult, as the team rules allow) naming how the sync callers are kept working, for example a synchronous path for the current schema and a lazily loaded pack for older versions with the open-file call sites made asynchronous. If the design cannot be finished safely in one round, log it BLOCKED with the design and leave the tree untouched; never leave the migration half done. Do not raise a threshold in `scripts/check-bundle.mjs` except the baseline numbers the re-baseline needs. A re-baseline alone is not a fix, because it only moves the cliff.
**Done when:** adding a dummy 100 KB schema file in a scratch test would not raise any startup byte count and would still pass the bundle check (show this in the receipt); every prior show version still opens; the offline XR walk still verifies; `gate:fast` is green.

#### Sprint 44: V3 close-out
Implement only what Sprint 40 found missing for V3, then mark V3 COMPLETE in the ledger once every acceptance criterion is met with test evidence.

#### Sprint 45: Quest asset profile (budgets and import report)
Full brief: `C:\Users\jeffr\stageforge-backups-20261211\briefs\24c-quest-asset-profile.md` (read it first, but where it differs from this paragraph, this paragraph wins). Recommended per-asset tiers, never new hard caps: hero model 12,000 to 25,000 triangles, ordinary prop 1,500 to 6,000, background up to 1,500, one material per mesh, textures 2K / 1K / 512. The scene-level "Quest OK" limits are StageForge's own enforced XR ceilings (`XR_SHOW_MAX_*`, `docs/concert-optics.md`, `docs/quest-prep-checklist.md`): at most 165 draw calls and 420,000 triangles per view (330 and 840,000 across both eyes). Do not use any other budget numbers. The existing hard caps in `src/data/userGlbConstants.ts` (15 MiB per model, 150,000 triangles per model, 400,000 total, 64 MiB decoded textures, 2048 px) stay; every tier fits inside them. Add an import report ("Desktop OK", "Quest OK", "Over the Quest budget: what and by how much") that warns and never blocks. Document a build-time `gltf-transform` recipe in `docs/assets.md`. Lazy-loaded, 0 B at startup.

#### Sprint 66: protect unsaved work and recovery ownership

**Startup size first** — only 914 B of `/stageforge/` startup headroom is left, and this guard lives in `App.tsx`. Move enough existing code that is not needed at first paint into a lazy chunk before adding to startup, and log the bytes recovered and added. Never raise the budget or move the baseline.

**Scope** — Findings **1, 2, 3 and 7**. Introduce one revision-aware replacement guard for Files, examples, drop, New Show and other document replacement paths. Obtain discard consent for the current revision and revalidate immediately before installation. Mark persisted desk changes dirty and schedule their recovery. Distinguish acknowledged writes from requested browser downloads. Make session and take checkpoint removal transactional and conditional on the presented owner, document and revision.

**Also** (logged `qa-82` R1): "Open in viewer" does not watch for edits, so a slow load can enter Pitch Viewer after later edits.

**Done when** — Cancelled opens and downloads retain dirty state, history and recoverable work. A successful acknowledged write clears only its own matching checkpoint. Editing while an open or save is pending invalidates its old consent. Two tabs cannot delete each other’s current or previous recovery slots. BPM, volume and Beat sync edits checkpoint correctly. Automated slow-operation, cancellation, two-tab and reload cases pass. Run the full gate before this first corrective push.

#### Sprint 69: stabilize performance tests and make safety coverage explicit

**Scope** — Finding **29** and the local pre-push test inventory. Build on `a522824`, which already pins full frame rate (`phoneFrameRate: 'full'`) in both sprint23 phone CPU checks with budgets and sample counts unchanged. Share a controlled phone measurement helper between `sprint23-look-output.spec.mjs` and `sprint23-wet-deck.spec.mjs`. Retain 4× throttling, warm both settings, assert tier, pacing, path and sample count, alternate AB/BA order and use the median paired delta. Add identical-setting A/A noise evidence and structural verification of the low-tier wet-deck bypass.

Inventory all required safety tests, including untagged browser and Desktop cases. Add missing `@safety` annotations to existing browser cases where appropriate and document exact focused Desktop selections. Keep the runner’s existing serial unit isolation and shared browser-source preparation. Do not change CI.

**Also** (seen 2026-12-12): `sprint23-look-output.spec.mjs:339` read 0 draw calls from the phone probe with look output off during Sprint 66's `gate:wave`; it passed 6 of 6 alone. Wait for a rendered frame before reading the probe.

**Done when** — Both phone budgets remain **0.20 ms** and **0.30 ms** respectively. Repeated controlled runs produce interpretable raw evidence and flag excessive noise as inconclusive. A deliberately expensive positive control fails. The documented fast-plus-focused selection demonstrably includes every mandatory safety case without duplicate execution. Record timings before and after.

#### Sprint 83: look-sheet tool and automatic neon off

**Scope**
- **New `scripts/look-sheet.mjs`.** It uses Playwright, as the e2e suite does, and is not part of the startup bundle.
  - Start a clean browser profile (so no "Recovered unsaved session" banner), open `?probe`, and fix the setup: Balanced, a 1920x1080 drawing buffer, a fixed particle seed and a fixed show time.
  - Capture each view with `stageforgeProbe.redrawAndCapture()`.
  - Views and cues:
    - Signal Tower in "04 Arena Rock" (stored haze) and in one dim cue with haze 0.
    - From Front of house, Front row, Stage side, PA close-up, Overhead and Wide arena.
    - The close-ups `z-crowd`, `z-deck` and `z-truss`, with their camera poses stored in the script.
    - Detroit Concert Act 1 (Grand Fox Theatre) at its landing view, and a festival wide shot.
  - Compose one labelled PNG in a browser canvas (no new dependency).
  - Run `measureFrames()` per view (60 warmup, 240 measured frames) and write `docs/receipts/look-sprint-N.json` (CPU and GPU p50 and p95, calls, triangles, textures).
  - A `--compare <dir>` flag puts before and after side by side.
  - Pictures live outside the repo, in `%LOCALAPPDATA%\stageforge-overnight\look\sprint-N\`.
- **`src/engine/renderSettings.ts`:** set `lookNeonFrame: false`. Add a one-time migration: stored settings without a new `lookRevision` field drop their stored `lookNeonFrame`. This is needed because `saveRenderSettings` writes every field for Custom profiles (`App.tsx:849,872`). Keep the existing toggle (`DisplaySettingsPopover.tsx:647`).
- **Seed the festival stars** (`geometryBuilders.ts:1841` uses `Math.random()`) with `prng.ts`, so sheets repeat exactly.
- **Capture "before" sheets** for Sprints 73, 74, 84, 76 and 85 at this commit, and keep them.

**Done when**
- One command makes the full sheet, and two runs on one commit match by pixel difference (particles excepted).
- Neon is off for a new profile and for a stored Custom profile from before the change, and the toggle still turns it back on.
- The sheet shows the deck lines, the unsupported side diagonals and the screen frames gone, with the LED content unchanged.
- Startup bytes are logged for both `index.html` and `xr-show.html`.

**Quest cost:** none. At most one fewer draw if the XR path drew neon.

**Tests:** `tests/sprint23-neon-frame.test.mjs` and `tests/e2e/sprint23-neon-frame.spec.mjs` updated to the new default, plus the migration case; `tests/sprint15-graphics.test.mjs`. Light tier.

**Owner taste call:** neon off. Optional variant on the sheet: keep only the deck-front line.

#### Sprint 73: beams, haze and bloom

**Scope:** `src/engine/shaders.ts` and `src/engine/renderSettings.ts` only (`StageEngine.ts` is untouched).
- **`VOLUMETRIC_BEAM_FRAG`:**
  - Weight the beam body by face with `gl_FrontFacing`. The cones are double-sided additive (`StageEngine.ts:7454-7458`), so today each beam counts twice.
  - Set the body's haze floor (`airDensity` `0.022 + 0.978*haze`, `shaders.ts:84`) to 0 at zero haze. Keep a small lens glow.
  - Soften the forward-scatter cap from 4.8 (`shaders.ts:212`) to about 2.5.
  - Widen the edge softening so beams stop reading as solid tubes.
  - Raise the near-eye fade from 0.3-1.0 m to about 0.6-3.0 m, so the front row is not inside white volumes.
- **Bloom:** after the beams, retune `resolveEffectiveLookOutput`. Start at threshold 0.74 to 0.90 and strength 0.72 to 0.50, keep exposure, and choose from the sheet.
- Every value is a named constant.

**Done when**
- Front row in Arena Rock shows individual shafts through their crossings, with readable LED text.
- Haze 0 shows no beam bodies; lenses still glow.
- Dim close-ups keep PA and truss detail.
- 5080 frame time is unchanged or better.
- Blackout, true colour, reduced effects and the flash limiter behave as before.
- The sheet has three columns: before, the chosen setting, and a stronger variant.

**Quest cost:** 0 draws, 0 triangles, slightly less shader work. The XR show uses the same beam shader, so headset beams calm too; the headset checklist judges that.

**Tests:**
- Beam and optics units: `tests/sprint2-fixture-optics.test.mjs`, `tests/sprint3-gobos-and-profiles.test.mjs`, `tests/sprint16-prism.test.mjs`.
- Bloom values in `tests/sprint23-look-output.test.mjs`, `tests/fixtures/demo-synth-golden.json` and `tests/e2e/showcase.spec.mjs`, updated with a logged reason.
- `tests/e2e/sprint2-optics-blackout.spec.mjs` and `tests/e2e/sprint15-graphics.spec.mjs`.

**Owner taste calls:** beam strength; bloom strength.

#### Sprint 74: grounding — beams, shadows and lights land on the real stage

**Scope**
- **Contact shadows** (`src/engine/venueGrounding.ts` `ContactShadowSystem.rebuildFromRig`, lines 383-444). Today the pads are evenly spread guesses, all at `rig.stageHeight`. On Signal Tower that floats the booth's pad about 0.6 m above its 2.25 m console island and the downstage wedges' pads about 1.35 m above the 1.5 m apron. Place pads from `monitorPositions()`, `stageSurfaceHeight()`, the real sub-wall layout, the booth, the floor FX and the platform edges, within the existing capacity.
- **Per-level beam termination.** `beamDeckY` is the highest platform (`StageEngine.ts:6577-6588`), so on Signal Tower the beams end about 1 m above the 1.8 m main deck. Replace the single `uStageDeckBounds`/`uStageDeckY` with a fixed array of up to 6 deck rectangles (largest tops first), fed from `rebuildRig`, and cap the loop at 2 rectangles in the XR show engine.
- **Proxy steering.** Aim the two existing proxy spots at the landing points of the brightest lit fixtures, with hysteresis (`surfaceLighting.ts` and the per-frame proxy code in `StageEngine.ts` around lines 1710-1750 and `updateScene`). Slightly reduce the generic fill.
- **Pinned file:** update the `f6-lagoon` digest for `StageEngine.ts`.

**Done when**
- Beams end on the main deck.
- Wedge and booth shadows sit under the wedges and the booth (z-crowd, Stage side).
- Lit hardware follows the beams in a moving cue.
- 5080 frame time stays within 0.2 ms.
- XR frame-time p95 is recorded before and after.
- Sheet before and after.

**Quest cost:** shader-only, 0 draws, 0 triangles, with the 2-rectangle cap. The XR show keeps its current grounding (contact grounding is a desktop extra).

**Tests:** `tests/e2e/d3-surface-lighting.spec.mjs`; new units for pad layout (Signal Tower and a legacy deck) and for deck-rectangle selection; `f6-lagoon`.

#### Sprint 67: native file transactions and save correctness

**Scope** — Findings **4, 6, 13 and 14**. Carry Sprint 66’s document revision through Electron before native reads begin. Serialize writes by canonical destination and check freshness before atomic replacement. Resolve outstanding import tokens safely before Viewer isolation takes effect. Validate serialized UTF-8 sizes consistently for plain and loose JSON and bundle metadata. Compact JSON when it fits within the reader limit.

**Done when** — A deliberately delayed older save cannot overwrite the newer file. Editing during native Open or Recent Files preserves the edit. Pending relink followed by Viewer entry and exit cannot strand Save or Save As. Boundary-sized documents reopen and oversized output fails visibly without clearing dirty state. Electron file-menu and browser regressions pass.

#### Sprint 68: preserve complete documents across Concert, Viewer and show changes

**Scope** — Findings **5, 8 and 9**. Suspend and restore the entire authored document and its asset leases during Detroit Concert and Pitch Viewer. Flush the editor checkpoint before suspension, retain close protection and isolate media bindings by document identity.

**Also** (logged `qa-82` R2 and R3): a slow show load can replace a take recording started while it loaded, and a take save can record the previous LED wall media.

**Done when** — A custom bundled show returns from Concert with crowd, interchange, cue references, attachments and media intact. Immediate Viewer entry and window close preserve recoverability. Two unrelated shows using `intro.mp4` cannot silently reuse or export each other’s bytes. Save and cold-reopen demonstrate document equality. Output remains disarmed.

#### Sprint 70: reliable PWA installation, updates and offline media

**Scope** — Findings **28, 18 and 19**. Diagnose first-install failure in `register.ts`, `sw.ts` and `xr2-pwa.spec.mjs`. Observe registration exceptions, installer state, controller changes and failed precache URLs from before navigation. Log requests at both start and completion. Give the two independent cold installs separate deadlines. Check the current controller immediately, then wait on lifecycle events. Reacquire a failed registration with bounded recovery while respecting the kill switch.

Protect old running editors’ immutable lazy assets through a controlled update transition. Bound concert audio downloads while streaming and verify shipped byte sizes and hashes before publishing offline readiness.

**Also** (logged `qa-88` R1 and R2): a request still open when the test fails is missing from `[PWA_REQUESTS]`, and a file error is listed twice. The first-install flake also held Sprint 45's `gate:wave` on 2026-12-12 (no worker registered; the file passed 18 of 18 alone).

**Done when** — Cold Studio and XR installations acquire their controllers without reload tricks. Injected fetch and cache failures recover or fail promptly with useful diagnostics. An old open editor can load a previously unused lazy panel offline after an update without losing work. Obsolete assets are eventually released. HTML masquerading as MP3, truncation and oversized responses never produce Offline Ready. Run the full gate.

#### Sprint 84: cameras, first views and LED walls

**Scope**
- **Overhead** (`StageEngine.setCameraPreset`, the `'overhead'` case). Arena, warehouse and festival have no `room`, so the camera sits at (0.5, 22, 20) above the 15.8 m roof steel. Capping it at `roofY - 0.6` is not enough, because Signal Tower's trusses reach 14.6 m. Place the eye below the lowest roof steel and above the highest truss trim, framed with `fitAuthoredFoh`'s bounds so the whole deck shows. Check theatre and club against their trusses too.
- **Detroit Concert Act 1 first view** (Grand Fox Theatre, `concertSetlist.ts:62`; `venue2` sheet). The stage fills about a fifth of the frame width, the house is black, and the phone lights are the brightest thing in frame.
  - Start from the theatre `foh` branch (`StageEngine.ts:5504-5514`) and the concert landing pick (`concertSetlist.ts:473`), and frame the stage at 60-70% of the frame width.
  - Lift the theatre house level slightly.
  - Shrink and dim the phone points.
- **LED** (`shaders.ts` `LED_WALL_FRAG`):
  - Darken the mode 6 typography background.
  - Mode 0 (the receding portals and the louver banks) gets a soft lit background and glow, so it reads as video, not line art. These lines are most of the "drawing" look in dim cues; neon off does not remove them.
  - Add a small, stable brightness variation per cabinet.
  - Lower `DESKTOP_LED_HDR_EMISSIVE_GAIN` (`surfaceLighting.ts:5`) from 1.6 to about 1.25.
- **Tour text:** remove the `strokeRect` border (`StageEngine.ts:5611-5614`; today it makes a double frame with the screen). Give the wings a different line or the secondary content, not a repeat.
- **Pinned file:** update the `f6-lagoon` digest.

**Done when**
- Overhead shows the whole deck with no roof beam across it.
- Detroit Act 1's stage is at least about 3x larger in frame.
- Dim-cue portals read as filled video.
- No double borders.
- A first-time visitor's Signal Tower front-of-house view (`activeCamera` `'foh'`) shows the LED text cleanly.
- Sheet before and after.

**Quest cost:** 0 draws, 0 triangles. The LED shader change also applies in XR, at the same order of shader cost.

**Tests:** `tests/e2e/led-cabinets.spec.mjs`, `tests/e2e/sprint17-led-response.spec.mjs`, `tests/e2e/b5-detroit-showcase.spec.mjs`; a new unit that the overhead eye is below `roofY` and above the highest truss in every venue; `f6-lagoon`.

**Owner taste calls:** LED brightness; overhead angle; how bright the theatre house is.

#### Sprint 76: decks, risers, stairs and rails, drawn by code

**Scope.** The stage structure stays procedural, because people pick any stage size. The Meshy renders in `C:\Users\jeffr\stageforge-backups-20261211\model-rebuild\props\prop-{riser,stairs,rail,base}\out\*.png` are visual references only; no file from there is committed.
- **Lazy chunk.** Decorative builders go in a new lazy module, `src/engine/stageDetail.ts`, because `StageEngine` is in the startup closure, which has about 914 B of headroom left. It loads after the first frame. The deck rebuilds once when it arrives; until then today's deck stands in.
- **Deck detail** (`buildPlatformDeck`). Today a deck is bare tops plus `fixtureBody` fascia (`geometryBuilders.ts:319`).
  - Add an aluminium edge frame on every exposed edge.
  - Replace the flat fascia with a pleated black skirt, using velvet shading from `scenicFabrics.ts` on desktop.
  - Give the tops a 1 x 2 m panel seam pattern and scuffed roughness through the existing deck material path.
  - These parts get export role `preview`.
- **New `buildDeckAccess(rig, mats)`:** stairs with stringers, treads and both handrails, plus guard rails on open upstage and side edges above 1 m.
  - Placement: one stair at each downstage-side corner of the lowest floor-touching deck, and one between touching levels that differ by more than 0.4 m.
  - Risers about 0.18 m.
  - Export role `stage`.
  - Replace the legacy four-block stairs (`StageEngine.ts:6647-6655`) with one call.
  - Platform decks, Signal Tower's included, have no stairs today.
- **Speed:** keep live drag rebuilds fast (`StageEngine.ts:6400` rebuilds the deck on every drag).
- **Pinned file:** update the `f6-lagoon` digest.
- **Hand-off:** Sprint 60 later makes user-authored stairs on `buildDeckAccess`.

**Done when**
- Signal Tower and a legacy-deck preset show framed, skirted decks with stairs and rails.
- Decks from 2 x 1 m to 40 x 20 m, at heights from 0.2 to 3 m, get stairs that reach the floor, with no gaps or floating treads.
- A 40-platform drag rebuild stays under 4 ms.
- **MVR round trip:** export, re-import, and get the same platform set with no new unmatched-object findings. If that cannot hold, give generated access parts a role that MVR export skips.
- GLB and DXF exports open.
- Sheet before and after (z-crowd, Stage side, FOH).

**Quest cost:** the XR show engine keeps today's deck and stairs; check with `xr2-show.spec.mjs` `xrBudgetPeak()`.

**Tests:** `tests/v2-builder-glb.test.mjs`, the MVR export and import tests, `tests/e2e/sprint18-deck-sheen.spec.mjs`, Stage Designer specs; a new unit for stair placement and step counts across sizes; `f6-lagoon`.

**Owner taste call:** pleated skirt or exposed legs and bracing. Both go on one sheet; ship the skirt.

#### Sprint 85: truss joints, corner blocks, tower bases, brushed metal and reflections

**Scope.** Meshy references (pictures only): `prop-{truss,corner,base}\out\*.png`. Do not instance the truss module.

Truss detail goes in `stageDetail.ts`, applied from `buildTrussGeometry`, `buildTrussPath` and the festival towers:
- Spigot couplers at path and circle section joints.
- A real corner block instead of the chevron hub box (`geometryBuilders.ts:546-548`) and at path corners.
- End plates with bolts.
- **Festival towers** (`geometryBuilders.ts:1818-1819` scale a box truss by 1.7 on two axes, making the tubes 1.7x thick and oval): build them at the right profile size, and add base plates with outriggers.
- Brushed-metal grain along the tubes, reusing the brushed band in `hardwareMaterials.ts`.
- Reuse the `chrome`, `darkSteel` and `aluminumTruss` materials, so `batchHardware` adds no draws.

Reflections (`src/engine/wetDeck.ts` `stageEnvironmentPlan`, `buildStageEnvironment`): replace the five neutral cards with a venue-shaped plan (dark ceiling, bright rig strips at truss height, dim walls). Keep one PMREM at today's size.

**Done when**
- z-truss and the festival wide shot show couplers, corner blocks, true-diameter festival chords and base plates.
- Metal and the wet deck show rig strips.
- Desktop draws are unchanged and the triangle increase is logged.
- Sheet before and after.

**Quest cost:** the XR show engine builds today's truss; 0 change.

**Tests:** `tests/truss-mounts.test.mjs` (mounts and hoist anchors unchanged), `tests/render-budget-bank.test.mjs` (the festival count changes only with a logged reason; arena stays at 1,768), `tests/e2e/sprint23-wet-deck.spec.mjs`.

#### Sprint 71: preserve attached assets and reconcile MVR imports

**Scope** — Findings **10, 12 and 23**. Preserve trajectory and other required assets owned by retained document layers when replacing rigs or interchange data. Independently verify required document references before serialization. Compare supported MVR UUIDs in both directions and require review of unsupported external additions. Harden GDTF optics extraction with unique canonical description selection, bounded entry counts and aggregate expanded-byte limits before inflation.

**Done when** — A drone show survives rig and MVR imports and a clean-profile bundle reopen. Added external trusses and screens are preserved or explicitly presented for review. Duplicate or over-budget descriptions fail before inflation and leave the current show unchanged. Valid existing MVR and GDTF fixtures remain compatible.

#### Sprint 72: content-addressed GLBs and Quest texture admission

**Scope** — Findings **11, 22 and 24**. Make model replacement update the digest, asset identity, bounds, dimensions and all placements atomically, or disable generic replacement for these models until that operation is safe. Preserve exact-digest relinking. Deduplicate bundle bytes before getter access and bound cache concurrency. Reserve decoded XR texture memory by unique digest before expensive work, in deterministic stage order.

**Also** (logged `qa-85` R1 to R4 and `qa-89` R1 and R2): stale healthy or cross-show model notices, a short `buffers[0]` accepted, status recomputed on every render, a cancelled preview leaving a GLB looking available, and tier labels shown for a picked role. Reports are in `%LOCALAPPDATA%\stageforge-overnight\codex-inbox\`.

**Done when** — Replaced models reopen correctly in an empty browser profile and standalone XR. Repeated aliases do not multiply full model copies or writes. The aggregate 64 MiB decoded texture limit includes deferred XR mounts, with deterministic shared placeholders for overflow. Invalid replacements preserve the old model.

#### Sprint 46: Quest codecs (KTX2 and Meshopt) in user GLBs
Support `KHR_texture_basisu` and `EXT_meshopt_compression` in user GLBs through three's `KTX2Loader` and `MeshoptDecoder`, behind the existing limits and before any GPU allocation, lazy-loaded, with the decoders bundled locally (zero network fetches, never a CDN), `scripts/check-bundle.mjs` still passing, licences MIT, ISC, BSD or Apache-2.0 and listed in `THIRD_PARTY_NOTICES.md`. The web app has no CSP, so it works there. The desktop CSP in `desktop/protocol.cjs` has `script-src 'self'` without `'wasm-unsafe-eval'`, which the WebAssembly decoders need. **The owner approved this change in chat on 2026-12-11, for this sprint only:** add exactly the token `'wasm-unsafe-eval'` to `script-src` in `desktop/protocol.cjs` and nothing else. Never add `'unsafe-eval'`, `'unsafe-inline'` for scripts, a remote origin or a CDN, and leave every other directive as it is. Add a test that the served CSP equals the exact expected string and that `script-src` has no other token, run the packaged desktop smoke (the Electron suite in the wave gate), confirm a compressed GLB imports on Desktop with zero network requests, and record the old and new CSP strings in the Overnight log. This is a security change: Sprint 46 also runs `gate:fast`.

#### Sprint 75: XR budget enforcement, cue fidelity and explicit warning

**Scope** — Findings **17 and 25**. Clear interrupted fades on snap cues and advance delayed events using their elapsed offset. Evaluate base-venue admission even with no imported models. Correct sustained triangle-only overload handling with and without confetti. Preserve hysteresis, the existing static reserve and deterministic fallback.

The standalone XR landing page currently shows a limiter badge. Add a conspicuous flashing-light, photosensitivity, motion and simulated-laser warning before immersive entry, consistent with Studio. Immersive entry already needs one trusted click (`tests/e2e/xr2-show.spec.mjs`, "starts immersive VR from one trusted click"); keep that and put the warning before it, so the confirming click is the trusted gesture that calls `requestSession`.

**Done when** — Linear playback and seeking agree for interrupted and delayed fades. Boundary tests cover 165/166 calls and 420,000/420,001 triangles per eye, base-only scenes, overload recovery and the final fallback. Stock showcase scenes remain usable within budget. Cold starts, deep links, offline launches, handoffs and resumes cannot enter immersive VR past the warning automatically. Cancellation is safe. Run the full gate.

#### Sprint 77: gear housings 1 — loader and moving heads

**Models taken in.** The runner reads the model folder directly; `overnight.ps1` allows non-workspace access. Let `SRC` = `C:\Users\jeffr\stageforge-backups-20261211\model-rebuild`. Copy these 14 GLBs, unchanged, into `public/models/gear/`:
- `SRC\props\prop-fx-head-{bmfl,macultra,megapointe,perseo,sharpy,t1,wash19,wash7}\out\prop-fx-head-*.glb` (8)
- `SRC\props\prop-fx-yoke-{round,slim,straight}\out\*.glb` (3)
- `SRC\props\prop-fx-base-small\out\prop-fx-base-small.glb`
- `SRC\props\prop-head\out\prop-head.glb`
- `SRC\props\prop-head-base\out\prop-head-base.glb`

**Records that go with them:**
- `assets-src/gear/provenance.json`: the matching `prop-*` entries from `SRC\provenance.json` (Meshy task ids, source-picture SHA-256, prompts), plus each committed file's SHA-256.
- `assets-src/gear/fixtures-real.json`: a copy of `SRC\fixtures-real.json`, used for true sizes.
- One row per file in `docs/assets.md`: made with Meshy 7.5 image-to-3D; licence CC0-1.0, the same as the figures (owner, 2026-12-11); record it and continue unless the owner says otherwise; the Meshy AI label kept.
- Check that each texture still carries the Meshy XMP label (`SRC\props\prop-*\label.xmp` is the reference).
- Do not copy the `.png` check pictures, `input.png` or the raw models.

**Scope**
- New lazy module `src/engine/gearModels.ts` (dynamic import, 0 B at startup). It:
  - loads and validates each GLB: one mesh, one material, triangles at or below the `finish-props.sh` table (head 1,400, wash19 2,200, wash7 1,600, yokes 300 to 600, bases 600 to 900);
  - scales each to the `fixtureModels.ts` spec size;
  - hands base, yoke and head housings to `FixtureModelCache`.
- Engine lenses, lamps, zoom lens, beam origins and pivots stay exactly as they are; batching stays in the existing compound batches (`renderBatcher.ts`).
- Fall back to the procedural housing when a file is missing, loading or invalid, or when the XR gate applies.
- **Exports keep the procedural housings**, so no Meshy textures go into user files and export goldens stay unchanged.

**Done when**
- Signal Tower and Arena show the new heads.
- A unit test proves identical lens and pivot positions for each moving fixture before and after.
- GLB and MVR exports are byte-identical with the models loaded and not loaded.
- 5080 frame time and draws are logged. The lead measures the 4060 between rounds; this never holds the queue. If the draw increase is over 16 on Signal Tower, file a texture-atlas follow-up (atlas packing needs Blender on the Mac).
- The XR show never requests `/models/gear/`, checked in the network log, and the files are not in the XR precache.
- Sheet: Stage side, z-truss, and one close-up of each head.

**Quest cost:** 0 (XR gate).

**Tests:** `tests/render-budget-bank.test.mjs`, `tests/e2e/render-budget.spec.mjs`, `tests/sprint2-fixture-optics.test.mjs`, `tests/e2e/xr2-show.spec.mjs`, `tests/xr2-pwa.test.mjs`; a new `tests/gear-models.test.mjs` covering validation, scale, fallback, lens and pivot parity, and export parity.

#### Sprint 86: gear housings 2 — fixed fixtures, effects and lens counts

**Models taken in** (into `public/models/gear/`, with records as in Sprint 77). These 23 files:
- `SRC\props\prop-fx-{atme,atomic,bar-base,bar-head,co2,jdc1,laser-big,laser-club,molefay,par-can,par-source,strike4,theone,unique,viper,zr45}\out\*.glb` (16)
- `SRC\props\prop-{blinder,par,strobe,laser,co2-jet,fogger,hazer}\out\*.glb` (7)

**Scope**
- Map each file to its catalogue entries and body family through a table in `gearModels.ts`, scaled from `assets-src/gear/fixtures-real.json`.
- Keep the procedural lenses, strips and cells.
- Fix in `fixtureModels.ts`:
  - Spiider and Aura XB get 19 lenses in a honeycomb.
  - LEDBeam 150, Rogue R1 and Aura XIP get 7.
  - Molefay is maroon with a chrome yoke.

**Done when**
- z-crowd, the floor FX and the side views show the housings.
- Lens counts are right.
- Frame time is logged.
- The XR show is unchanged.
- Sheet before and after.

**Quest cost:** 0 (XR gate).

**Tests:** as Sprint 77, plus the multi-cell face units and `tests/e2e/p4-fixture-preview.spec.mjs`.

#### Sprint 89: gear housings 3 — speakers, booth, hoists, barricade and scenery

**Models taken in** (into `public/models/gear/`, with records as in Sprint 77). These 13 files:
- `SRC\props\prop-{line-array,subwoofer,wedge,dj-booth,hoist,barricade,arch,foil-star,marquee,tentacle}\out\*.glb` (10)
- `SRC\props\prop-{castle,spire,fountain}\out\*.glb` (3), taken only if a matching object already exists in the app (for example in the Lagoon spectacle). Otherwise log them as parked; do not add a new prop kind, because that needs a schema.

This completes the 50 housings (28 `prop-fx-*` and 22 generic). `prop-{truss,riser,stairs,rail,corner,base}` are references only and are not copied. `prop-{flame,drone,projector,camera}` are not queued.

**Scope**
- Line arrays and subs keep each profile's cabinet sizes (`SPEAKER_PROFILES`).
- The hoist keeps its chain mesh and anchor.
- The barricade keeps the `AUDIENCE_FRONT_RAILS` height and offset.
- Props keep their `StagePropKind` (`tentacle`, `star`, `arch`, `marquee`) footprints.

**Done when**
- PA close-up, FOH and the front of the stage show the housings.
- Load calculations, plot and exports are unchanged.
- Frame time is logged.
- The XR show is unchanged.
- Sheet before and after.

**Quest cost:** 0 (XR gate).

**Tests:** as Sprint 77, plus the rig-load and plot-plan units and `tests/e2e/b5-detroit-showcase.spec.mjs`.

#### Sprint 78: crowd figures 1 — contract, 21 costume slots and 13 ordinary-people rebuilds

**How the 60 map to the app.** The mapping comes from `SRC\rebuild-plan.md`; `SRC` is `C:\Users\jeffr\stageforge-backups-20261211\model-rebuild`. The runner reads that folder directly (`overnight.ps1` allows non-workspace access).
- The app has 16 ordinary people and 21 costume slots.
- The 60 rebuilt figures are 21 costume slots and 39 crowd figures.
- Of the 39 crowd figures, 13 rebuild existing ordinary people: the 12 `w-<slot>` figures, plus `windbreaker`.
- The other 26 are new characters (Sprint 87).
- `cropped-jacket`, `denim` and `hearing-aid` have no rebuild and stay as they are.
- `grey-bob`, `head-wrap` and `wide-leg` (no `w-` prefix) are second builds of the same three people as `w-grey-bob`, `w-head-wrap` and `w-wide-leg` (same prompt text). Sprint 87 adds them as extra characters, `grey-bob-2`, `head-wrap-2` and `wide-leg-2`, so all 60 go in (owner decision).

**Models taken in.**
- Copy each figure's four files, `SRC\roster\<id>\small\<id>-{relaxed,attentive}-{near,far}.glb`, into `public/models/humans/`, renamed to the app's existing file pattern (`<characterId>-<pose>-<lod>.glb`) for the target characterId. Replace the old files with the same names.
- **Costume slots (21).** Five map to `costume-stageforge-<name>-v1`: m-alien to `alien`, m-fox to `fox`, m-moth to `moth`, m-robot to `robot`, m-ticket-taker to `ticket-taker`. The other 16 map to `costume-stageforge-steamboat-1928-` plus:

  | Figure | Slot suffix |
  |---|---|
  | m-cat | `galley-cat` |
  | m-cow | `cow-thin` |
  | m-cow-round | `cow-round` |
  | m-dock-bird | `dock-bird-upright` |
  | m-dock-bird-leaning | `dock-bird-leaning` |
  | m-duck | `waterfowl` |
  | m-goat | `goat` |
  | m-minnie | `minnie` |
  | m-minnie-ukulele | `minnie-with-ukulele` |
  | m-mouse-bare | `mickey-bare` |
  | m-mouse-capped | `mickey-capped` |
  | m-parrot | `parrot` |
  | m-pete | `pete` |
  | m-piglet | `piglet-light` |
  | m-piglet-dark | `piglet-dark` |
  | m-sow | `sow` |

- **Ordinary people (13).** These figures map to these characterIds:

  | Figure | characterId |
  |---|---|
  | w-button-up | `button-up` |
  | w-cargo | `cargo` |
  | w-dastar | `dastar` |
  | w-flannel | `flannel` |
  | w-grey-bob | `grey-bob` |
  | w-head-wrap | `head-wrap` |
  | w-hijab | `hijab` |
  | w-kippah | `kippah` |
  | w-kurta | `kurta` |
  | w-sweater | `sweater` |
  | w-undercut | `undercut` |
  | w-wide-leg | `wide-leg` |
  | windbreaker | `windbreaker` |

- Regenerate `public/models/crowd-thumbnails/<characterId>.webp` for these 13 from `SRC\roster\<id>\still.png`, at the existing thumbnail size, using a browser canvas if the repo has no converter.
- Do not copy `rigged.glb`, `sparkle\`, or `answer.txt`.

**Records**
- One manifest row per variant, with the existing `license: CC0-1.0` and `sha256` fields.
- `docs/assets.md` rows: Meshy task id, source-picture SHA-256 and prompt, from `SRC\provenance.json` and `SRC\roster\<id>\prompt.txt`.
- The derived-figure notes from `SRC\rebuild-plan.md`:
  - m-minnie comes from pilot minnie01-75, and m-pete from pete01-t25.
  - m-minnie-ukulele, m-dock-bird-leaning and m-piglet-dark are derived.
  - m-mouse-capped and m-mouse-bare are modelled by hand in `mouse.py`, with no AI mesh.
- The note that CC0 gives no trademark rights in the 1928 characters.
- The Meshy XMP label kept in every texture.
- Copy `SRC\finish.py` and `SRC\shrink.py` to `assets-src/humans/`.

**Scope**
- `src/data/detailedCrowdModels.ts` and `scripts/verify-humans.mjs` change together:
  - Accept a Meshy provenance record alongside MPFB.
  - Set the content caps to the measured size of the final set (37 existing characters plus 26 new, about 252 variants), rounded up: `MAX_HUMAN_MANIFEST_ENTRIES` at most 320, `MAX_HUMAN_MANIFEST_BYTES` at most 256 KiB, `MAX_HUMAN_DIRECTORY_BYTES` at most 128 MiB.
  - Raise the height cap to 2.6 m for the potted-plant figures.
- The loader rejects the whole manifest over the cap (`src/engine/detailedHumans.ts`, around line 256), so the caps land in this sprint.
- Runtime budgets do not change: 1,200,000 triangles, 96 draws, 384 MiB textures.

**Done when**
- `npm run verify:humans` passes.
- The costume and replaced figures render near and far in the Detroit acts and the Stage Designer crowd.
- `public/models/humans` is not in the XR precache.
- Sheet: FOH, z-crowd, a Detroit act.

**Quest cost:** 0. Detailed humans run only when `renderTier === 'high'` (`StageEngine.ts:1324`), and tier alone does not guarantee that on Quest. So add the XR gate, and test that the XR show loads no `/models/humans/` file.

**Tests:** `tests/detailed-humans.test.mjs`, `tests/e2e/detailed-humans.spec.mjs`, `tests/desktop/detailed-humans-offline.spec.mjs`, `tests/xr2-pwa.test.mjs`.

#### Sprint 87: crowd figures 2 — 26 new characters and the frame-rate check

**Models taken in** (files and records as in Sprint 78; 104 GLBs). The new characterId is the figure id, except for the three second builds:
- `f-bird-flamingo`, `f-bird-toucan`, `f-dino-green`, `f-dino-purple`, `f-mushroom-blue`, `f-mushroom-red`, `f-wig-dad`, `f-wig-mid`, `f-wig-short`, `f-wig-tall`, `f-wig-tall-woman` (11)
- `mime-short`, `mime-stout`, `mime-tall` (3)
- `p-cactus`, `p-monstera`, `p-sunflower` (3)
- `v-cream`, `v-drama`, `v-hearts`, `v-sax`, `v-tank`, `v-vamp` (6)
- `grey-bob` as `grey-bob-2`, `head-wrap` as `head-wrap-2`, `wide-leg` as `wide-leg-2` (3)

Thumbnails go to `public/models/crowd-thumbnails/<characterId>.webp`, made as in Sprint 78.

**Scope**
- Add the characters to the default audience mix and the crowd picker (`src/data/crowdModels.ts` and the placement code). Keep the respectful-crowd rules in `docs/assets.md`: no race or ethnicity labels or sliders.
- Measure Festival Mainstage with a full crowd, before and after, on the 5080. The lead measures the 4060 too.
- If p95 frame time worsens by more than 10%, lower how many figures show in near detail at once (never the roster or a budget), and log it.

**Done when**
- All 60 rebuilt figures are in the manifest and appear in generated crowds.
- `npm run verify:humans` passes.
- Frame-rate receipts are recorded.
- Sheet: FOH, z-crowd, festival wide.

**Quest cost:** 0 (XR gate, as in 78).

**Tests:** as Sprint 78, plus `tests/crowd-6b.test.mjs`.

**Owner taste calls**
- The sparkle versions of w-cargo, w-grey-bob, w-flannel and w-undercut: `SRC\sequin-outfits.png`, files in `SRC\roster\<id>\sparkle\`. They are not copied unless chosen.
- Whether the three second builds stay or are dropped.
- If frame rate forces a cut: which figures to show less often.

#### Sprint 88: crowd poses, seating, sky and curtains

**Scope**
- **Crowd poses:** `src/data/crowdPlacement.ts` `defaultAudienceHouse` uses the existing concert figure and pose set for generated standing crowds (varied arms, tint and response timing; authored crowds untouched). Measure triangles per figure in the XR show. If the concert figure is cheaper (the review says 224 against 260; unverified), use it there and record the Quest triangles saved. This is the plan's one source of new Quest headroom.
- **Arena seating** (`buildVenueArchitecture`): row tint variation through vertex colours, aisle step lights, and `evaluateArchitecturalAo` corner darkening.
- **Festival:** a horizon gradient behind the seeded stars.
- **Curtains:** darker fold roots.
- Keep it small; Sprints 57 and 58 reuse these materials.

**Done when**
- Wide arena and FOH show readable seat banks.
- The festival sky has a gradient.
- Poses visibly vary.
- `xrBudgetPeak()` is at or below the receipt, with any saving recorded.
- Sheet before and after.

**Quest cost:** neutral or negative.

**Tests:** `tests/render-budget-bank.test.mjs` (update the 1,768 arena count only with a logged reason), `tests/crowd-6b.test.mjs`, `tests/e2e/xr2-show.spec.mjs`.

#### Quest 3S owner checklist and packaging — unnumbered, never blocks the queue

After Sprints 46, 75 and all graphics waves (Look 1 to Look 4: 83, 73, 74, 84, 76, 85, 77, 86, 89, 78, 87, 88) have landed, hand the owner the deployed build and [Quest preparation checklist](docs/quest-prep-checklist.md). The owner will open the Quest 3S at this point.

Complete all six checklist sections on real hardware. Record the exact build, headset and browser versions, online and offline startup, warning and gesture behavior, standalone rendering, Studio entry and exit over five cycles, camera isolation, navigation, audio, flash limiter, blackout and a ten-minute endurance run. Attach actual headset frame-time and thermal evidence under `docs/receipts/`. Record owner approval.

After checklist sign-off, package the existing web application with Meta's Bubblewrap tool (decided 2026-12-12, at the owner's request, after Claude Opus and Fable consults agreed on packaging behind a headset test). Reuse the web renderer, existing XR shell and PWA. No native rewrite. Preserve the explicit warning and user gesture on every immersive entry route.

Packaging requires the owner’s verified Meta developer account, permanent HTTPS origin with `/.well-known/assetlinks.json` at the origin root, signing key and demo-track licence decision. Verify the installed package, association, offline behavior and headset launch before making distribution claims.

Continue the numbered queue while any of these items are outstanding.

#### Sprint 79: reduce recording, recovery and export overhead

**Scope** — Findings **26 and 27**, including both parts of 27. Reject permanently oversized media by `File.size` before reading it, remember rejected file identities during recording and retain relink information. Avoid duplicating a full archive buffer for browser saves. Materialize binary IPC bytes only where required. Replace repeated forward timeline scans during offline export with a stateful event cursor and deterministic backward reconstruction.

**Done when** — Oversized media is not reread every checkpoint. Browser bundle downloads avoid the redundant archive-sized copy. Forward export scales with events and frames rather than their product. Backward seek, cancellation and re-export match the existing resolver. Record time and memory comparisons for a representative large show.

#### Sprint 80: match offline video to live playback

**Scope** — Findings **15 and 16**. Apply the resolved LED video binding, clip-relative time, pause state and media readiness at each transition. Apply visual cue-preview interpolation through the existing engine APIs. Restore the original media and preview states after completion, cancellation or failure.

**Done when** — A clip launched ten seconds into a show exports its second second at show time twelve seconds. Clip changes, pauses, backward seeks and cue fades match Studio frame samples. Cancellation restores the original desk. Flash and physical-output protections remain unchanged.

#### Sprint 81: OSC shutdown, feedback consent and controller completeness

**Scope** — Findings **20 and 21**. Make native OSC receive shutdown independent of invalid feedback configuration, reconcile UI with confirmed listener state, and discard events from disabled receivers. Require distinct, default-off browser feedback consent and clear it on disconnect.

Preserve existing computer audio, controller learn, APC40 and Resolume functionality. First locate the source of the claimed APC40 "Stop note 92" discrepancy (not found in `docs/apc40-deep-house.md` or `src/input/apc40*.ts` on 2026-12-12); if it exists, reconcile it with the mkII control surface and the existing mapping, otherwise log "not found". Implement an appropriate action only for a verified missing physical control. This is a bounded controller-completeness check.

**Done when** — Fault-injected OSC configuration failures cannot leave a hidden active receiver. Browser input alone transmits no feedback. Mock MIDI exercises the complete mapped control set, learning, disconnect, held-effect release, device replacement and forwarding. Master, clear and blackout remain lighting controls. Supply the remaining physical APC40, other-controller and Resolume checklist. Run the full gate.

#### Sprint 51: custom person import, validator and performer
Let the operator add their own person model (GLB) as a performer on stage. Validate it against the same contract and limits as the bundled detailed humans before any GPU allocation (one mesh, one material, size, triangles, texture size, no external resources, a sensible height), light it like the other performers, save it in the `.stageforge.zip` bundle through `src/data/bundleAssets.ts`, and exclude it from the stage GLB export (export roles). As of 2026-12-11 no person import exists in `src`. Needs Sprint 43. The respectful-crowd rules in `docs/assets.md` still apply.
**Added 2026-12-12:** needs Sprint 78 (bundled-human contract with Meshy provenance and new caps); log BLOCKED without it.

#### Sprint 52: custom person import, crowd integration
Let the operator place their own person model as an audience member with the crowd lighting, a far version or a clear fallback, and no race or ethnicity labels or sliders anywhere.

#### Sprint 47: D4 Slice B, custom fields and exports
Card D4 slice B, first half: bounded exportable custom fields and optional layer-parent editing in Stage Designer, and layer mapping into filtered CSV, SVG, DXF and MVR exports, built on `main`'s D4 Slice A and the v20 contract and on Sprint 40's findings. Use a schema bump only if Sprint 40 showed one is needed.

#### Sprint 48: D4 Slice B, colour overlays
Card D4 slice B, second half: the viewport colour overlays (by layer, class and custom field) with a legend, as bounded read-only views over Sprint 47's data.

#### Sprint 49: D6 label tokens
Card D6, first slice: label tokens with a bounded allowlist and a deterministic fallback for plot and fixture labels, reading D4's custom fields from Sprints 47 and 48. Keep label settings in `localStorage` (as `stageforge.titleBlock` does) unless they must travel with the show, in which case they use the wave's one schema bump, which this sprint defines.

#### Sprint 50: D6 production templates
Card D6, second slice: reusable rig and stage production templates, built on Sprint 49.

#### Sprint 53: cable book G1, devices, ports and runs
Card G1. Define in this sprint's schema bump every field that Sprints 54 to 56 need (devices, ports, runs, route waypoints, stock rules), so the cable-book waves add no further schema. D1 and D2 are complete.

#### Sprint 54: cable book G2, route length and diagnostics
Card G2, on Sprint 53's data: route lengths, over-length and over-capacity diagnostics.

#### Sprint 55: cable book G3, schedules
Card G3, first slice: sorted cable schedules, CSV export and sheet numbering through the export suffix registry.

#### Sprint 56: cable book G3, diagrams
Card G3, second slice: branching and cyclic DMX, power, AV and network diagrams.

#### Sprint 57: venue V4 slice 1
Card V4: enclosing walls, doors and ceiling. This sprint defines the wave's one schema bump, with the fields Sprint 58 needs (seating rows, rake, aisles, accessibility, seat inventory).
**Added 2026-12-12:** reuse Sprint 88's seating materials for authored seats.

#### Sprint 58: venue V4 slice 2
Card V4: seating rows, rake, aisles, accessibility and seat inventory, on Sprint 57's schema.
**Added 2026-12-12:** reuse Sprint 88's seating materials for authored seats.

#### Sprint 59: venue V5 slice 1
Card V5: sightlines and obstruction overlays. This sprint defines the wave's one schema bump, with the fields Sprint 60 needs.

#### Sprint 60: venue V5 slice 2
Card V5: parametric stairs, ramps and drapes, on Sprint 59's schema.
**Added 2026-12-12:** build authored stairs on Sprint 76's `buildDeckAccess` (in `src/engine/stageDetail.ts`) instead of a second stair builder.

#### Sprint 61: AV A1, pitched LED surfaces
Card A1. This sprint defines the wave's one schema bump, with the fields Sprints 62 and 63 need (projectors, camera sensor and lens).
**Added 2026-12-12:** keep Sprint 84's LED shader changes (mode 0 background, cabinet variation, typography) on pitched surfaces.

#### Sprint 62: AV A2 slice 1, projectors
Card A2: projector throw, lens shift, footprint and a two-projector blend.

#### Sprint 63: AV A2 slice 2, camera frustums
Card A2: camera sensor and lens frustums with an optional picture-in-picture. Extend the shipped v23 `cameraShots` and `src/data/cameraTrack.ts`, never duplicate them, using what Sprint 40 recorded.

#### Sprint 64: AV A3, live image and screen capture
Card A3. Never grant capture in the Pitch Viewer or in headless CI without mocked media tracks, and verify every track stops on close, switch or deny. Do not change Electron's display-media or permission handlers without the owner's OK (log the Desktop half BLOCKED). This sprint defines the wave's one schema bump, with the fields Sprint 65 needs.
**Added 2026-12-12:** the Desktop half is conditional Sprint 82 (owner approval of Electron display-media and permission handler changes); the browser half closes here.

#### Sprint 65: AV A4, pixel-map preview
Card A4, on Sprint 64's schema and the shipped P2 network contract.

**Card sprints (44 and 47 to 65):** read the card's row in `docs/implementation-plan.md`, its "Scheduling after the first milestone" table and "Implementation gate and handoff" section. Deliver the first demonstrable vertical slice, with unit tests and a browser spec for anything with UI. Update the ledger, and mark a card COMPLETE only when every acceptance criterion is met.

#### Sprint 82: AV A3, Desktop capture permissions — conditional

**Scope** — BLOCKED until the owner explicitly approves Electron camera and display-media handler changes. After approval, implement camera permission checks and requests, the applicable macOS camera prompt, and an explicit display-source chooser for the authenticated active editor only. Reuse Sprint 64’s wall targeting, placeholder and teardown paths. Do not expand other permissions or change CSP.

**Done when** — Built Electron tests cover editor-only access, denial, cancellation, revocation, device loss, late callbacks, Viewer isolation, window destruction and show replacement using mocked capture. No headless real-media grants. Every track is released and the saved show remains private. Document the physical camera/window smoke test. Run the full gate and close A3 when all acceptance evidence is available.

#### Parked work (not queued)

These cards are outside the authorized runner queue. The owner can add a card by its ID. Allocate the next available numeric sprint IDs when it is authorized.

Sizes are planning estimates in approximately three-hour rounds.

| Card | Parked scope | Rough size | Natural insertion point |
|---|---|---:|---|
| E1 | Declarative equipment packs, digest-based identity, offline resolution and controlled upgrades | 2–3 rounds | After Wave C or G, using the portable asset contract |
| E4 | Data-only importer mappings and paperwork templates, capability and containment feasibility | 2–3 | After E1 and Wave I |
| V1 | Bounded DXF reference-plan import, units, layers and alignment | 2–3 | Before Wave L, or alongside a later venue extension |
| P5 remainder | Receive-only multicast interface joins and real-console capture qualification | 1–2 plus witness | After Wave F, independently of physical output |
| P7 | Wider physical-network output across U1–U16 | 3–5 plus separate release authorization | After P5 qualification and a dedicated physical-output decision |
| A5 | Speaker dispersion, aiming, coverage and characterized acoustic estimates | 2–3 | After Wave L supplies listening planes |
| A7 | Truss arcs, snap relationships and MVR Support export | 2–3 | After Wave Look 2 (Sprints 76 and 85), using the shipped A6 foundation |
| G4 | Rack elevations, slot/depth validation and printable layouts | 1–2 | After Wave K |
| 24d | Baked show package and native runtime handoff | 3–5 | Only after an explicit go-native trigger and Quest evidence |
| Dead-control audit | Application-wide control audit and extended offline conference runbook | 1–2 | After Wave O or P, ahead of a conference build |
| D4 remainder | Fixture model, universe, phase, weight and patch overlay modes | 1 | Immediately after 48 if requested |
| E5 | Elective IFC, NDI and BCF integrations | 2–4 per elected integration | After the relevant V3, A3 or E2 workflow, independently |

The last two rows preserve the additional unqueued boundaries already recorded in the implementation ledger.
| Gear texture atlas | Pack the gear housings' 512 px textures into one or two atlases (needs Blender on the Mac) | 1 | Only if Sprint 77's draw measurement asks for it |
| Drawn cables | Render cable runs from the cable book | 1 | After Wave K |
| Meshy effects models | `prop-flame`, `prop-drone` (nearest drones only), `prop-projector`, `prop-camera` | 1 | After Wave N |
| Cinematic preset work | Shadow maps, SSAO, planar reflections | — | Cut: little visible return |

**Not queued (owner adds them later):** E1, E4, V1, P7 and P5's multicast slice, A5, A7, G4, the baked show package (`24d`, waits for a go-native trigger), and a dead-control audit with an offline conference runbook beyond Sprint 42's.

**Owner steps that run alongside and never hold the queue:** the Quest headset checklist (`docs/quest-prep-checklist.md`); buying signing for Windows and macOS; the APC40 smoke test; which terms `public/demo/track.mp3` is published under (the owner said on 2026-12-11 that the track is theirs; `docs/assets.md` still lists the licence terms as pending, so do not edit that file or pick terms for them); and approving any change to Electron's display-media or permission handlers, which Sprint 64's Desktop capture needs. Already approved by the owner on 2026-12-11: `'wasm-unsafe-eval'` in the desktop CSP, for Sprint 46 only (Sprint 46's existing text carries the exact rule). Owner looks at each graphics sheet after its push; their verdict never holds the queue (each look value is one named constant).

#### Finding coverage (repository review 2026-12-12)
| Findings | Sprint | Area |
|---|---:|---|
| 1, 2, 3, 7 | 66 | Unsaved work and recovery ownership |
| 4, 6, 13, 14 | 67 | Native file transactions and serialized-size limits |
| 5, 8, 9 | 68 | Session suspension and document isolation |
| 29 | 69 | Phone performance benchmark reliability |
| 18, 19, 28 | 70 | PWA lifecycle and offline media |
| 10, 12, 23 | 71 | Attachment integrity, MVR and GDTF |
| 11, 22, 24 | 72 | GLB identity, allocation and Quest memory |
| 17, 25 | 75 | XR playback and budget enforcement |
| 26, 27 | 79 | Recording, save and export efficiency |
| 15, 16 | 80 | Offline video fidelity |
| 20, 21 | 81 | OSC shutdown and privacy |

## Realism backlog (priority for self-directed rounds)

Goal: people should feel like they are running a real rig, with real equipment, real limits and real paperwork. Ask Opus 5.5 to design each item before you build it.

**How to source it, for every item below:**
- Use real manufacturers' published datasheets for numbers: weight, power draw, beam angle, lumens, DMX modes and channel counts, throw, IP rating.
- Open Fixture Library data is MIT; keep its copyright notice.
- Do not copy datasheet text, photos or logos.
- Use model names only to identify the product.
- Don't bundle manufacturer GDTF files unless their licence allows it.
- Cite each source in `docs/equipment.md` and mark any value you could not verify as `unverified`.

1. **Real equipment catalogue.** Replace generic fixtures with a catalogue of real, well-known models across categories: spot, beam, wash and profile moving heads, LED PARs and battens, strobes, blinders, followspots, LED screens and panels, hazers and foggers, CO2 jets. Each entry carries manufacturer, model, weight, power, optics and its real DMX modes. Keep the existing generic fixtures working so v1–v3 shows still load, and map old types to catalogue defaults.

   **Models and textures for every catalogue item.** Each entry gets a real-looking 3D model and materials, so a rig looks like real gear:
   - correct proportions and details (yoke and head, lens, fins, handles, clamps, rigging points, connectors, LED panel grids, speaker grilles);
   - finished materials (anodised and painted metal, black powder-coat, rubber, glass lenses) with PBR textures where they help.
   - Build models procedurally in three.js or use glTF assets that are CC0 or otherwise permissively licensed.
   - Textures must be CC0 (for example ambientCG or Poly Haven) or generated in code. Record every asset's source and licence in `docs/assets.md`, and check CC-BY attribution rules before using anything that isn't CC0.
   - Stay light for the web and phones: compressed textures (KTX2 or WebP), shared materials, instancing for repeated gear, lazy loading, and a size budget noted in the docs.
   - Show the same models in the 3D view, the plan symbols, GLB export and the inventory panel.
2. **Real laser modules.** Add real laser products across power classes, with:
   - colour (single, RGB), power in watts, scan speed in kpps, and beam and graphic modes;
   - the common DMX laser modes;
   - ILDA basics: a safe, size-capped reader for `.ild` frame files so people can load real laser shows;
   - IEC 60825 and audience-scanning safety: a clear indicator when a laser aims at the audience, a minimum height over heads, and a beam-scan-off warning, shown as design guidance.
3. **Equipment inventory and rental list.** An inventory panel for the show: counts by model, total weight, total power draw, universes and channels used, and a printable and CSV equipment list. Optionally limit the rig to what a "shop" has in stock, so people hit real quantity limits.
4. **Rigging and power realism.** Real truss sections and sizes, chain-motor ratings, and per-point load with a clear over-limit warning (a simplified static check, labelled as guidance and not engineering sign-off). Dimmer and circuit groups, three-phase load balance, and a total power report.
5. **Show paperwork.** Patch sheet, instrument schedule, channel hookup, power and load reports, and a cue sheet, as printable pages and CSV. Keep exports consistent with MVR and DXF.
6. **Console feel.** A small, familiar cue-list and playback view with cue numbers, fade times and go and back controls, in the style of real consoles.
7. **Fixture behaviour polish.** Pan and tilt speed limits, zoom and focus feel, colour mixing and dimmer curves, and gobo and prism looks, tuned to each catalogue entry's real specs where known.

8. **(SUPERSEDED by graphics Sprints 15, 20 and 21, see "Graphics Sprints 15 to 21".) Haze, smoke and laser rendering realism (GPU).** Audit finding on 2026-11-23: it all runs on the real GPU through three.js (WebGL) with an UnrealBloom pass, but it is approximated:
   - Beams are additive analytic cone shaders (`src/engine/shaders.ts`) driven by a shared haze noise. The haze is not a lit volume, so beams do not light smoke where they cross it, and nothing occludes a beam.
   - Smoke and CO2 are CPU-simulated billboard puffs with a baked noise sprite (`src/engine/ParticleSystem.ts`), not a fluid or a lit volume.
   - Lasers are procedural fragment-shader sheets and cones (`laserGeometry.ts`, `LASER_*` shaders), not point-scanned ILDA frames.

   Improve, in this order, measuring frame time as you go:
   - **Lit haze:** a cheap volumetric haze (for example a low-resolution froxel or ray-marched density field) that beams visibly light with a Henyey-Greenstein phase, brighter where beams cross and along their axis.
   - **Smoke:** buoyancy, dissipation, wind and fan response. CO2 jets are a cold white plume that falls fast.
   - **Beam occlusion:** soft depth clipping against trusses, screens and decks.
   - **Lasers:** a point-based scan model with kpps limits, corner brightening, blanking, beam divergence and scatter in haze, fed by `.ild` frames from item 2.
   - **GPU tiers:** an auto-quality setting (pixel ratio, ray steps, particle counts) so it stays smooth on a phone. Keep WebGL; a WebGPU path is optional and flagged off.
9. **(SUPERSEDED by designed Sprint 22, which has the current design: see "Sprint 22: WebXR audience mode".) Quest VR audience mode (WebXR).** The user wants real equipment, inventory and textures first; VR comes after items 1–8. Let people stand in the audience with a Meta Quest.
   - **Approach:** use three.js's built-in WebXR support (MIT), feature-detected, so desktop and phones are unaffected. The GitHub Pages site is HTTPS, so it works in Quest Browser with no install.
   - **Entry:** an "Enter VR" button, shown only when `immersive-vr` is supported.
   - **Rendering:** the Quest is a mobile GPU, so the VR path skips the EffectComposer bloom (use cheap emissive and additive glow instead), enables fixed foveation, and caps haze, particle and laser quality through the item 8 tiers. Aim for a steady 72 fps.
   - **Viewpoints:** teleport to audience seats (floor, mezzanine, balcony, FOH) with correct eye height and scale, plus smooth-turn and comfort options (vignette, snap turn). Reuse the FOH framing in `src/engine/fohFraming.ts`.
   - **Interaction:** controller pointer to trigger cues, change haze, and open a small wrist menu. Hand tracking is optional.
   - **Testing:** use the Immersive Web Emulator or Meta XR Simulator in Playwright where possible, since no headset is available overnight. Write the on-headset checks as a checklist in `docs/vr.md` for the user.
   - **Safety:** show a laser-safety note, and never auto-start flashing strobes on entry (photosensitivity warning first).

Keep each item shippable on its own, with tests, docs and a short note in the Overnight log.

## Overnight log

### 2026-12-12 — Wave A / Sprint 66: Protect Unsaved Work and Recovery Ownership (`24f1bcf`)

- **Base, scope, plan cards & commits:**
  - **Wave A base SHA:** `f0e27e6` (`origin/main` aligned at pickup; clean tree verified).
  - **Plan cards:** None (Wave A corrective sprint).
  - **Review findings resolved:** Findings **1** (confirmed), **2** (confirmed), **3** (confirmed), and **7** (confirmed against code across `App.tsx`, `TopBar`, `BottomConsole`, `useShowControl`, `useShowGamepad`, WebXR menu actions, and APC40 look/BPM commit paths), plus **`qa-82` R1** (confirmed in `openViewerPayload` / `openVerifiedViewerPayload` / `enterVerifiedViewer`).
  - **Candidate SHA:** `24f1bcf` (`f0e27e6..24f1bcf`: 8 commits — `45e19b5`, `ea517ce`, `271ebde`, `1ff8044`, `e1e91bf`, `0e293a1`, `984e239`, `24f1bcf`; 43 files changed, +3,215 / -519 lines).
  - **Schema, dependencies & frozen files:** Zero show-schema changes (`v1..v24` untouched), zero `package.json` / `package-lock.json` changes, zero budget or baseline changes (`docs/receipts/wave-f-bundle-baseline.json` untouched), and all Wave F pinned files (`src/data/presets.ts`, `src/data/demoLooks.ts`, `src/engine/StageEngine.ts`, `src/schemas/show-v24.schema.json`) byte-for-byte untouched.
- **Startup bundle extraction & exact byte accounting (`scripts/check-bundle.mjs`, baseline `d6ac358`):**
  - **Step 1 startup extraction (`45e19b5`, before adding guard code):** Deferred `ShortcutOverlay`, `LinkedPlanPane`, and `LinkedSelectionInspector` via `deferredComponent` wrapped in `<ErrorBoundary>`, converted `trimShowTake` (`src/data/takeEdit.ts`) and `patchCsv` (`src/data/patchCsv.ts`) to dynamic `await import(...)` in `src/App.tsx`, and added `/src/components/ShortcutOverlay.tsx`, `/src/components/LinkedPlanPane.tsx`, `/src/data/takeEdit.ts`, and `/src/data/patchCsv.ts` to `editorPrecache` in `scripts/xr2-pwa.mjs` so offline PWA precaching remains complete.
  - **Exact startup bytes recovered & added (`index.html` non-schema raw):**
    - **Pickup (`f0e27e6`):** Default `./` = `3,051,784 B` (`+501 B` vs baseline `3,051,283 B`); Pages `--base=/stageforge/` = `3,051,905 B` (`+622 B` vs baseline, `914 B` headroom below `+1,536 B` cap).
    - **After extraction (`45e19b5`):** Default `./` = `3,034,846 B` (`-16,437 B` vs baseline); Pages `--base=/stageforge/` = `3,034,967 B` (`-16,316 B` vs baseline) — **recovered `16,938 B` on both `./` and `/stageforge/`**.
    - **Final candidate (`24f1bcf`):**
      - Default `./` (left in `dist/`): `index.html` non-schema = **`3,051,103 B`** (**`-180 B` below Wave F baseline**, **`+16,257 B` added** by Sprint 66 guard code, **net `-681 B` vs pickup `f0e27e6`**, `1,716 B` below `+1,536 B` fail cap, `0` warnings); `xr-show.html` = `1,852,277 B` (`+105 B` vs baseline, **`+0 B` vs pickup**); `showFile-*.js` = `47,409 B` (`+0 B`); `XR bundle guard: PASS`.
      - Pages `--base=/stageforge/`: `index.html` non-schema = **`3,051,224 B`** (**`-59 B` below Wave F baseline**, **`+16,257 B` added** by Sprint 66 guard code, **net `-681 B` vs pickup `f0e27e6`**, **`1,595 B` headroom** below `+1,536 B` fail cap, `0` warnings); `xr-show.html` = `1,852,409 B` (`+237 B` vs baseline, **`+0 B` vs pickup**); `showFile-*.js` = `47,409 B` (`+0 B`); `HTML base-path guard (/stageforge/): PASS`, `XR bundle guard: PASS` (`dist/` rebuilt to default `./` afterward).
- **What shipped (`f0e27e6..24f1bcf`):**
  1. **Finding 1 — Revision-aware document replacement guard (`src/data/documentReplacement.ts`, `src/components/ShowFiles.tsx`, `src/App.tsx`, `desktop/main.cjs`, `desktop/preload.cjs`):**
     - Unified initiation and pre-install revalidation (`beginDocumentReplacement`, `revalidateDocumentReplacement`, `reconfirmTwoStepReplacement`) across `openFile`, Lagoon procedural show generators, `openExample`, `openDroppedFile`, `handleNewShow`, `restoreLocalDesign`, `handleRestoreRecoveredSession`, `handleRestoreRecoveredTake`, two-step `commitMvr` / `finishLooseRelink`, and Electron `fileCommand`.
     - `ShowFiles` async `onOpen`, `onOpenInViewer`, `onExample`, and `onOpenRecent` return `Promise<boolean>` and close the modal only on `true`; edits while an open or two-step modal is pending advance `sessionDirtyMutationRevRef`, invalidating old discard consent and re-prompting before installation.
     - Electron `confirmDiscardBeforeOpen` returns `{ allowed, prompted }` and passes `discardConfirmed: true` through `preload.cjs` `sanitizeOpenMeta` only when main actually prompted and received discard confirmation for a dirty window, preventing unprompted opens from bypassing renderer checks when edits raced IPC sync.
  2. **Finding 2 — Acknowledged disk writes vs requested browser downloads (`src/data/documentReplacement.ts`, `src/App.tsx`, `desktop/main.cjs`, `desktop/preload.cjs`):**
     - Separated confirmed writes (`window.showSaveFilePicker` stream commit on web when top-level & user-activated without active Desktop bridge, Electron `documentAction` `saveCurrent` / `saveAs`, and Electron `will-download` `completed` status IPC) from unacknowledged `<a download>` `downloadStageFile` fallbacks.
     - Cancelled pickers, aborted writes, and unacknowledged `<a download>` clicks preserve `fileDirty`, D2 Undo/Redo history, and recovery checkpoints; edits while a save picker or Electron download dialog is open invalidate the old save snapshot so completion does not clear dirty state or checkpoints.
  3. **Finding 3 — Transactional owner-, document-, and revision-conditional recovery (`src/data/sessionRecovery.ts`, `src/data/takeRecovery.ts`, `src/App.tsx`):**
     - Added per-tab lifetime Web Lock leases (`acquireRecoveryTabLease`, `readLiveRecoveryTabIds` with in-process registry fallback), widened `SessionRecoveryStore.transact` decisions (`'keep' | null | Envelope`), added atomic Web-Lock-serialized `TakeRecoveryStore.transact` with `ownerTabId`, `documentId`, `revision`, and staging `MediaPool` pins (`recovery:staging:...`) reconciled against surviving slots, and eliminated all unconditional `.clear()` calls in `src/`.
     - `clearOwned` removes only slots matching `(ownerTabId, documentId)` (or dead-owner adopted lineage) up to the verified revision and promotes surviving `previous` -> `current`; explicit banner `Dismiss` calls `clearPresented` matching `(ownerTabId, documentId, revision, savedAt)` and refuses to delete a live foreign tab's slot.
  4. **Finding 7 — Persisted desk dirty tracking & recovery scheduling (`src/App.tsx`):**
     - Wired `markSessionDirty` (`{ authoring?: boolean }` defaulting to `true`) across persisted `applyDeskBpm` (including OR-accumulated deferred APC40 BPM commits), `TopBar` `onVolumeChange`, WebXR `toggleMute` and `setHaze`, `audioReactive` (`Beat sync`) across `TopBar`, `BottomConsole`, `useShowControl`, and `useShowGamepad`, persisted OSC/Gamepad/AI `masterDimmer`, `updateAudioMap`, `toggleDirector` (`autoDirector`), `handleUploadAudio`, `applyLoadedIlda`, and persisted APC40 look/fader commits (excluding momentary APC40 holds on manual looks and no-op writes), while keeping playback, Auto-LD choreography ticks, live-BPM follow, offline beat-grid analysis, and document restore on non-authoring paths.
     - Deferred pending debounced `sessionTimerRef` checkpoints (and awaited in-flight `sessionSaveLoopPromiseRef`) across `stageforgeProbe.measureFrames` windows under `?probe`, rescheduling on completion when still dirty so 750 ms IndexedDB snapshots never fire mid-benchmark under 4× CDP CPU throttling.
  5. **`qa-82` R1 — Viewer entry edit/epoch/designer/recording guards (`src/App.tsx`):**
     - `openVerifiedViewerPayload` and `enterVerifiedViewer` capture `(startedOutsideViewer, startDirtyRev, startDocEpoch)` synchronously before async verification/preload and abort with `'Opened in viewer cancelled because the show changed while loading.'` (without entering Pitch Viewer or calling `closeDesigner()`) if `sessionDirtyMutationRevRef`, `desktopDocEpochRef`, `designerOpenRef`, or recording state (`captureRecordingActiveRef` / `timelineRef.current.isRecording()`) advances while loading.
  6. **Regression coverage (`tests/sprint66-unsaved-work.test.mjs`, `tests/e2e/sprint66-unsaved-work.spec.mjs`, `tests/desktop/d5-desktop-1-0.spec.mjs`, `tests/e2e/xr2-pwa.spec.mjs`):**
     - Added 5 unit tests (`1,218 -> 1,223`), 5 `@safety` browser E2E tests (`476 -> 481` non-perf browser cases) covering decline/edit-during-slow-open/two-step MVR re-prompt, unacknowledged `<a download>` vs acknowledged `showSaveFilePicker` (including autosave-during-picker `H1` and edit-during-picker invalidation), two-tab Web Lock `SessionRecoveryStore` + `TakeRecoveryStore` isolation, BPM/volume/Beat sync reload checkpointing + recovered-take dirty protection (`H2`), and slow `"Open in viewer"` edit cancellation (`qa-82` R1), plus Electron `will-download` `cancelled` vs `completed` E2E assertions in `d5-desktop-1-0.spec.mjs` and offline `editorPrecache` assertions for all 4 newly deferred chunks in `xr2-pwa.spec.mjs`. Updated 18 existing dirty-reopen E2E/desktop test helpers to handle the new discard confirmation prompt.
- **Frontier design consult & Claude Sonnet 5.5 QA:**
  - **Claude Opus 5.5 (`--model claude-opus-5-5`, read-only, `$env:TEMP\stageforge-qa\sprint-66-design-reply.md`):** Confirmed `$env:TEMP\stageforge-overnight\opus-status.txt` (`Opus 5.5 WORKS`); adopted its 4-chunk startup extraction plan, revision-stamped `documentReplacement.ts` state machine, Web Lock tab-lease ownership model for `SessionRecoveryStore` + `TakeRecoveryStore`, acknowledged-write vs `<a download>` split, `{ authoring }` parameter pattern for Finding 7, and synchronous viewer-entry snapshot checks for `qa-82` R1.
  - **Claude Sonnet 5.5 (`--model sonnet --permission-mode plan`, read-only):**
    - *Full sprint diff QA (`$env:TEMP\stageforge-qa\sprint-66-qa-reply.md` on `f0e27e6..1ff8044`):* `0 Critical, 3 High (H1–H3), 2 Medium (M1–M2), 5 Low (L1–L5)`. Every finding was verified against source:
      - *Fixed in `e1e91bf` with unit & E2E regression tests:* `H1` (`markConfirmedDiskSave` clears `maxRevision: Number.MAX_SAFE_INTEGER` for `(ownerTabId, documentId)` and cancels non-recording take recovery timers after callers verify `sessionDirtyMutationRevRef` did not advance); `H2` (`handleRestoreRecoveredTake` marks the restored take dirty so replacements prompt before discarding); `H3` (added `/src/data/patchCsv.ts` to `editorPrecache` in `scripts/xr2-pwa.mjs` + assertion in `tests/e2e/xr2-pwa.spec.mjs`); `M1` (momentary APC40 holds on manual looks do not dirty a clean show, `apcHoldUp` reschedules checkpointing when already dirty, and unchanged `apcWriteLook` calls do not bump `sessionDirtyMutationRevRef`); `M2` (`desktop/main.cjs` + `preload.cjs` pass `discardConfirmed: true` only when main actually prompted); `L1` (WebXR `setHaze`/`toggleMute` mark dirty); `L3` (non-draft `TakeRecoveryStore.save` conflict toast); `L4` (`pendingApcBpm` OR-accumulates `authoring`).
      - *Declined after code verification:* `L2` (treating foreign owners as live when `navigator.locks` is unavailable would block single-tab crash-recovery `Dismiss` and `TakeRecoveryStore` saves for 14 days on non-lock origins because each reload mints a fresh `sessionTabId`); `L5` (`stopLiveOutputBeforeStructuralChange` before `syncDesktopViewerMode(true)` is an intentional Sprint 24 physical-DMX safety invariant enforced by `tests/sprint24-hardening.test.mjs:853`, and `checkViewerEntryStale()` already runs after `parseViewerSource` + `PitchViewer.preload()` before teardown).
    - *Targeted re-check after High fixes (`$env:TEMP\stageforge-qa\sprint-66-recheck-reply.md` on `f0e27e6..e1e91bf`):* **`VERDICT: CLEAN`** (`0 Critical, 0 High, 0 Medium`).
    - *Follow-up check on `stageforgeProbe.measureFrames` checkpoint deferral (`$env:TEMP\stageforge-qa\sprint-66-measureframes-qa-reply.md`):* **`VERDICT: CLEAN`** (folded in both defensive `?probe` polish guards in `24f1bcf`).
- **Full pre-push gate verification (`24f1bcf`, run solo with zero overlapping processes):**
  - `npm run gate:wave`: **PASS** across every step on `24f1bcf` (`typecheck` `1.2 s`; `unit` **`1,223/1,223`** [`58/58` serial Wave F + `1,165/1,165` parallel] in `25.6 s`; `build` `1.1 s`; `bundle` `0.3 s`; `browser` **`481 passed, 11 skipped, 0 failed`** in `480.7 s`; focused `sprint23-neon-frame.spec.mjs` `@serial-perf` re-check `1/1` in `8.6 s` [`laptop.deltaP50: -0.1 ms`, `phone.deltaP50: 0.0 ms`] after one 0.05 ms 4×-throttle bin jitter, followed per `HANDOFF.md:1017` by `npm run gate:wave -- --from perf`: `perf` **`14/14`** in `177.9 s` and `desktop` **`31 passed, 1 skipped, 0 failed`** in `117.5 s`).
  - **Pending witnesses & deployment outcome:** Committed locally on `main` only (push blocked by unattended overnight pre-push guard; lead session runs `agy-qa.ps1`, verifies upstream, pushes `main`, and checks Pages deployment). No physical DMX/laser hardware or Meta Quest headset connected (all output paths exercised exclusively via loopback/test doubles).

### 2026-12-12 Sprint 66 lead QA and push
- **`gate:wave` on `24f1bcf`:** typecheck, unit, build and bundle passed; browser 480 passed, 11 skipped (as at Sprint 45), 1 failed (the `sprint23-look-output` draw count, carried to Sprint 69). That test then passed 6 of 6 alone, and `--from perf` passed: perf 14 of 14, desktop 31 passed, 1 skipped.
- **Startup size** on `/stageforge/`: `index.html` non-schema -59 B, `xr-show.html` +237 B against the baseline, as the runner reported.
- **Desktop recovery leases:** the built app loads `stageforge://app/` as a secure context, `navigator.locks` exists and the tab lease is held.
- **Lead review:** the one caller of `confirmDiscardBeforeOpen` handles its new return shape; the longer test timeouts are all in the new spec file; the `measureFrames` checkpoint deferral runs only under `?probe` and reschedules in `finally`.
- **Logged, not fixed (Low), for the Wave A agy review:** on Desktop, an edit made while the native file read is in flight, after the user already chose to discard, is dropped without a second prompt.
- **Pushed** `main` with Sprint 66. The Wave A agy review runs after Sprint 69, from base `f0e27e6`.

### 2026-12-12 Sprint 83 — Look sheets and default-off neon

- Scope `ae1b784..c72ad89`. Added the Playwright sheet with fixed cameras, simulation time and festival stars.
- Neon defaults off in Studio and standalone XR. Legacy Custom follows the new default. Studio and Desktop preserve revised opt-ins across reloads.
- StageEngine.ts probe and crowd-clock digest b37cb77bbede4aa291133b4f5a44f1f2c39005a97bab0efd469bc732576341c5 → b428e008d7f72b0b0981f084055ac2551a8dee02672ebfc516a938f3c366690c.
- Sonnet 5.5 reviewed the full diff from ae1b784 read-only. The 87d66bc review had 0 Critical and 0 High. Final c72ad89 verdict was CLEAN with 0 Critical, 0 High and 0 Medium.
- Regenerated the receipt, fixed provenance, settled the detailed crowd before capture, and reset the crowd clock before normal probe resume.
- Final fast gate passed on c72ad89. Safety 305 passed and 7 skipped. Serial safety 12 passed.
- Prior focused production checks passed 10 ordinary and 2 serial cases. Neon CPU p50 opt-in cost was 0 ms desktop and 0.3 ms phone. Built Desktop safety 21 passed and 1 skipped, plus the migration regression.
- Startup deltas against the Wave F baseline for index.html and xr-show.html respectively. Default +187 B and +399 B. Pages +308 B and +531 B, leaving 1,228 B and 1,005 B headroom.
- [Look receipt](docs/receipts/look-sprint-83.json) records 12 Balanced 1920×1080 Vulkan views with 60 warmup and 240 measured frames each. Two runs produced 12 byte-identical PNGs with particles hidden.
- The Signal Tower and Festival captures contain 612 and 680 detailed crowd members respectively. The neon comparison saves one draw per view and preserves the primary LED mode and brightness.
- Refreshed baselines for 73, 74, 76, 84 and 85 under %LOCALAPPDATA%\stageforge-overnight\look\sprint-N\before. Pass the sprint number explicitly for later captures.
- Low items remain around stricter crowd and comparison assertions, mandatory sprint numbering, and crowd-clock invalidation on probe context restore. Reference hashes identify the comparison images.
- Physical Quest 3S witness pending. Local main only with deployment pending.


### 2026-12-12 Sprint 73 — Beams, haze and bloom

- Scope `d0b30ab..0fb5028`. Cone bodies split across faces, disappear at zero haze, and fade per eye from 0.6 to 3 m. The aperture glow stays close to the lens.
- Chose bloom strength 0.50× and threshold 0.90 after comparing the brighter variant. Exposure and authored cue values retain their existing settings, including 0.38 in the synth golden fixture.
- Sonnet 5.5 reviewed the full `d0b30ab..a31cef9` diff read-only in `sprint-73-qa-a31cef9.md`. The verdict was 0 Critical, 0 High, 2 Medium and 2 Low.
- M1 verified. The separate pixel-bar curtain shader retains its 0.28 haze floor and 0.45–1.65 m fade, outside Sprint 73’s production scope.
- M2 verified. Reduced effects can admit luminance below the new normal cutoff. Its existing 0.80 threshold, 0.36 strength and half-resolution cap preserve the sprint’s reduced-effects behavior.
- L1 verified. The CPU scatter model retains a 4.8 cap and has only test callers. The shipping cone shader caps scatter at 2.5.
- Full fast gate and Pages bundle check passed on `a31cef9`. Browser safety had 305 passes and 7 skips, and all 12 serial safety tests passed. See `gate-fast-20261212-224812.log` and `pages-bundle-20261212-224812.log`.
- L2 verified. The D3D11 observation was one RGB step. `8e6913a` restores exact export parity and uses hardware Vulkan with software WebCodecs encoding for that Windows flagship test only. Other tests keep their existing rendering backend. It also restores the 0.005 beam-signal floor and sets the Laser Tunnel parity scene to a fixed 0.85 haze.
- Focused hardware browser 15 ordinary and 3 serial passed, including Signal Tower and Detroit stereo budgets. Built Desktop 21 safety passed with 1 skip across the cohort and two isolated passes of the stale-input case. Both focused Desktop checks passed.
- Startup deltas against the Wave F baseline for Studio and XR were +975 B and +1,187 B at the default base, and +1,096 B and +1,319 B at `/stageforge/`.
- The three-column sheet has 14 views, including dim PA and truss close-ups. The verified PNG is under `%LOCALAPPDATA%\stageforge-overnight\look\sprint-73\comparison.png`. [Look receipt](docs/receipts/look-sprint-73.json)
- RTX 5080 A/B/B/A frame intervals held at about 4.3 ms. Median GPU time fell from 1.48 to 1.44 ms at front row and from 1.28 to 1.20 ms at FOH. Draws and triangles held steady.
- Sonnet cleared `8e6913a`. The two affected specs passed seven tests. The resumed fast gate passed 305 ordinary safety cases with 7 skips and all 12 serial safety cases. The PowerShell Pages bundle check passed at the same byte deltas and restored the default local build.
- Physical Quest 3S and owner look review are pending. The candidate is ready for Pages.

### 2026-12-13 Sprint 74 — Ground beams, shadows, and proxy lights

- Scope `87fbcdd..47a484f`. Signal Tower pads follow the 1.5 m apron and 2.25 m booth island. Beam cones and curtain blades use up to six finite tops in Studio and up to two in the standalone XR engine. The two desktop spots track lit fixtures with stage hits and 20% hysteresis.
- GPT-6.3 Astra returned APPROVE WITH CHANGES in `sprint-74-design-astra-reply.md`. Used its finite first-hit advice for spotlight targets and kept fragment clipping for wide cones.
- Sonnet 5.5 reviewed `66a1342` in `sprint-74-qa-66a1342.md`. Verdict 0 Critical, 0 High, 2 Medium, 2 Low. Fixed M1 platform seams and L1 pending grounding import on XR exit, both with regressions.
- Sonnet 5.5 follow-up `sprint-74-qa-8be29df.md` reviewed `87fbcdd..8be29df` read-only and found 0 Critical, 0 High, 1 Medium and 3 Low. The seam and XR restore fixes were included.
- Follow-up M1 deferred. Hysteresis applies to lit fixtures with valid hits. Slots release immediately when a fixture loses eligibility, so fill-to-spot changes can snap. A fade needs cue and instant-blackout validation. Equal brightness uses deterministic rig order as noted in the initial L2.
- Follow-up L1 remains a Quest witness for Studio WebXR, which uses its existing shader variant across a lease. L2 is the specified cap on analytic fade rectangles. Smaller decks outside the cap keep ordinary scene depth occlusion. Fixed L3 in `bb446ce`, which checks Cinema displacement after exactly 360 ms on the browser clock.
- `src/engine/StageEngine.ts` normalized SHA-256 for the beam and proxy integration changed from `b428e008d7f72b0b0981f084055ac2551a8dee02672ebfc516a938f3c366690c` to `34840cec5c8ed1af6c4dc3c8bc0c7fd74b2e1ea29c307ab1cb47e1cc1dc16cb2`.
- Wave passed typecheck, 1,235 unit tests, build and bundle in `gate-wave-20261213-004557.log`, then 477 browser passes, 25 serial passes and 32 Electron passes in `gate-wave-20261213-010612.log`. Focused production browser, built Desktop optics/Spotlight/D5, and three isolated P4 loopback runs passed.
- The `bb446ce` follow-up restored the original phone neon and wet-deck sample windows, kept full pacing, and passed a focused Cinema test. Sonnet cleared the diff with no findings in `sprint-74-baseline-verification-qa-bb446ce.md`. The wave resumed from perf in `gate-wave-20261213-021454.log` and passed all 25 serial tests and 32 Electron tests with one configured skip.
- The startup deltas were +1,139 B Studio and +1,143 B XR at the default base, and +1,260 B Studio and +1,275 B XR on `/stageforge/`. The follow-up wave tail passed 32 Electron tests with one configured skip in `gate-wave-20261213-013143.log` and confirmed the same Pages deltas. The wrapper restored the default local build.
- RTX 5080 A/B/B/A frame p95 held at 5.50 ms FOH and went from 5.45 to 5.25 ms at front row. Median changes were at most 0.05 ms. Performance preset p95 held at 5.30 ms with the proxy spots and contact pads off.
- Mock stereo frame p95 went from 4.25 to 4.20 ms for Signal Tower and 4.30 to 4.20 ms for Detroit. Worst sampled eyes were 146 calls / 398,180 triangles and 58 / 130,030, respectively. XR pad counts held at zero and 20.
- Neon integrated Look 1 review `ae1b784..354a2c1` found no blockers in `look-1-agy-354a2c1.md`. Reduced Effects keeps its existing bloom threshold. Mixed deck counts within a single beam batch are a future case, and unit coverage for curtain deck-count transitions remains open. The clean `bb446ce` rebuild reproduced all 12 particle-free capture hashes and retains the earlier A/B/B/A evidence. Physical Quest 3S and owner look review are pending. [Look receipt](docs/receipts/look-sprint-74.json)
