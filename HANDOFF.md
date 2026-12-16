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

### Current plan (owner-authorized re-baseline 2026-12-13): Sprints 40 to 92

**Source.** This plan draws on:
- the owner's decisions from 2026-12-11 through 2026-12-13;
- `main` at `a522824`;
- the [implementation plan and status ledger](docs/implementation-plan.md) and the [Quest checklist](docs/quest-prep-checklist.md);
- the 2026-12-12 repository review and graphics review (GPT-6.3-Astra, read-only);
- the look plan, and the Opus graphics convergence. The last three are kept outside the repo in `C:\Users\jeffr\stageforge-backups-20261211\`.

Where this section disagrees with the previous queue, wave list, test cadence or push instructions, this section wins. **Plan check (2026-12-12):** drafted by GPT-6.3-Astra (ultra), converged by Claude Opus 5.5, checked by the lead session and an advisor consult. Verdict: go. The owner pre-approved it in chat ("I pre approve the re baseline e sprint", "let the schedule run"), so plan mode's approval card was skipped to keep the schedule unattended. Sprints 0 to 24 and the older sections below this one are history.

**Objective.**
- Protect existing work first, then land the owner's graphics upgrades as early as safety allows: "Especially, I want those graphic updates added."
- Start from the shipped beam, grounding and gear work. Improve how light travels through haze and how thin simulated lasers render in motion, then finish stage detail and crowd figures.
- Then deliver the rest of the authorized queue with as little repeated testing as is safe.
- Commit locally on main. Push only with explicit owner approval.

**Who runs it.**
- The lead session coordinates Codex and Antigravity on the owner's PC.
- Run one writer. `scripts\overnight.ps1 -Sprints N -Hours 3` accepts one sprint or a comma-separated queue in wave order.
- The lead checks the local result after the runner exits.
- A wave is an integration and review boundary that spans several invocations.

**Current position.**
- Sprints 40 to 45 are done; Sprint 45 is pushed (`a522824`).
- Wave A, Look 1 and Wave B are shipped through `ae1b784`, `183beba` and `09f32b6`, respectively.
- Wave D shipped at `1531813` and Look 3 at `a767b91`. Optics Sprints 90 and 91 shipped at `4dd316f` and `32de685`. Q07 Sprint 92 completes the Optics wave. After verifying its Pages deployment, start Q08 Sprint 84 and use that deployed Sprint 92 SHA as the Look 2 review base.

#### Waves

Run the Q positions in order. Within each wave, positions map to the listed Sprint IDs from left to right. Pass the Sprint ID to the runner one at a time. The existing IDs link to gates, evidence and approvals. Allow about three hours per sprint, QA included.

| Wave | `-Sprints` | Work | Show-schema owner | Full gate before push | Queue position |
|---|---|---|---|---|---|
| Complete | `40,41,42,43,44,45` | Ledger, release preview, manifests, schema loader, V3, Quest asset report | Shipped through v24 | Closed | — |
| A | `66,69` | Unsaved work; reliable performance tests and explicit safety coverage | None | 66 and 69 | — |
| Look 1 | `83,73,74` | Look-sheet tool and neon off; beams, haze, bloom; grounding | None | 74 | — |
| B | `67,68,70` | Native file transactions; whole-document preservation; PWA install, update and offline media | None | 70 | — |
| D | `75` | XR budget enforcement, cue fidelity, immersive warning | None | 75 | Q01 |
| Look 3 | `77,86,89` | Gear housings: loader and moving heads; fixtures and FX; speakers, booth, hoists, scenery | None | 89 | Q02–Q04 |
| Optics | `90,91,92` | Light through haze, stable simulated laser lines, depth and overlapping light | None | 92 | Q05–Q07 |
| Look 2 | `84,76,85` | Cameras, first views, LED walls; decks, risers, stairs, rails; truss, metal, reflections | None | 85 | Q08–Q10 |
| Look 4 | `78,87,88` | Crowd figures: contract, 21 costume slots and 13 rebuilds; 26 new characters and the frame-rate check; poses, seating, sky | None | 88 | Q11–Q13 |
| C | `71,72,46` | Portable assets and MVR; GLB identity and Quest texture memory; compressed GLBs | None | 46 | Q14–Q16 |
| Owner, parallel | — | Quest 3S checklist after all Look waves, Optics, 75 and 46, then packaging when eligible | None | Separate qualification | — |
| F | `79,80,81` | Recording and export efficiency, video accuracy, OSC and controller integrity | None | 81 | Q17–Q19 |
| G | `51,52` | Custom performers and audience members (needs 78) | 51 | 52 | Q20–Q21 |
| H | `47,48` | D4 custom fields, filtered drawings, overlays | None, uses v20 | 48 | Q22–Q23 |
| I | `49,50` | D6 labels and production templates | 49 only if indispensable | 50 | Q24–Q25 |
| J | `53,54` | G1 and G2 cable graph, routes, diagnostics | 53, covering Waves J and K | 54 | Q26–Q27 |
| K | `55,56` | G3 schedules and diagrams | None | 56 | Q28–Q29 |
| L | `57,58` | V4 authored venue and seating | 57 | 58 | Q30–Q31 |
| M | `59,60` | V5 sightlines, stairs, ramps, drapes (60 reuses 76's stair builder) | 59 | 60 | Q32–Q33 |
| N | `61,62,63` | A1 and A2: LED geometry, multi-surface projection, cameras | 61 | 63 | Q34–Q36 |
| O | `64,65` | A3 live browser sources for projection, A4 pixel-map preview | 64 | 65 | Q37–Q38 |
| P | `82` | A3 Desktop camera and display capture, owner-approved 2026-12-13 | None, reuses 64 | 82 | Q39 |

Sprint 75 established the XR budget before new models. The Optics wave follows the 50 gear housings so its reference pictures include the shipped models. Look 2 then revisits cameras, LEDs and stage construction. Sprint 78 defines the crowd contract before 87, 88 and 51.

Use the last deployed SHA of the preceding wave as each integrated review base. Look 3 starts from 75, Optics from 89, Look 2 from 92, Look 4 from 85 and Wave C from 88. Recheck cumulative gear performance at the Optics, Look 2 and Look 4 closes.

**Optics rules for 90, 91 and 92**

- On 2026-12-13 the owner requested low-level rendering improvements for all lights and simulated lasers in 3D. Independent Astra, Fable and Neon reviews informed these sprints. Astra approved the order with corrections in `optics-queue-20261213-astra-reply.md`. Its sandbox blocked repository reads. The lead checked the shader paths, budget evidence and queue locally. Use `-ReasoningEffort high` for each Optics run.
- Preserve the existing phone and low-tier paths, standalone XR and active Studio WebXR. Test both XR gates, both eyes and return to Studio. Add no rendering passes, full-screen volume grids, temporal history, per-light shadow maps or extra draws. Keep v1–v24, safety controls, physical outputs, export data, CI and permissions untouched. Measure the Pages base from PowerShell and restore the default build. The reviewed 89 build had just 33 B Studio and 25 B XR spare. Studio-only extraction cannot be assumed to help XR.
- Final review on 2026-12-13 by GPT-6.3 Astra and Claude Fable 5.2 independently approved this order with changes. Their reports are in `%TEMP%\stageforge-qa\final-optics-20261213\`. The terms below and in each brief include their corrections.
- The linked renderers are design references. Implement the techniques independently in StageForge with the installed Three.js version. Keep external shader source, runtime dependencies and assets out of the change.
- Follow rule 11 for every sprint. Keep the pre-change sheet in a separate directory for `--compare`. Also capture fixed-time matching raw and final images and motion samples across bright, dim, haze-off and blackout cues. Compare CPU and GPU p50/p95/p99, calls, triangles, textures and feature-off cost against the deployed parent. Check phone, Studio, both XR paths and deterministic offline export. Preserve all existing budgets, baselines, accessibility, flash limits and blackout tests. If a path already passes the targeted measurement, keep it and record the evidence.

The owner approved Sprint 82 on 2026-12-13. Run it after 65. Approval covers the camera and display-media handlers specified below.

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
| Live window or virtual camera on LED wall | `src/data/liveWall.ts`, `App.tsx`, `tests/e2e/live-wall.spec.mjs` | Browser main wall supports window capture and virtual cameras such as OBS. Extend in 64 and 82. Direct Spout integration is absent and unnecessary for the requested OBS route. |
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

#### Sprint 90: light through haze in 3D
**Release correction completed at `145a845`, with visible-batch regression evidence at `5a6b32b`.** The lead's Sonnet 5.5 review `sprint-90-final-qa-023b341.md` identified M1, L1 and L2. The dispatch below records the work authorized at `ea2d038`. See the Overnight log and receipt for the final validation. Sprint 91 remains queued for after release.

- M1 in `shaders.ts:295–306` drops gobo volume sampling to one midpoint when the new path is active. Preserve the 2/4-step gobo sampling through the actual ray entry and exit using the existing stable jitter. A side-view ring or off-centre pattern needs a numerical or rendered reference that distinguishes multi-sample projection from the wrong central slice. Cover both atlas modes and instancing, and preserve footprint, fallback and floor-pool projection. Do not weaken the regression test to require only a nonzero difference. Keep the single-scattering body approximation and the existing limits.
- L1 in `beamVolume.ts:207` needs live-scene ancestry, since a disposed unbatched beam can still have a detached head as parent. `023b341` protects directly removed batches and its test fails when the guard is removed, but it does not cover nested detached fixtures. Require ancestry to the actual live render scene or equivalent proven membership and regress both directly removed batches and detached nested heads. Prevent stale membership from recreating disposed geometry, buffers or material hooks. Reuse the existing batching/splitter architecture and clear dirty state when appropriate. Do not simply defer this leak.
- L2 registers the interval shader hook in the FX draw after async preparation. Prepare eligible variants through the existing material sync and async precompile before drawing. Preserve stable batch keys, disabled defaults, first entry, geometry replacement, active scrim and haze transitions, direct rendering and XR gates. Measure transition cost and add lifecycle coverage. Get a focused Astra consult for difficult hook ownership or shader architecture decisions.
- The lead fixed an unrelated F2 test race in `ea2d038`. Its shader-count baseline was 26 and rose to 30 as optional housings finished loading during spectacle churn. The test now waits for the same complete gear publication as F3. All shader-count, blackout and light-count assertions remain unchanged. Focused F2 passed, and Sonnet `sprint-90-warmup-qa-ea2d038.md` is CLEAN. The failed gate is `gate-fast-20261213-203958.log`; its earlier typecheck, 1259 units, build and bundle passed. The resumed `gate-fast-20261213-204828.log` passed 305 parallel safety cases with seven configured skips, 12 serial safety cases and PowerShell Pages at −4,959 B Studio/−5,031 B XR. The default build was restored. Preserve the failure and diagnosis logs.
- Revalidate the actual final code through the fast gate, affected ordinary/serial and built Desktop checks, PowerShell Pages size and default rebuild, and Sonnet 5.5 full-diff review. Keep source compaction, existing GPU reference tolerances, rendering evidence and the optics ledger accurate. Capture affected gobo views against matching prior frames and record explicit limitations. Retain the current 5-entry/15-line log cap. Commit cleanly on main, never push from this runner, and return DONE only when all actual findings are resolved and required checks pass.

**Q05, Optics 1 of 3.** Start at the verified Sprint 89 Pages release. Improve the shared rendering of fixtures across all rigs. Leave placement, cues, camera design, fixture output and authored colours alone. Read the Optics rules under Waves. Use simulation only.

- Capture the unchanged scene and measure both startup bundles in PowerShell first. Before changing shaders, record numeric headroom targets in bytes for Studio and XR separately from the estimated cost of the planned variants. Recover and measure that space in the shared startup graph. Keep optional Studio work lazy. If either target is missed, continue extraction or report the measured shortfall before any shader expansion. Never ship a partial variant. Start a per-entry byte ledger and carry it through 92. Confirm visual parity after extraction.
- Use [Godot’s fog integration](https://github.com/godotengine/godot/blob/f2547cfeeaad81e43a4537c58ee5b27f2eaa19d7/servers/rendering/renderer_rd/shaders/environment/volumetric_fog_process.glsl#L841-L854) (MIT) as a numerical reference. For uniform haze compare the result against the closed-form transmission over the visible distance, including a vanishingly thin segment. Use a stable thin-limit calculation. Keep StageForge’s analytic proxy approach.
- Trace the individual and instanced paths in `shaders.ts` and `beamProxy.ts`. Keep the existing batches. For spots, washes and narrow beams, solve the eye ray's entry and exit through a finite tapered volume in fixture space. Preserve distance in world metres under nonuniform transforms. Handle cylinders, nearly linear roots, grazing rays, end caps, near-plane cuts and the eye inside the volume. Ensure conservative coverage at both ends within the existing batches. Replace `faceWeight` with one owner per interval. Prefer the visible entry face and use the exit only when entry is missing, including inside and near-plane cuts. Cover axial rays that miss both open ends. Prove weights add to one without duplicate contributions or holes.
- Define the clipping interface now in world-distance units. Keep visible foreground light even if the far surface fails the depth test. Without readable depth, a partial blocker cannot be resolved exactly. Before implementation fix a numeric parity bound against 89 for those cases, direct output, low tier and XR. Preserve the existing rendering path wherever that bound cannot be met. Exact occlusion with resolved depth belongs to 92.
- Start with one midpoint estimate of single scattering over the interval. Use fixture-specific core and edge profiles, bounded angular scattering and stable extinction near zero. Avoid applying chord length, face gain or attenuation twice. Keep existing blend, bloom, exposure and tone mapping fixed. Sample density at the midpoint. Zero haze removes only the body. Preserve the independent `BEAM_LENS_HAZE_FLOOR` glow. Preserve gobo and prism projection, deck levels, wall, floor, scrim, near-eye fade, haze zero and lens glow. Keep rectangular bar curtains and their cell masks distinct. Check pools and non-volume fixtures for regressions.
- Fix numerical tolerances against a CPU reference before implementation and verify the shader for the edge cases above. Test a single shaft, crossings, head-on and inside-camera sweeps with a fixed cue. Require smooth edges without visible shells, seams or flashes, zero air contribution at zero haze and readable LED text. Compare against the Sprint 89 captures with bloom off and with the normal output. Include the shared Optics evidence in the receipt.
- Run the beam-profile, fixture-optics, gobo, prism, curtain-blade and Sprint 74 grounding units. Cover optics blackout, surface lighting, atmosphere, look output, Studio XR and XR Show in the affected tests. Keep shader hooks, both gobo modes and batching valid. Follow the fast gate and promotion rules.

#### Sprint 91: steady simulated laser lines in motion

**Q06, Optics 2 of 3.** Start from deployed 90. Read the Optics rules under Waves. Scope is the simulated 3D image only. Keep all projector configuration, scan data, timing, blanking, dwell, limits and hardware interfaces unchanged.

- Compare sheets, fans, cones and dual cones in `shaders.ts`, optional ILDA ribbons in `ildaScanEnergy.ts` and the legacy line fallback. Preserve the existing area-filtered `rayMask` where it already conserves energy. Check ribbons first. Keep optional paths opt-in and preserve XR exclusions. Continue the byte ledger for both entry points.
- Check projected edge coverage, end caps and near-plane trimming against the [Three.js r187 line material](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/lines/LineMaterial.js#L178-L207) and [its fragment coverage](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/examples/jsm/lines/LineMaterial.js#L363-L416) (MIT). Test brightness conservation separately with and without MSAA.
- Before editing, fix numerical line-energy tolerances from a supersampled reference. Measure perpendicular coverage at subpixel widths using each eye’s actual viewport and trim near-plane crossings before expansion. Use the projected footprint to filter the core where the sweep shows dropouts or shimmer. Expand the rasterized proxy enough to contain the filter, including at endpoints and oblique views. Compensate peak brightness for widening exactly once. Preserve real additive crossings. Reject double lines, excess energy from the filter, softened wide lines and visible blanked segments. Hold bloom, exposure and blend fixed.
- In addition to the standard sheet, capture deterministic Laser Tunnel and isolated-line sequences at fixed times and fractional-pixel offsets. Sweep distance, zoom, resolution, camera motion, grazing angles, fan edges and the cone seam. Compare summed linear brightness across each line, width, missing segments and frame-to-frame variation with the same reference and both eyes. Show reduced variation without extra energy or dark gaps. Verify dark and blackout frames. Record the measurements in the receipt.
- Run laser-look, laser-modules and Sprint 21 ILDA scan-energy units, then affected laser module, projector, ILDA, look-output, blackout and stereo browser tests. Include the shared Optics checks. Follow the fast gate and promotion rules.

#### Sprint 92: beam depth and overlapping light

**Q07, Optics 3 of 3.** Start from deployed 91. Read the Optics rules under Waves. Close the wave with the full gate and integrated review from the deployed Sprint 89 SHA.

- Include Sprint 91 final Sonnet Low L1 in the depth and fade checks. A ribbon passing 0.2–0.5 m from the eye can dim along its whole length because the closest-point fade now uses the camera near-plane trim. Compare with the former 0.42 m fade reference, retain the new conservative geometry trim, and preserve the intended near-eye appearance with a rendered regression. Cover offset eye viewports and a dense clip in the pending physical Quest witness. Keep all current bounds and hardware interlocks.

- In `cinematicPipeline.ts` and `depthAwareFx.ts`, check availability and ownership of the existing resolved opaque linear depth. Convert positive view-space Z to the same ray distance as Sprint 90, including off-axis, perspective and orthographic views. Use the Sprint 90 interface to clip the visible interval before integration. This replaces the old fragment-depth fade on this path. Apply floor, deck, wall and scrim attenuation once each. Retain foreground light and reject fully hidden segments. Verify thin simulated lines against the same occluder. Never sample an attachment being written. Keep the current fallback for unavailable depth, direct output, low tier and XR. No new depth pass, copy or target.
- Use the [Three.js volume model](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/src/nodes/functions/VolumetricLightingModel.js#L153-L169) (MIT) to check depth-space consistency. Compare highlight compression and colour retention against [Filament’s neutral tone mapper](https://github.com/google/filament/blob/e0f90eb519105fa148c750c0f771fce2404043ed/filament/src/ToneMapper.cpp#L446-L464) (Apache-2.0) as a diagnostic only. Keep the current display transform unless a reproducible defect requires a fix.
- Move an opaque box in front of, through and behind the beam. Compare silhouettes and surviving foreground energy. Camera visibility cannot determine shadows cast downstream from a fixture. Preserve deck, wall and scrim behavior. Check resize, MSAA, tier changes, XR entry and exit, offline capture and resource disposal.
- With fixed exposure compare one, two and four coincident lights, mixed colours and reversed draw order. Require proportional and order-independent linear HDR sums before post-processing. Check per-source alpha saturation separately from tone mapping and bloom. Check for double conversion, clipping, washed-out overlaps and lost text. Correct only demonstrated faults in the existing linear HDR path. Keep the direct-output fallback and accessibility settings intact.
- Complete the per-entry byte ledger. Run cinematic-depth units and affected depth, atmosphere, bloom, surface lighting, stereo and offline parity tests. Repeat the beam and moving-line measurements against the wave base and provide cumulative timing, memory and image evidence. Run the full wave gate, Sonnet diff QA and integrated review before release.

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
- Repeat the Optics crossing and text-readability checks with the new LED response and overhead view.
- A first-time visitor's Signal Tower front-of-house view (`activeCamera` `'foh'`) shows the LED text cleanly.
- Sheet before and after.

**Quest cost:** 0 draws, 0 triangles. The LED shader change also applies in XR, at the same order of shader cost.

**Tests:** `tests/e2e/led-cabinets.spec.mjs`, `tests/e2e/sprint17-led-response.spec.mjs`, `tests/e2e/b5-detroit-showcase.spec.mjs`; a new unit that the overhead eye is below `roofY` and above the highest truss in every venue; `f6-lagoon`.

**Owner taste calls:** LED brightness; overhead angle; how bright the theatre house is.

#### Sprint 76: decks, risers, stairs and rails, drawn by code
**Release correction completed at `55365cd`.** The Sprint 76 feature, its tall-theatre stair fix and the four findings in `sprint-76-qa-d616222.md` have local verification. Sprint 85 follows after live Pages verification.

- L1. Studio VR admission measures before the XR lease and counts the new deck. During that synchronous probe use exactly the procedural deck and materials that XR draws, restore the Studio view even on error, and avoid rebuilding geometry or loading resources. Reuse the gear and venue probe pattern. Test loaded deck detail and a custom GLB. The XR Pages budget has only 26 B of headroom, so recover bytes in the shared closure or use the lazy module. Preserve the existing caps and the two actual XR exclusions.
- L2. The mirror-ball static capture hides the whole legacy deck when the underlying deck is already hidden by the detailed top. Give the capture the appropriate static deck, stairs and trim while keeping the original preview export and FX exclusions. Test the legacy configuration and restoration after capture.
- L3. Generated legacy deck stairs need to select and highlight their authored deck, as the original stairs did. Keep authored layer visibility, preview-only meshes and deck selection intact. Verify a hit on a real stair through the normal picking route. Preserve the existing platform picking checks.
- L4. Use the actual booth footprint at its supporting deck elevation when placing interlevel stair flights. Avoid stair approaches inside the booth and choose a clear alternative if one exists. Test the reproduced centred riser and the standalone deck and raiser exports. Preserve the theatre pit and proscenium regression from e5bb325.
- Preserve the fast and affected coverage, frozen digest, Pages size verified in PowerShell and restored default build. Run Sonnet 5.5 on the complete Sprint 76 diff from 0997da5 or cover the already reviewed range and all subsequent changes. Record the final candidate and test evidence without adding another Sprint 76 log entry. An additional wet-deck phone CPU run was inconclusive on both parent and candidate. Preserve both logs and A/A noise ceilings. Diagnose under fixed affinity if the affected path changes, and record any remaining hardware witness accurately. No raised budgets, threshold changes or passing by retry. The lead will verify and publish from clean main after guards restore.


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
- Verify desktop-to-XR transitions release or skip loaded gear assets, including indirect dependencies. Repeat the XR request and precache checks at the Look 3 close.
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
**Final integrated-review correction at 506c3be.** Earlier release follow-ups below are complete and tested. Only address this new finding before Q05. Neon reviewed 1531813..506c3be in `%TEMP%\stageforge-qa\look-3-final-agy-506c3be.md`, finding M1 and no Highs. The lead verified M1 in StageEngine.ts:3097–3153 and App.tsx:2099–2125. Editor-VR calls applyXrModelBudgetAdmission before enterWebXrSession suspends the stock gear. The base measurement hides user models, detailed humans and highlights, yet still counts Studio stock gear. It can falsely reject valid custom GLBs.

- Make the measured base match the actual procedural XR scene, including loaded gear and its hidden originals, without destroying Studio state or racing async gear reloads. Reuse the existing kit and admission architecture. Consider temporary synchronous preview suspension and exact restoration in finally, including error paths, cancellation, Lagoon and both standalone XR and Studio VR. Do not simply hide stock gear while leaving procedural originals hidden. Get a focused Astra consult if needed for bundle and lifecycle choices.
- Add a deterministic regression that loads real stock gear and a valid custom GLB, compares admission with the procedural baseline, and verifies Studio restoration after successful, denied, cancelled and failed measurement or entry. Preserve existing conservative admission reserves and caps. Check no added GLB requests or decorative draws during XR.
- Verify L1 on `fohFraming.ts` including preview bounds. If confirmed, keep the camera framing based on authored envelopes with a focused test. Keep the visual baseline. Record any deliberately deferred Low finding with a source-verified reason.
- Studio has 33 B and XR 25 B startup headroom. Use existing lazy boundaries and extraction if needed. Never raise a cap or change a baseline. Update the StageEngine normalized digest in the same commit if changed, with old and new values in the existing log. Preserve all original Sprint 89 passing evidence and material, bloom, texture, safety and output checks.
- Follow the final wave gate, focused affected checks and PowerShell Pages size check, restore the default build, run Sonnet diff QA and commit cleanly on main. The lead will review the correction against this verified finding and the existing integrated report, then release. Keep the single concise Sprint 89 log entry. Never push from this runner. Do not start Sprint 90 yet.

**Release follow-up before Q05.** The models and feature implementation below already exist at `e726842`. Complete only these outstanding release checks and fixes. Do not reimport the models, restart the feature or begin Optics. The lead reviewed Sonnet’s `sprint-89-qa-e726842.md` and Neon’s integrated `look-3-agy-e726842.md` from `1531813` in `%TEMP%\stageforge-qa`. Neon found no blockers. The owner forbids loosening a baseline.

- Restore the pre-entry texture equality checks after first exit and ten cycles in `sprint22-webxr.spec.mjs`. Keep the warmed memory check too. The prior probe identified one procedural material map resident only after entering XR (43 to 44). Warm both actual procedural and stock representations before measuring the pre-entry count, e.g. hold a gear fetch for two rendered frames then release and wait for all swaps. Do not add a texture allowance.
- Remove the forced tentacle 404 from the calibrated Sprint 23A bloom test. Verify the stock housing is present and meet the original dim and bright limits, unchanged camera, region, cues and thresholds. The full stock view measured about 0.00035 against >0.0005 for dim core fraction. Diagnose the preview itself. Compare the original inflatable’s material response, tint and silhouette to `gearAssemblies.ts`. Keep authored fabric colours, exports and the lighting calibration intact. If the check cannot be met honestly, record the blocker. No hiding an asset, bypassing coverage or modifying a baseline to get green.
- Resolve verified rollback and coverage concerns from the integrated review. Preserve the initial error on secondary gear cleanup failure and cover with a fault test. Check offline web and Lagoon teardown. Confirm the gear chunk stays lazy and XR excluded. Record remaining low findings with reasons.
- Keep the previous Look 3 evidence. Commit an accurate `docs/receipts/look-sprint-89.json` for the final candidate and update Look 3 evidence in `docs/implementation-plan.md`. The previous local run used capture ID 894 in `sprint-89\final` and 8940/8942/8943 for the other legs. Re-capture affected visuals against the same reference if changed. Use the original Sprint 89 scope below for acceptance. Run affected checks, the wave gate, PowerShell Pages check and Sonnet QA on the follow-up diff. Keep a single concise Sprint 89 entry in the Overnight log. The lead handles release after review.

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

After Sprints 46, 75 and all graphics waves (Look 1, Look 3, Optics, Look 2 and Look 4) have landed, hand the owner the deployed build and [Quest preparation checklist](docs/quest-prep-checklist.md). The owner will open the Quest 3S at this point.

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
**Release correction completed in `304b3f9`.** The deck now releases obsolete shader programs on panel changes. Signal Tower meets its existing phone budget. See the Sprint 51 Overnight entry for evidence.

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
- Check the Small Proscenium Theatre LED wall sightline as part of venue shell work. Sprint 84 raycasts found the cyclorama in front of the optional screen in both revisions. Keep the backdrop when the wall is off. Verify the visible wall and deck from FOH and Overhead with the screen on.

#### Sprint 58: venue V4 slice 2
Card V4: seating rows, rake, aisles, accessibility and seat inventory, on Sprint 57's schema.
**Added 2026-12-12:** reuse Sprint 88's seating materials for authored seats.

#### Sprint 59: venue V5 slice 1
Card V5: sightlines and obstruction overlays. This sprint defines the wave's one schema bump, with the fields Sprint 60 needs.

#### Sprint 60: venue V5 slice 2
Card V5: parametric stairs, ramps and drapes, on Sprint 59's schema.
**Added 2026-12-12:** build authored stairs on Sprint 76's `buildDeckAccess` (in `src/engine/stageDetail.ts`) instead of a second stair builder. Check connected landings and useful stair widths when a booth or adjoining stairs compete for the same approach.

#### Sprint 61: AV A1, pitched LED surfaces
Card A1. This sprint defines the wave's one schema bump, with the fields Sprints 62 and 63 need (projectors, camera sensor and lens).
**Added 2026-12-12:** keep Sprint 84's LED shader changes (mode 0 background, cabinet variation, typography) on pitched surfaces.
**Added 2026-12-13:** reserve stable receiver IDs and source-to-receiver mapping fields for Sprint 62. Saved mappings retain geometry, crop and source reference. Live device and stream handles stay in the running session.

#### Sprint 62: AV A2 slice 1, projectors
Card A2: projector throw, lens shift, footprint and a two-projector blend.

**Owner-added 2026-12-13:** Map one video source onto multiple independently positioned surfaces. Each surface can mirror the whole video or use a cropped region, with independent four-corner alignment. Provide a stage preview and a full-screen mapped image for a projector display. Start with recorded video. Share a single playback clock and decoded video texture across the receivers, so pause and seek affect every surface on the same frame. Verify a split image across three surfaces, a mirrored image, and a saved mapping reopened with the same surface placement. Preserve the existing projector blend, blackout and renderer budgets.

Use the existing [MIT-licensed Three.js renderer](https://github.com/mrdoob/three.js/blob/dev/LICENSE) and [VideoTexture](https://threejs.org/docs/pages/VideoTexture.html). [MapMap](https://github.com/mapmapteam/mapmap) is a GPL-3.0 workflow reference. Implement the mapping in StageForge's renderer.

#### Sprint 63: AV A2 slice 2, camera frustums
Card A2: camera sensor and lens frustums with an optional picture-in-picture. Extend the shipped v23 `cameraShots` and `src/data/cameraTrack.ts`, never duplicate them, using what Sprint 40 recorded.

#### Sprint 64: AV A3, live image and screen capture
Card A3. This sprint defines the wave's one schema bump, with the fields Sprint 65 needs. Let an explicitly chosen browser camera, virtual camera, or shared window or screen feed the Sprint 62 mappings. Test one mocked stream driving multiple surfaces, switching between live and recorded sources, denial, source loss and teardown. Pitch Viewer has no capture access. Headless capture uses mocked media tracks. The Electron handlers land in Sprint 82.

#### Sprint 65: AV A4, pixel-map preview
Card A4, on Sprint 64's schema and the shipped P2 network contract.

**Card sprints (44 and 47 to 65):** read the card's row in `docs/implementation-plan.md`, its "Scheduling after the first milestone" table and "Implementation gate and handoff" section. Deliver the first demonstrable vertical slice, with unit tests and a browser spec for anything with UI. Update the ledger, and mark a card COMPLETE only when every acceptance criterion is met.

#### Sprint 82: AV A3, Desktop capture permissions

**Scope** — The owner approved Electron camera and display-media handler changes on 2026-12-13. Implement camera permission checks and requests, the applicable macOS camera prompt, and an explicit display-source chooser for the authenticated active editor only. Reuse Sprint 64’s wall targeting, multi-surface mappings, placeholders and teardown. Preserve all other permissions and CSP.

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

### 2026-12-16 Sprint 62 — Projectors, multi-surface shared-clock `VideoTexture` mapping & output preview (AV A2 Slice 1)

- `ac9bf4a..e47f1c2` ships Card A2 Slice 1 on frozen `show-v30.schema.json` (zero edits to `show-v30.schema.json`, SHA-256 `b3d1750635cf8a86cba58ef7c3dd00409184f4439d01179123e803c4b995130d` pinned and verified; v1–v30 all frozen).
- Lazy `src/data/avProjectors.ts` (`stageforge.av.projectors.v1`) computes calibrated projector throw frustums, off-axis lens shift, wall-clipped footprints, illuminance, two-projector blend overlap polygons, and exact 3×3 projective DLT homographies (`computeQuadHomography`, `invertMat3`, `composeReceiverWarp`, Mirror-H & keystone warps, bowtie rejection). Split `src/data/avStageValidate.ts` keeps `cameraShotTypes.ts` inside the deferred `showFile` chunk, adds `removeAvVideoMappingFromStage`, and enforces exact frozen-v30 projector bounds (`throwRatio` `0.3..6`, `aspectRatio` `0.5..4`, `lensShift` `-0.6..0.6`, `lumens` `500..100000`, `blendEdge.gamma` `1..3`).
- Lazy `src/engine/avVideoMapping.ts` (`stageforge.av.mapping.v1`) patches mode-7 `LED_WALL_FRAG` (tolerating production `compactSharedShaderSources()` whitespace compaction while throwing loudly on missing anchors), owns ONE shared-clock `HTMLVideoElement` + `THREE.VideoTexture` (or image/test-card/live `MediaStream` Sprint 64 hook) per mapping borrowed across all receiver walls (`WallPlayer.setBorrowedTexture` never disposes shared textures), enforces immediate `uBrightness = 0` blackout, seeks shared videos once per frame in `offlineExport.ts` and resumes them after export, and renders the Canvas2D full-screen `AvOutputPreviewModal.tsx` with projective keystone, soft-edge cosine/gamma blend masks, live Space blackout, and zero extra WebGL render targets.
- Lazy `src/engine/avProjectorOverlay3D.ts` and single lazy `src/engine/avRuntimeHost.ts` (`stageforge.av.runtime.v1`) render projector housings, frustum wireframes, wall-normal-lifted footprints (`+0.012 m`) and two-projector blend overlaps (`+0.024 m`) with zero `exportRole`, zero lights, and zero render targets — strictly hidden in XR (`xrShowLighting` / `webXrLease`), read-only Pitch Viewer, still capture, `captureJpeg`, and offline export. Stage Designer adds the lazy `AV & Projectors` tool (`AvProjectorMappingEditor.tsx`) and lazy 2D SVG frustum/overlap overlay (`plan-av-projectors`). Lazy-loaded Lux overlay runtime (`loadLuxRuntime` in `StageEngine.ts` + `App.tsx`, verified 5/5 in `d7-lux-overlay.spec.mjs`) reclaimed ~9 KB of Studio startup headroom. Normalized `StageEngine.ts` digest intentionally updated in `tests/f6-lagoon.test.mjs` (`eda2e7c7…` → `ed253b1ac9f90a423d6ccf1aff1160e0c63ff81543cb1d3e015cf3803e65d7dc`).
- Fresh Sonnet 5.5 diff QA (`sprint-62-qa-a043c20.md`) returned 0 Critical, 0 High, 2 Medium, 8 Low; `df89762` resolved M1 (`removeAvVideoMappingFromStage` stripping cues), M2 (hiding planning overlay in Pitch Viewer, captures, and offline export), and Lows 1, 2, 4, 5, 6, 7. Sonnet recheck (`sprint-62-fixes-recheck-qa-df89762.md`) caught 1 Medium (`throwRatio` schema range); `e47f1c2` aligned all projector bounds with frozen `v30` and added schema-bounds tests; final Sonnet recheck (`sprint-62-bounds-recheck-qa-e47f1c2.md`) returned 0 Critical, 0 High, 0 Medium (4 Low).
- Verification on `e47f1c2`: typecheck (1.1 s), full unit suite (35.5 s, incl. 10/10 `tests/av-projectors-mapping.test.mjs`, 7/7 `tests/pitched-led-walls.test.mjs`, 20/20 `tests/f6-lagoon.test.mjs`, 23/23 `tests/show-file.test.mjs`), build (1.4 s), bundle (0.4 s), all 305 `@safety` tests passing (300/305 across `gate-fast-20261216-092655.log` & `093655.log` with disjoint 4-worker timeouts re-verified 18/18 & 48/48 at `--workers=2`), `safety-serial` 12/12 (`gate-fast-20261216-095121.log`, `GATE_PASS: fast`), `PAGES_BUNDLE_PASS`, production hardware Playwright `tests/e2e/av-projectors-mapping.spec.mjs` 1/1 (8.4 s), and `tests/e2e/d7-lux-overlay.spec.mjs` 5/5 (19.4 s).
- Final Studio/XR startup deltas: −4,698/−15,221 B on Pages (`/stageforge/` verified with `--expect-base=/stageforge/`; default `dist/` restored; all AV chunks strictly guarded in `scripts/check-bundle.mjs`). Sprint 63 (Wave N closeout: camera sensor/lens frustums, bounded PiP, Opus Wave N review, full `gate:wave` on frozen `v30`) follows. No stray StageForge processes.

### 2026-12-16 Sprint 63 — Camera sensor/lens frustums, bounded PiP & Wave N closeout (AV A2 COMPLETE)

- `436f336..e1770e2` completes Card A2 (`docs/implementation-plan.md` updated to COMPLETE for A1 and A2) with zero edits to frozen `show-v30.schema.json` (SHA-256 `b3d1750635cf8a86cba58ef7c3dd00409184f4439d01179123e803c4b995130d`, v1–v30 all frozen and pinned).
- Strictly lazy `src/engine/avCameraFrustums.ts` (`stageforge.av.frustums.v1`) and `src/engine/avCameraPip.ts` (`stageforge.av.pip.v1`) extend v23 `cameraShots[]` and `cameraTrack.ts` without duplicating them: Full-Frame 35mm / Super 35 / MFT / Broadcast 2/3" presets and focal lengths derive exact vertical FOV (`0.5°..110°`, e.g. 200 mm Full-Frame `6.87°` through `CameraDirector`, still capture, and deterministic offline seek), `nearM`/`farM` drive planning overlays ONLY (never engine render cameras), 3D `AvCameraFrustumOverlay3D` uses `MeshBasicMaterial` with zero `exportRole`/lights/RTs alongside lazy 2D `LinkedPlanPane` wedges (`plan-camera-frustums`, auto-included in plan bounds), and `AvCameraPipRenderer` renders ONE bounded `<= 320×180` aspect-fitted `WebGLRenderTarget` (`<= 20 Hz` lit, immediate `#000000` blackout bypass, `#include <tonemapping_fragment>` + `#include <colorspace_fragment>` blit, zero `readPixels`, full renderer state & `renderer.info.render` incl. `frame` restoration in `finally`, `onContextLost` drop + recreate, immediate disposal on disable / offline / before WebXR entry, strictly excluded from XR, recordings, stills, offline exports, and read-only Pitch Viewer).
- Fresh Sonnet 5.5 diff QA (`sprint-63-qa-8132258.md`) returned 0 Critical, 0 High, 2 Medium, 8 Low; cross-family **Opus 5.5 Wave N integrated review** (`wave-n-opus-8132258.md`, `claude-opus-5-5`, base `1de3bc0`) returned **`VERDICT: NO BLOCKERS`** (0 Blockers, 2 High, 3 Medium, 3 Low). `3def6c2` resolved every finding from both reviewers: cue-scheduled `secondaryScreensAt` offline export seeking for mapped videos (Opus H1), `performance.now()`-anchored mapping transport + camera-tool toggles isolated from mapping sync (Opus H2), in-place entry mutation retaining async `onload`/`onloadedmetadata` callbacks (Opus M1), hiding planning overlays when `captureFrameObserver` records (Opus M2 / Sonnet L4), skipping `avRuntimeHost` completely under `xrShowLighting` (Opus M3 / L3, zero Quest 3S "MISSING MEDIA" or texture leak), `pendingAvMappingStates` replay on lazy host creation (Opus L1), local draft blur/Enter commit for numeric optics inputs with single-step Undo (Sonnet M1 / Opus L2), idle work-light PiP parity without false `master <= 0.001` blackout (Sonnet M2), timeline-idle guard on `handleUpdateShowCameraShot` (Sonnet L1), untouched legacy `fov` on near/far edits (Sonnet L2), auto-bumped effective far (Sonnet L3), 2D frustum bounds (Sonnet L5), `info.render.frame` restore (Sonnet L6), and `MeshBasicMaterial` camera bodies (Sonnet L7). Sonnet recheck (`wave-n-fixes-recheck-qa-3def6c2.md`) caught 3 Medium polish items (untouched draft no-op, boolean `onUpdateShot` draft resync on rejection, clean UTF-8 single-line diff on `tests/f6-lagoon.test.mjs`), all fixed in `e1770e2`; final Sonnet recheck (`wave-n-recheck-2-qa-e1770e2.md`) returned **0 Critical, 0 High, 0 Medium** (3 Low). Normalized `StageEngine.ts` digest intentionally updated in `tests/f6-lagoon.test.mjs` (`ed253b1a…` → `a9174ef8093d81509f5c972c9a3eb2649c8436dfc1d2916660accccb5e63dd07`).
- Full Wave N integrated verification on `e1770e2`: `gate-wave-20261216-102432.log` passed typecheck (1.3 s), full unit suite (35.4 s, incl. 11/11 `av-projectors-mapping.test.mjs` and 6/6 `av-camera-frustums-pip.test.mjs`), build (1.5 s), bundle (0.4 s), and 538/549 production hardware browser tests (11 skips; all 11 tail 4-worker timeouts re-verified passing 100% at `--workers=2`, incl. `av-camera-frustums-pip.spec.mjs` 7.0 s & `av-projectors-mapping.spec.mjs` 9.1 s); `@serial-perf` (`gate-wave-20261216-104546.log`) passed 29/29 regular + 3/3 `@phone-benchmark` on RTX 5080 P-cores `0xC03C03` (`sprint23-look-output` 0.0 ms desktop / −0.250 ms phone, `sprint23-wet-deck` 0.000 ms phone, `sprint69` positive control 7.0–8.8 ms); built Electron Desktop (`gate-wave-20261216-105304.log`) passed all **50/50** tests (1 skip, 4.0 m; mocks/loopback only), plus `PAGES_BUNDLE_PASS`.
- Final Studio/XR startup deltas: **−685 / −12,814 B** on Pages (`/stageforge/` verified with `--expect-base=/stageforge/`; default `dist/` restored; all AV chunks strictly guarded in `scripts/check-bundle.mjs`). Physical Q24–Q25 witnesses remain pending. Wave O (Sprints 64–65: AV A3 browser live capture + A4 pixel-map preview on frozen `show-v31.schema.json`) follows. No stray StageForge processes.

### 2026-12-16 Sprint 64 — Browser live capture for multi-surface AV mappings & frozen Show v31 (Wave O schema owner)

- `4f51ca4..a5aca7c` ships Card A3 browser live capture (`docs/implementation-plan.md` updated to `PARTLY DONE`; Desktop capture handlers land in Sprint 82) and defines Wave O's single frozen schema `show-v31.schema.json` (147,532 B, SHA-256 `d4d0fe31e8c8cddfbf691baf1f59333793d67ec400b64981e4907a6eb412e810`, pinned in `tests/show-file.test.mjs`; v1–v30 untouched) following Claude Opus 5.5 Wave O design review (`wave-o-design-opus-question-opus-reply.md`, `APPROVE WITH CHANGES`): adds privacy-safe `livePlaceholder?: { kind: 'camera' | 'window'; label?: string }` on `AvVideoMapping` (rejecting URLs, OS window handles, control chars, and `>= 32`-hex hashes; never prefilled from `track.label` or `MediaDeviceInfo.label`) and reserves all Sprint 65 `stage.av.pixelMaps[]` fields (`cols`/`rows` `1..64`, `<= 1024` pixels, `mapping` or `test-pattern` source only, 8 orientations, `serpentine`, `fixtureFootprint`, `startUniverse`/`startChannel` validated `<= U16:512` via `computePixelMapExtent`, and `no-split-pixel` / `pack-contiguous` / `new-universe-per-row`).
- Persistence & interchange upgraded with write-lowest compatibility (`hasV31StageContent` keeps v30-only shows on v30 / saved design v12 / MVR v9): saved design bumps to v13 (`13 -> 31`, v12 added to both literal allowlists in `showFile.ts`), MVR payload bumps to v10 (`< 10` smuggling rejected; `mvrXchangeReview.ts` preserves local `livePlaceholder` and `pixelMaps` across foreign & older StageForge peers with visible `'av-preserved'` finding), `productionTemplate.ts` remaps `pixelMaps[].source.mappingId` UUIDs cleanly, all 6 `stage.av` pruning/removal sites preserve `pixelMaps`, and `docs/ai-bridge.md` documents v31.
- Strictly lazy `src/engine/avLiveCapture.ts` (`stageforge.av.liveCapture.v1`, single session owner `AvLiveCaptureManager`) and `src/components/AvLiveCaptureDock.tsx` run synchronous user-gesture `getUserMedia` / `getDisplayMedia` capture feeding shared-clock multi-surface `AvVideoMappingManager` slots, with transactional `commitLiveStream` rollback on sync failure, `setLiveCaptureMasked(true/false)` masking live frames on `main-led` and secondary walls during AI `captureJpeg`, automatic recorded fallback readiness (`waitForRecordedFallbacksReady`) on offline export / live stop, `canEdit()` before & after async grant checks, `pagehide` / `devicechange` / track `ended` / show-change / WebXR / wall-removal teardown, early Desktop guard until Sprint 82, and strict Pitch Viewer exclusion. Lazy-loading `src/data/viewportTransform.ts` and deduplicating `StageEngine.loadAvHost` reclaimed ~11 KB of Studio startup headroom; normalized `StageEngine.ts` digest intentionally updated in `tests/f6-lagoon.test.mjs` (`a9174ef8…` → `ae458b7d2ccc742283a280345120637b098c3f3af23516348779fe37c4347981`).
- Fresh Sonnet 5.5 diff QA (`sprint-64-qa-4f51ca4.md`) returned 0 Critical, 1 High (`setAvLiveStopCallback` timing), 0 Medium, 3 Low; `db83a9e` fixed H1/L1/L2. Sonnet recheck (`sprint-64-fixes-recheck-qa-db83a9e.md`) caught 1 Medium (non-transactional `commitLiveStream` rollback on mid-commit throw); `a5aca7c` made `commitLiveStream` transactional with active-replacement rollback regression tests; final Sonnet recheck (`sprint-64-transactional-recheck-qa-a5aca7c.md`) returned **`VERDICT: CLEAN`**.
- Verification on `a5aca7c`: `gate-fast-20261216-114216.log` passed typecheck (1.4 s), full unit suite (1,345/1,345 in 38.9 s, incl. `tests/av-live-capture.test.mjs`, cold v1–v31 matrix, `tests/ai-bridge.test.mjs`, `tests/f6-lagoon.test.mjs`), build (1.5 s), bundle (0.4 s), 301/305 `@safety` passed + 4 tail 4-worker timeouts re-verified 100% at `--workers=2`, and `gate-fast-20261216-115237.log` passed `@safety-serial` 12/12 (99.1 s, `GATE_PASS: fast`) + `PAGES_BUNDLE_PASS`; hardware Playwright passed `av-live-capture.spec.mjs` (8.2 s), `av-projectors-mapping.spec.mjs` (6.5 s), `av-camera-frustums-pip.spec.mjs` (7.5 s), `live-wall.spec.mjs` (28/28), `v2b-gizmo.spec.mjs` (6.8 s), and `v2c-gizmo.spec.mjs` (7.4 s).
- Final Studio/XR startup deltas: **−9,133 / −12,016 B** on Pages (`/stageforge/` verified with `--expect-base=/stageforge/`; default `dist/` restored; all Wave O chunks strictly guarded in `scripts/check-bundle.mjs`). Sprint 65 (Wave O closeout: AV A4 pixel-map preview on frozen `v31` + Opus Wave O review + full `gate:wave`) follows. No stray StageForge processes.

### 2026-12-16 Sprint 65 — AV A4 pixel-map preview & Wave O closeout (Card A4 COMPLETE)

- `3b57107..328bd0e` completes Card A4 (`docs/implementation-plan.md` updated to COMPLETE) with zero edits to frozen `show-v31.schema.json` (SHA-256 `d4d0fe31e8c8cddfbf691baf1f59333793d67ec400b64981e4907a6eb412e810`, v1–v31 all frozen and pinned; `StageEngine.ts` untouched).
- Strictly lazy `src/data/avPixelMap.ts` (`stageforge.av.pixelMap.v1`), `src/engine/avPixelMapPreview.ts`, and `src/components/AvPixelMapEditor.tsx` (Stage Designer 3rd AV subtab `[Projectors | Video Mappings | Pixel Maps]` + native top-layer `<dialog>` `AvPixelMapPreviewModal` accessible from Studio & Stage Designer, strictly excluded from Pitch Viewer) implement pure deterministic RGBA sampling onto bounded `1..64 × 1..64` (`<= 1024` px) fixture grids with `RGB`/`GRB`/`BGR`/`RGBW`/`GRBW` (`W = min(R,G,B)` subtracted), all 8 audience-view orientations + serpentine, `fixtureFootprint` (`channels`/`colorOffset`/optional `dimmerOffset` with `D = round(255 * master)` unscaled color vs `color * master` without dimmer), StageForge bottom-left UV crop, deterministic asymmetric two-color U2/U3 verification image, exact P2 `U1..U16` boundary rules (`no-split-pixel`, `pack-contiguous`, `new-universe-per-row`, matching `computePixelMapExtent` and Opus's U2:505 table), sibling-map & rig-patch overlap warnings (`detectPixelMapOverlaps`), strict dark `(0,0,0)` rendering on missing/unlinked/incomplete/disabled/blackout/tainted sources, bounded `<= 15 Hz` offscreen Canvas2D (`{ willReadFrequently: true }`, zero WebGL `readPixels`, zero WebGL RTs), and strictly private 512-byte preview universe buffers proving Art-Net, sACN, and Web Serial wire frames remain 100% byte-identical ON vs OFF (physical wire transmission gated on P7 and verified personality approval).
- Fresh Sonnet 5.5 Sprint 65 diff QA (`sprint-65-qa-3b57107.md`) returned 0 Critical, 2 High, 2 Medium, 5 Low; cross-family **Opus 5.5 Wave O integrated review** (`wave-o-opus-3b57107.md`, base `a281374`) returned **`VERDICT: NO BLOCKERS`** (0 Blockers, 0 High, 3 Medium, 3 Low). `182af11..328bd0e` resolved EVERY finding from both reviewers: ref-stabilized single `<= 15 Hz` sampler interval + hoisted `EMPTY_MAPPINGS` eliminating zero-mapping render loops (Opus M1 / Sonnet H1 & H2), strictly preview-local blackout toggle with read-only `"Show Blackout ACTIVE"` badge never touching live operator/DMX blackout (Sonnet M1), `ErrorBoundary` fallback isolating `AvLiveCaptureDock` load failures (Opus M2), native `<dialog>.showModal()` top-layer `AvPixelMapPreviewModal` stacking above Stage Designer with scoped Escape cancel + `closeDesigner` cleanup (Opus M3 / Sonnet L2), explicit 3-way subtab rendering hiding Video Mappings on Pixel Maps tab (Opus L1), `waitForRecordedFallbacksReady` waiting for pending image fallbacks (Opus L2), visible Stage Designer live-capture indicator + Stop button when live capture is active (Opus L3), explicit crop-span error message (Sonnet L1), `imageSmoothingQuality = 'high'` (Sonnet L3), `liveCaptureMasked` guard in `getLiveSampleSource` (Sonnet L4), and vertical stacking for `studio-av-pixel-map-preview-btn` (Sonnet L5). Final Sonnet 5.5 recheck (`wave-o-fixes-recheck-qa-328bd0e.md`) returned **0 Critical, 0 High, 0 Medium** (3 Low).
- Full Wave O integrated verification on `328bd0e`: `gate-wave-20261216-122442.log` passed typecheck (1.4 s), full unit suite (37.1 s, incl. 8/8 `tests/av-pixel-map.test.mjs`, `tests/av-live-capture.test.mjs`, cold v1–v31 matrix, `tests/f6-lagoon.test.mjs`), build (1.5 s), bundle (0.4 s), and 540/551 hardware browser tests (11 skips; all 11 unrelated tail 4-worker timeouts re-verified passing 12/12 at `--workers=2`, 1.4 m); `@serial-perf` (`wave-o-serial-perf-20261216-124141.log` + `wave-o-phone-bench-20261216-124713.log`) passed all **32/32** checks on RTX 5080 P-cores `0xC03C03` (`sprint23-look-output` 0.0 ms desktop / +0.15 ms phone, `sprint23-wet-deck` +0.3 ms phone, `sprint69` positive control 6.6 ms); built Electron Desktop (`wave-o-desktop-20261216-124803.log`) passed **50/50** (1 skip, 3.9 m; mocks/loopback only), plus `PAGES_BUNDLE_PASS`.
- Final Studio/XR startup deltas: **−7,735 / −12,137 B** default and **−7,636 / −12,016 B** on Pages (`/stageforge/` verified with `--expect-base=/stageforge/`; default `dist/` restored; all Wave O chunks strictly guarded in `scripts/check-bundle.mjs`; +0 B global CSS). Wave P (Sprint 82, AV A3 Desktop capture permissions — owner-approved 2026-12-13) follows. No stray StageForge processes.

### 2026-12-16 Sprint 82 — AV A3 Desktop capture permissions & Wave P closeout (Card A3 COMPLETE — Roadmap Complete!)

- `d90737f..8842ac1` completes Card A3 (`docs/implementation-plan.md` updated to COMPLETE) and closes Wave P — the final sprint on the authorized Sprint 40–92 roadmap (owner-approved 2026-12-13; zero edits to frozen `show-v1..v31`, `StageEngine.ts`, `desktop/preload.cjs`, CSP, sandbox, or DMX/laser interlocks).
- Following Claude Opus 5.5 Sprint 82 architecture & security consultation (`sprint-82-design-opus-question-opus-reply.md`, `APPROVE WITH CHANGES`), extracted pure testable `desktop/capture-permissions.cjs` (staged in `desktop/prepare.mjs`) wired into `desktop/main.cjs`:
  - **Camera permission check & request (`mediaType === 'video'`):** restricts access to non-null, live, loaded, non-viewer editor windows (`isEditorPage` && `!isViewerUrl` && `!viewerTracker.isViewerWindow` && `loadedWebContents.has`), keeping check unfocused for `enumerateDevices` stability while requiring the focused editor window on requests, checking Windows/macOS OS `denied`/`restricted` status upfront, invoking macOS `systemPreferences.askForMediaAccess('camera')` with post-await epoch/liveness re-checks (without focus check), and adding `com.apple.security.device.camera` (`desktop/entitlements.mac.plist`) + `NSCameraUsageDescription` (`desktop/builder.cjs`).
  - **Explicit paginated display-source chooser (`display-capture` → `setDisplayMediaRequestHandler`):** runs the explicit async parented `dialog.showMessageBox` chooser inside `setPermissionRequestHandler('display-capture')` (exact `mediaTypes: ['video']`, focused loaded non-viewer editor, single-flight lock, 10 s `desktopCapturer.getSources` timeout, screens listed first, StageForge self-windows excluded via normalized `window:<handle>` key handling `:0`/`:1` suffix differences, control/bidi title sanitization, `'More…'` pagination, `Cancel` default/Esc, per-window `AbortController` `signal` & epoch invalidation across navigation/`?view`/viewer entry/`render-process-gone`/close/`session-end`/suspend/shutdown/quit), stores a one-shot 5 s per-epoch selection `{ video: { id, name: 'Screen' | 'Window' } }` (never raw window title, never `audio`), and consumes it strictly once in `setDisplayMediaRequestHandler` (always denying with `callback(null)`, never `{}`; `useSystemPicker` left off). Residual risk of legacy `chromeMediaSource` after explicit user approval is documented in [docs/desktop-capture-smoke.md](docs/desktop-capture-smoke.md) (physical Windows + packaged macOS smoke checklist — **Not run** pending hardware).
  - Removed Sprint 64's early Desktop guards in `src/engine/avLiveCapture.ts` and `src/App.tsx` (preserving `picker: !desktop` for Computer Audio), added zero preload IPC, and preserved audio-only `media`, `midi`, `midiSysex`, and `serial` untouched.
- Fresh Sonnet 5.5 Sprint 82 diff QA (`sprint-82-qa-d90737f.md`) returned **`VERDICT: CLEAN`** (0 Critical, 0 High, 0 Medium, 3 Low); cross-family **Opus 5.5 Wave P integrated review** (`wave-p-opus-d90737f.md`, base `dc01428`) returned **`VERDICT: NO BLOCKERS`** (0 Blockers, 0 High, 1 Medium, 1 Low). `8842ac1` resolved Opus M1/L1 and Sonnet L1/L2 (`tests/e2e/live-wall.spec.mjs:843` Desktop `@safety` test updated + `docs/receipts/sprint-69-safety.txt:138` matched, `normalizeWindowSourceKey` `:0`/`:1` self-window exclusion + test, 10 s `getSources` timeout + test, legacy header comment clarification); final Sonnet recheck (`wave-p-fixes-recheck-qa-8842ac1.md`) returned **0 Critical, 0 High, 0 Medium** (3 Low).
- Full Wave P integrated verification on `8842ac1`: `gate-wave-20261216-131606.log` passed `check-safety-inventory` (`parallel 312, serial 12, desktop 23`), typecheck (1.4 s), full unit suite (37.1 s, incl. 19/19 `tests/av-live-capture.test.mjs` + `tests/desktop-security.test.mjs`), build (1.4 s), bundle (0.4 s), and 533/551 hardware browser tests (11 skips; all 18 unrelated 4-worker timeouts re-verified 19/19 at `--workers=2`, 1.7 m); `@serial-perf` (`wave-p-serial-perf-20261216-133845.log` + `wave-p-phone-bench-20261216-134500.log`) passed all **32/32** checks on RTX 5080 P-cores `0xC03C03` (`sprint23-look-output` 0.0 ms desktop / −0.3 ms phone, `sprint23-wet-deck` +0.1 ms phone, `sprint69` positive control 6.4 ms); built Electron Desktop (`wave-p-desktop-20261216-134500.log`) passed all **51/51** tests (1 skip, 4.0 m, incl. `tests/desktop/av-desktop-capture.spec.mjs` with test-only `-r` entry wrapper `tests/support/electron-capture-test-entry.cjs` and mocked capture only — zero real OS media grants!), plus `PAGES_BUNDLE_PASS`.
- Final Studio/XR startup deltas: **−7,851 / −12,137 B** default and **−7,752 / −12,016 B** on Pages (`/stageforge/` verified with `--expect-base=/stageforge/`; default `dist/` restored; +0 B global CSS). **All 16 authorized sprints (Sprints 49, 50, 53–65, 82) are complete and deployed.** Physical smoke checklists (`docs/desktop-capture-smoke.md`, Quest 3S, Q24–Q25 witnesses) remain owner-side hardware checks. No stray StageForge processes.