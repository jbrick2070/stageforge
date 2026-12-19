# StageForge handoff: next improvement passes

## Mandatory quality gates

1. Run `scripts/qa-diff.ps1` (Sonnet 5.5) for every code sprint. Follow the current plan review rule.
2. **Frontier review on major decisions.** Get review from Astra, Fable, or Opus before implementing major design, architecture, schema, or sprint plan changes. Record the decision and verified findings.
3. **Final post-code diff.** Include a verified diff for all written and implemented changes from the reviewed base to the candidate SHA. For a candidate left in the working tree, include the full working-tree diff and new files for review. Record the exact candidate and test results.

Implement one sprint with tests, run its software gate, then review the final code and record the evidence. Commit locally only when the task calls for it. For an unattended round, append the results to the Overnight log before handing off to the runner.

**Push `main` after every round that passes QA** (standing owner approval, 2026-12-19). Keep runner push guards intact; never use `--no-verify`.

## Overnight run

Sprints 103 to 110 are done. Sprints 111 to 118, the Easy plan, are the current work. The plan is kept outside the repo, in the owner's `easy-plan` folder.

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
| Core 1 | `93,94,95,96,97` | Best picture right away: Detroit opening, stage light, effects on, smoky beams, Auto quality | None | 97 | Q40–Q44 |
| Core 2 | `98,99,100,101,102` | A show that feels alive: the camera follows the show, the DJ, live cameras, wristbands, act moments | None | 102 | Q45–Q49 |
| VR 1 | `103,104,105,106` | The headset show looks like the desktop: a lighter stage, real stage light, mirror-ball dots, a picture that stays smooth, the DJ and wristbands | None | 106 | Q50–Q53 |
| VR 2 | `107,108,109,110` | An easy headset visit: Detroit first, the show before the menu, Open on Quest, a visit report | None | 110 | Q54–Q57 |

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

**For Sprints 103 to 110, read "VR plan 103 to 110" and "VR rules for 103 to 110" first.** They win over this policy and the rules below wherever they differ.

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
4. **Commit and push discipline.** The agent pushes `main` after a round passes QA (standing owner approval, 2026-12-19), and never removes guards, changes the push URL, uses `--no-verify`, tags or rewrites history. Finish QA, commit the implementation and Overnight log locally, and return `DONE` only with a clean tree and green required checks. After the runner exits and restores its guards, the lead checks the final diff, review evidence and unchanged upstream, pushes `main`, verifies the remote SHA and checks the resulting Pages deployment before beginning the next sprint. No partial implementation or failed candidate is pushed.
5. **Safety.** No physical DMX or laser hardware is connected. Never arm real output. Only test doubles, isolated loopback and simulated fixtures may exercise output paths. Preserve arming, flash limits, output interlocks, laser and CO2 holds, emergency blackout and AI-bridge mutual exclusion. Keep Pitch Viewer read-only.
6. **Document integrity.** Validate untrusted data before installation or expensive allocation. Structural mutations execute the synchronous `stopLiveOutputBeforeStructuralChange` barrier, invalidate pre-flight acknowledgements and require fresh authorization. Preserve D2 Undo/Redo, durable references and the previous usable document on rejection.
7. **Schema ownership.** At most one new show-schema version per wave, defined by its first sprint with all later fields needed by that wave. Declare the actual next version, the minimum writer with each feature present, and the lower writer when absent. Allocate versions consecutively from the current registry. Avoid unused bumps. Version bundle assets independently where required.
8. **Compatibility.** Upon every show-schema change, export and cold-reopen a representative show for **every** previous version, initially v1–v24 and subsequently every released successor, plus the new version. Extend `tests/show-schema-loader.test.mjs` to exercise actual serialized writer output, cold readers, lowest-version selection, mixed fields, legacy fixture hashes and applicable bundle/recovery/MVR/Viewer/XR paths. Exercise offline schema availability. A parse-only fixture test is insufficient.
9. **Frozen files.** Released schemas never change. `tests/show-file.test.mjs` retains every published digest. If editing `src/data/presets.ts`, `src/data/demoLooks.ts` or `src/engine/StageEngine.ts` is necessary, update its normalized SHA-256 in `tests/f6-lagoon.test.mjs` in the same commit and log the path, reason, old digest and new digest. Never remove the freeze test. `src/schemas/show-v24.schema.json` remains immutable.
10. **Bundle budget.** Sprint 43 superseded the old 333 B Pages estimate: its [receipt](docs/receipts/sprint-43-schema-loader.md) left about 1,415 B of Studio headroom on `/stageforge/` (non-schema `+121 B` of 1,536 B). Sprints 44 and 45 have since used about 500 B. Measured 2026-12-12 after Sprint 66, `/stageforge/` base: `index.html` non-schema is -59 B against the baseline (**1,595 B left**) and `xr-show.html` +237 B (**1,299 B left**). Measure the Pages base from PowerShell, or with `MSYS_NO_PATHCONV=1`: Git Bash rewrites `/stageforge/` into a Windows path and inflates the figures by 220 to 240 B. `StageEngine` is imported statically by `App.tsx`, so engine, shader and geometry-builder code counts at startup; graphics sprints put new builders and loaders in lazy chunks (`src/engine/stageDetail.ts`, `src/engine/gearModels.ts`). Re-measure at pickup. The current limits remain +1,536 B against [the baseline](docs/receipts/wave-f-bundle-baseline.json), +80,000 B for the separately measured validator and 1,870,000 B for XR startup. Keep UI, importers, model data, codecs and optional render features lazy. Target zero added startup bytes. Recover space through extraction where necessary. Never raise a budget or move a baseline to pass.
11. **Rendering evidence.** From Sprint 83 on, use `node scripts/look-sheet.mjs --sprint N` and its `--compare` flag. Keep pictures in `%LOCALAPPDATA%\stageforge-overnight\look\sprint-N\` and commit only `docs/receipts/look-sprint-N.json`. Each visual sprint captures matching before-and-after pictures using fixed camera, cue, time, seed, resolution and tier. Use Arena Rock bright and dim cues, front row, FOH, side and overhead, plus relevant `z-crowd`, `z-truss`, `z-deck` and Detroit views. Use `stageforgeProbe.redrawAndCapture()` and `measureFrames()` with 60 warmup and 240 measured frames, counterbalanced A/B/B/A comparisons, CPU/GPU p50, p95 and p99, frame rate, calls, triangles and textures. Include feature-off cost, phone checks and disposal evidence.
12. **Quest budget.** At most **165 calls and 420,000 triangles per eye**, with the existing static admission reserve and stricter subordinate budgets preserved. The current peaks are in the table in "VR plan 103 to 110". Every Quest replacement must cost no more than the geometry it replaces. Measure the worst eye in both scenes after each relevant change. Desktop XR results are provisional until the Quest 3S witness. **XR gate:** new models, figures and decorative geometry load only when the engine is not the standalone XR show engine (`xrShowLighting` option, `StageEngine.ts:1275`) and no main-app WebXR session is active. Render tier alone does not protect Quest: `resolveRenderTier` returns `high` without a coarse pointer or small window. Check with `tests/e2e/xr2-show.spec.mjs` and `stageforgeXrShowProbe.xrBudgetPeak()`.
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

#### Core plan 93 to 102 (owner's re-baseline, 2026-12-16)

**What the owner decided**
- The best graphics show out of the box. New looks ship on. Nothing good hides behind a setting.
- Auto quality reaches for better graphics when the computer can take it.
- The app opens on the Detroit concert, in the classic theatre.
- Features are teased one at a time in short bursts. The combined look is saved for the payoff.
- Cool graphics first, efficient coding, small testing.
- The live site gets a visible improvement after every round, for early adopters.

**Who does what** (the same setup as Sprints 49 to 82)
- Gemini (AGY) leads and does most of the coding. Only Gemini commits and pushes. Its hourly task works down the list.
- Claude Sonnet 5.5 reviews every diff. It can also do simple jobs while Gemini isn't editing. Gemini checks that work before committing it.
- Unfinished work goes to Claude Fable 5.2 first: `ask-fable.ps1 -TaskFile <path>` in the starter code folder, from a clean tree, while Gemini isn't editing. It edits and tests but can't commit or push. Then Sonnet reviews the diff, and Gemini checks it and commits.
- Claude Opus 5.5 helps with hard coding problems and big decisions: `scripts\ask-advisor.ps1 -Advisor opus -QuestionFile <path>`. Claude Fable 5.2 helps with the really tough ones: add `-OpusModel fable`.
- No Codex while its credits are out. That rules out `scripts\overnight.ps1`, `-Advisor auto`, `-Advisor astra` and `-Reviewer astra`, which all call Codex.

**Rounds.** Ten cards, six rounds, in this order. Line numbers in the cards are from commit `7f04309` and move as sprints land, so find the symbol by name.
- Round 1: Sprints 93 and 94. The Detroit opening, a lit stage and the mirror ball.
- Round 2: Sprints 95 and 96. Good effects on for everyone, and smoky beams.
- Round 3: Sprint 97, with the full gate. Auto quality. This closes wave Core 1.
- Round 4: Sprints 98 and 99. A camera that follows the show, and the DJ.
- Round 5: Sprint 100. Live cameras on the side screens.
- Round 6: Sprints 101 and 102, with the full gate. Wristbands and act moments. This closes wave Core 2.

**One round, step by step**
1. Note the commit you start from. That is `<base>`.
2. Do the cards in order, starting from the starter code. Each card gets its own commit and runs only the tests it names. (Sprints 93 and 95 have two commits, because their step 1 goes in first.)
3. Review before the gate, so the gate runs once: `scripts\qa-diff.ps1 -Base <base> -Label "Round N"`. Check each finding against the code and fix the real ones, with a test for every bug. In Rounds 3 and 6 also run `scripts\wave-review.ps1 -Base <commit before the wave> -Label "Core 1" -Reviewer opus` (or `"Core 2"`).
4. Run the gate on the final code (see Testing).
5. Write one Overnight log entry for the round and commit it.
6. Push `main`. The owner approved a push after every round that passes (2026-12-16). Read the next cards while the site deploys. Before the next round's first commit, check that the live Studio and headset pages load the new build. If the live site is broken, undo the round with `git revert`, push, and log it.

**If a card is blocked,** undo its commits with `git revert`, log `BLOCKED` with the reason, and finish the round with the cards that passed. Skip any later card whose "Needs first" line names it, and tell the owner. If 97 or 102 is skipped, still run that wave's Opus review and full gate on what did land. If a round still fails its review or its gate, push nothing.

**Starter code.** All ten sprints have finished, tested code with their unit and browser tests, in `$env:USERPROFILE\.gemini\antigravity\scratch\stageforge-3d\starter-code` on the owner's PC. Its `README.md` says how to apply each patch. Apply it, check it against the card, test it, look at the pictures and commit. The card still decides what finished means. If the folder is gone, write the code from the card.

**Next, not carded yet.** Agree these with the owner before writing cards. They have no sprint numbers: 103 to 110 went to the VR plan.
- Thirty more real light models.
- The MIDI desk on every show.
- The lighting desk (any light or group, cue timing, effects, several cue lists). This needs one new saved-show version.
- Real lights answer a console.
- Multicast sACN and a day of testing with a real console.

#### Core rules for 93 to 102

Read this before the card. For these ten sprints, the Core plan and these rules win wherever `AGENTS.md` or the rest of this file says something else. That covers:
- who codes, and which advisor and reviewer options to use;
- one review and one gate for each round, with the review first, and Opus for the wave review;
- rerunning timeouts (Testing 5), the pictures, and how often the headset check runs;
- the push after every round that passes;
- new looks that ship switched on.

Everything about safety, saved show versions, the Quest budget, the startup size, licences and git history still applies in full. `docs/implementation-plan.md` isn't used for these sprints.

**Building**
1. One card, one visible change. Do the steps in order. If the code no longer matches a step, log what differs and do the smallest version that still gives the visible result. If a step can't be done safely, use the card's "If it runs long" version. That counts as the finished card. Log what was left out.
2. The new look ships on. Add no settings or menu toggles. The "before" picture comes from the commit before the sprint (in Sprints 93 and 95, from the commit after step 1).
3. No change to the saved show format, physical output, arming, blackout, the flash limiter, Electron permissions, the service worker or CI. If a card seems to need one, the card is blocked.
4. Every new light or effect goes dark on blackout, follows the master level, and never changes faster than 3 times a second.
5. Put larger new code in a lazily loaded file. Small edits to files that load at startup are fine, up to the size the card gives. The gate fails at +1,536 B over the baseline. With all ten patches in, the Studio page is about 7.6 KB under its baseline. The headset page is 631 B over, so it passes with a warning and has about 0.9 KB left. Don't add to files it loads beyond the patches. Watch out for three.js: all of it sits in one startup file, so a three.js class that nothing else uses adds to startup even when only a lazy file uses it. New geometry and effects must not load in the standalone headset show (`xrShowLighting`) or during a WebXR session.
6. Numbers marked "starting value" may be tuned from the pictures. Change one at a time, with at most three tries. Every other number in a card is fixed.
7. After editing `StageEngine.ts`, `presets.ts` or `demoLooks.ts`, put the new hash in `tests/f6-lagoon.test.mjs` in the same commit. `update-hash.mjs` in the starter folder does it for you. By hand, this prints the hash:
   `node -e "const c=require('crypto'),f=require('fs');console.log(c.createHash('sha256').update(f.readFileSync('src/engine/StageEngine.ts','utf8').replace(/\r\n/g,'\n')).digest('hex'))"`

**Testing**
1. While coding, run `npm run typecheck` and only the unit files the card names, plus `tests/f6-lagoon.test.mjs` after editing a file it pins: `node --import ./tests/support/vite-unit-defaults.mjs --test tests/<file>.test.mjs`
2. Run the card's browser specs once against a production build: `npm run build:web`, set `PW_PRODUCTION=1` and `PW_HARDWARE=1`, then `npx playwright test tests/e2e/<spec>.spec.mjs --workers=2`.
3. At the end of the round, after the review fixes, run `scripts\check-sprint.ps1 -Gate fast` once. It already covers types, all unit tests, the build, the startup size, the browser safety tests and the Pages build.
4. Then run `npm run desktop:prepare:built` and `npx playwright test --config=playwright.desktop.config.mjs --workers=1 --grep '@safety'`. Run other Desktop specs only if `desktop/` changed or the card names them.
5. Four browser tests at once overload this PC. In the trial, 28 of 611 failed that way and all 28 passed alone. So if 35 or fewer browser tests fail at four workers, rerun exactly those once, with `--workers=1` and nothing else running, and log their names. If they all pass, the step is green. Carry on from the next step with `-From safety-serial` (fast gate) or `-From perf` (full gate) instead of starting the gate again. If one fails again, it is a real failure: fix it. The new tests that depend on frame timing are tagged `@serial-perf`, so the full gate already runs them one at a time, and the fast gate leaves them to the card.
6. Run `tests/e2e/xr2-show.spec.mjs` only when the card's Quest line asks for it.
7. The full gate (`-Gate wave`) runs in Rounds 3 and 6. It replaces steps 3 and 4 there, because it already runs every Desktop test. Any other round needs it only if it changes how the tests or gates are chosen or run. The other risky changes that used to need it aren't allowed here (Building 3).

**Pictures**
- Before: `node scripts/look-sheet.mjs --sprint N --before --shots …`
- After: `node scripts/look-sheet.mjs --sprint N --shots … --compare "$env:LOCALAPPDATA\stageforge-overnight\look\sprint-N-before"`
- Use the same options for both, such as `--optics`, which takes the pictures in Cinematic. Without it they are in Balanced.
- `--shots` and `--before` arrive with step 1 of Sprint 93. Each shot is `act:second`.
- Open every picture and look at it. Commit only the receipt.
- The timing numbers in the receipt matter only for 95, 96 and 97, because those change what every visitor's machine runs.

**Never skip:** blackout, flash limit, output-off, startup size on the Pages build, and the safety list check.

#### Sprint 93: open on Detroit, one tease at a time

**Rules first:** find "Core plan 93 to 102" and "Core rules for 93 to 102" in this file and read those two sections. They set the rounds, the testing, the limits and the "new looks ship on" rule for this card.

**Starter code:** `93-1-picture-script.patch` and `93-2-act-1.patch`, in the folder named in the Core plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** the big green button starts the Detroit concert in the classic theatre. Act 1 then shows one feature at a time for about eight seconds each (two beams, the mirror ball, moving patterns, the marquee, the phones) before the full look lands at bar 48.

**Read first**
- `src/components/StartPanel.tsx`, footer actions (lines 371 to 399) and the `start-watch-detroit` card (line 186): the button that changes and the action it should run.
- `src/data/concertSetlist.ts`, Act 1 `sections` (about line 69): labels, roles and bar counts. The label is also the caption on the show dock.
- `src/data/concertLighting.ts`, `c()` (about line 68) and the `detroit-act-1` `sections` (about line 145): one look per label. Argument order is tier, look, beam, wash, floor, led, zoom, scenic, extras.
- `src/engine/concertOpticsDirector.ts`: `DetroitActOpticsProgram` (106), the Act 1 program (123), `getActivePixelFx` (564), `setDetroitActOpticalScenery` (1102), `updateDetroitSectionDynamics` (1185), `updateEnvironmentAndEmitters` (1745).
- `src/engine/opticalScenerySystem.ts`: `OpticalSceneryFrameInputs` (336) and the backdrop and gauze levels (799 to 812). The backdrop glows at a fixed level today, so it stays lit when a section should be dark.
- `src/engine/StageEngine.ts`: `demoScenicGain` (8804 to 8819), the `updateOpticalScenery` call (10244), the `updateDetroitSectionDynamics` call (10412).

**Steps**
1. `scripts/look-sheet.mjs`, first and in its own commit, because every later card uses it:
   - Option `shots`: a comma list of `act:second`, for example `1:6,1:13,3:24` (acts 1 to 7, whole seconds). Each entry adds a view `{ id: 'act3-24s', label: 'Detroit Act 3 · 24 s', scene: 'detroit', act: 3, timeMs: 24000 }`. With `--shots` and no `--views`, capture only those.
   - Option `before` (boolean): use the folder `sprint-N-before` instead of `sprint-N` (line 48), and keep its receipt in that folder (add `values.before` to the `output` condition near the end).
   - `prepareView`: use `view.act ?? detroitAct` and `view.timeMs ?? showTimeMs` (lines 90 to 100).
   - `capture(page, timeMs)`: pass `view.timeMs ?? showTimeMs` in. The settle loop starts 12 s before the shot, and the engine throws on a negative time, so start it at `Math.min(48, Math.floor(timeMs / tickMs))`. Keep the last `stepAndReadLuminance` result and save its `grid` in the view's receipt: `whole` plus the 8 by 8 `cells` (row 0 at the top), only `y`, `r`, `g` and `b`, rounded to 4 decimals.
   - Commit it, then take the "before" pictures listed under Tests.
2. `StartPanel.tsx`: change the green footer button (`start-enter-btn`). Give it `data-testid="start-main-door"`, a `Play` icon, the text `Start the show`, and `onClick={canPlayDetroit ? onWatchDetroit : onEnterStage}`. Add a plain `start-footer-link` button before it with the text `Enter Live Stage` and `onClick={onEnterStage}`. Close, Escape and a click outside keep calling `onEnterStage`.
3. `concertSetlist.ts`, Act 1: replace the first three sections with these ten. The rest of the act stays. The first 48 bars stay 48 bars and the act stays 130 bars.

| Bars | Role | Label |
|---|---|---|
| 4 | intro | Arp Overture |
| 4 | intro | Mirror Ball |
| 4 | groove | First Pulse |
| 4 | groove | Moving Patterns |
| 4 | groove | Marquee |
| 4 | breakdown | Phone Stars |
| 8 | build | Horizon Swell |
| 4 | build | Sparkle |
| 8 | build | Layer Up |
| 4 | breakdown | Held Breath |

4. `concertLighting.ts`, Act 1 `sections`: replace the first three entries with these ten (all starting values).

```
['Arp Overture', c('mono', 'overhead_pair', 0.56, 0, 0, 0, 0.28, 0.10)],
['Mirror Ball', c('mono', 'overhead_pair', 0.80, 0, 0, 0, 0.20, 0.05)],
['First Pulse', c('mid', 'wash_solo', 0, 0.66, 0, 0, 0.44, 0.15, { move: 'fan', speed: 0.125 })],
['Moving Patterns', c('split', 'overhead_six', 0.84, 0, 0, 0, 0.40, 0.05, { move: 'sweep', speed: 0.125 })],
['Marquee', c('peak', 'wash_solo', 0, 0, 0, 0, 0.30, 0.95)],
['Phone Stars', c('mono', 'wash_solo', 0, 0.12, 0, 0, 0.30, 0.05)],
['Horizon Swell', c('split', 'overhead_six', 0.68, 0.48, 0, 0, 0.34, 0.45, { move: 'sweep', speed: 0.125 })],
['Sparkle', c('mid', 'wash_solo', 0, 0.40, 0, 0, 0.36, 0.10)],
['Layer Up', c('split', 'layered_beam_wash', 0.78, 0.56, 0, 0, 0.36, 0.50, { prism: true, move: 'figure8', speed: 0.16 })],
['Held Breath', c('mono', 'overhead_pair', 0.30, 0, 0, 0, 0.24, 0.05)],
```

5. `concertOpticsDirector.ts`: add and export `interface DetroitSectionEffects { readonly mirrorBall?: boolean; readonly phones?: boolean; readonly pixelFx?: boolean }`. Add an optional `sectionEffects?: Readonly<Record<string, DetroitSectionEffects>>` to `DetroitActOpticsProgram`, keyed by section label.
6. Same file, Act 1 program: add a frozen `sectionEffects` with one entry per label. An effect that is not listed is off.

| Label | On |
|---|---|
| Arp Overture, First Pulse, Moving Patterns, Marquee, Horizon Swell, Held Breath | nothing (`{}`) |
| Mirror Ball | `mirrorBall` |
| Phone Stars, Breath, Fade to Dark | `phones` |
| Sparkle, Layer Up, Second Wave | `pixelFx` |
| Soaring Lead | `mirrorBall`, `pixelFx` |
| Curtain Rise | `mirrorBall`, `phones`, `pixelFx` |

7. Same file: add `private sectionEffects: DetroitSectionEffects | null = null`. Give `updateDetroitSectionDynamics` an optional third parameter `sectionLabel?: string` and, right after `program` is found, set `this.sectionEffects = (sectionLabel ? program.sectionEffects?.[sectionLabel] : undefined) ?? null`. Reset it to `null` where `setDetroitActOpticalScenery` sets `detroitConfettiSectionAge = null` (line 1105), and at line 838. `null` means today's behaviour, so Acts 2 to 7 don't change.
8. Same file, apply the switch without hiding or rebuilding anything:
   - `getActivePixelFx()`: when `this.sectionEffects && !this.sectionEffects.pixelFx`, return a frozen module-level copy of `DEFAULT_CONCERT_OPTICS.pixelFx` with `effect: 'off'`. Leave `activePixelFx` alone, because diagnostics and a spec read it.
   - `updateEnvironmentAndEmitters`: `const phonesOn = !this.sectionEffects || this.sectionEffects.phones === true`. Add `&& phonesOn` to `embeddedActive` (1768) and to `legacyPhonesAllowed` (1774).
   - Mirror ball: `const ballOn = !this.sectionEffects || this.sectionEffects.mirrorBall === true;`, and make `limit` 0 when `ballOn` is false, so it gets no beams. Don't touch `mirrorBallAllowed`, because that hides the ball itself. The ball has no light of its own yet, so this switch shows nothing until Sprint 94.
9. `opticalScenerySystem.ts`: add `readonly backdropGain?: number` to `OpticalSceneryFrameInputs`. In `update`, use `const backdrop = frame.backdropGain ?? 1` and multiply `uCycIntensity` (802) and `uFrontWashIntensity` (812) by it. Add the same optional field to `OpticalSceneryFrameInput` in `concertOpticsDirector.ts` (320) and pass it through in `updateOpticalScenery` (1682; its inner `update` call is at 1725).
10. `StageEngine.ts`, two small edits: add `backdropGain: demo ? Math.min(1.2, demoScenicGain * 2) : 1,` to the `updateOpticalScenery` call, and pass `audio.demo.label` as the third argument at line 10412. When something else is playing instead of the demo, call the new `clearDetroitSectionEffects()` on the director, which sets `sectionEffects` to `null`. A pause must not clear it. Update the pinned hash.

**Keep as is**
- `Arp Overture` stays first, on the `mono` colours and at least 3 bars long. `tests/concert-setlist.test.mjs` checks that Act 7's last colour matches Act 1 at step 40.
- Act 1 has no lasers, no blinders and no confetti. The same tests check it.
- The automation check in `shouldOpenStartPanelOnBoot` (`App.tsx` 357) and the Signal Tower starting stage. About 135 specs rely on them.

**Done when**
- From a fresh profile, `start-main-door` starts Act 1 with sound.
- The black opening is 1 bar (2.1 s) instead of 2. `openingBlackoutBars` is 1 for Act 1.
- `Soaring Lead` still starts at bar 48 and the act totals 130 bars.
- Phones and pixel effects show only where the table says. Sprint 94 checks the mirror ball, because that is where it gets its light.
- With the master at 95%, `uCycIntensity` is at most 0.03 in `Mirror Ball` and at least 0.25 in `Soaring Lead`.
- Acts 2, 4, 5, 6 and 7 have the same effects on as before.

**Tests**
- `tests/touring-showcase.test.mjs`: add one test that reuses `createMockDirectorHost`. It walks Act 1's labels and checks pixel effects and phones against the table. It also checks that Act 2 with a label keeps today's behaviour.
- `tests/concert-setlist.test.mjs`: add checks for 130 bars, bar 48 and the 1-bar black opening.
- `tests/e2e/ldi-vegas-splash.spec.mjs`, first test: check that `start-main-door` is visible and enabled. It still clicks `Enter Live Stage`, which keeps its name.
- New browser spec `tests/e2e/detroit-door.spec.mjs`: set `navigator.webdriver` to false as `ldi-vegas-splash.spec.mjs` line 11 does, click `start-main-door`, then expect `studio-concert-bar` to contain `Act 1/7` and a visible Pause button.
- Also run: `b5-detroit-showcase`, `concert-dock`, `concert-optics`, `detroit-concert`, `ldi-vegas-splash`.
- Pictures: `--shots 1:6,1:13,1:30,1:38,1:47,1:72,1:88,1:110,3:24`. Act 3 is there because its gauze follows the new backdrop level too.

**Quest:** no new geometry. The headset show runs the same sections with fewer effects on at once.
**Startup size:** about 1.7 KB of data and switches (measured without the start button).
**If it runs long:** ship steps 1 to 4, 9 and 10. Sprint 94 then starts with steps 5 to 8, because it needs them.
**Left for later:** Sprint 94 lights the mirror ball. Until then its section shows just two beams. The theatre has no video wall, lasers, CO2 or DJ, so those effects start in Act 2 (Sprint 99 adds a DJ here). Also loading Act 1's 4.4 MB track while the start panel is open, and curtains that open.

#### Sprint 94: light the stage and the mirror ball

**Rules first:** find "Core plan 93 to 102" and "Core rules for 93 to 102" in this file and read those two sections. They set the rounds, the testing, the limits and the "new looks ship on" rule for this card.

**Starter code:** `94-light-and-mirror-ball.patch`, in the folder named in the Core plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** the deck, the set and the DJ booth read clearly in warm light instead of sinking into the dark. The mirror ball, which gets no light at all today, throws dots across the floor, walls, ceiling and curtains. Dark solos stay dark, and a blackout is still fully black. Desktop Balanced and Cinematic only.

**Needs first:** the `sectionEffects` switch from Sprint 93 (steps 5 to 8 of that card, in `concertOpticsDirector.ts`). If `sectionEffects` isn't anywhere in `src` yet, do those four steps first.

**Know this first** (both measured on this code)
- The neutral front light (`scenicKey`) hangs at one fixed spot, (-3, 12, 10), for stages from 7 to 28 m wide. That is about 2 m from the truss, so turning it up only burns the truss white. This card moves it out front instead.
- The mirror ball hangs above every moving light, so no beam ever reaches it. `graphicsProbe().mirrorBall.activeBeamCount` is 0 in every section of Acts 1 and 3. Its dots can also land only on the deck and the dark steel, and they are so big that they run together.

The code below was tried on this repo: types clean, all 1,410 unit tests passed, and so did the browser specs listed under Tests. Use it as written.

**Read first**
- `src/engine/surfaceLighting.ts`: `ShowCoupledFillStepInput` (217), `SurfaceLightingRuntime` (348) and the frozen `surfaceLightingRuntime` object below it.
- `src/engine/StageEngine.ts`: `scenicKey` (816, built at 1507), `isShowCoupledFillEffective` (1762, the gate for the new light), the two work-light lines (2938 and 2979), `this.legacySideFillPoses = [];` in the rig rebuild (6898), the `scenicKey.intensity` line in `updateScene` (10294), and the host object for the optics director (`getReflectionCaptureBaseExclusions`, 1559).
- `src/engine/concertOpticsDirector.ts`: `ConcertOpticsHost` (75), `mirrorBeamPool` (522), `configureMirrorBallForCurrentRig` (1541), and the mirror ball block in `updateEnvironmentAndEmitters` (1777 to 1811).
- `src/engine/venueReflectionSystem.ts`: `ROOM_DOTS_GLSL` (about 380 to 444).

**Steps**
1. Take the "before" pictures (see Tests).
2. `surfaceLighting.ts`: add this above `ShowCoupledFillStepInput`. Then add `readonly stageKey: typeof STAGE_KEY;` and `readonly resolveStageKeyPose: typeof resolveStageKeyPose;` to `SurfaceLightingRuntime`, and `stageKey: STAGE_KEY,` and `resolveStageKeyPose,` to the frozen `surfaceLightingRuntime` object.

```ts
/** The neutral front light on desktop. It has no distance falloff, so these are light levels on the stage itself. */
export const STAGE_KEY = Object.freeze({ gain: 16, max: 8, blinder: 1, workLight: 4, penumbra: 0.6 });

export interface StageKeyPose {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly angle: number;
}

/** Out in front of the stage and above it, with a cone just wide enough for the deck. */
export function resolveStageKeyPose(width: number, depth: number, height: number): StageKeyPose {
  const position = [-width * 0.12, height + 11, depth / 2 + 14] as const;
  const target = [0, height + 1.2, -depth * 0.2] as const;
  const reach = Math.hypot(position[0] - target[0], position[1] - target[1], position[2] - target[2]);
  return { position, target, angle: Math.atan(((width / 2 + 1) * 1.1) / reach) };
}
```

3. `StageEngine.ts`: import the type `StageKeyPose`. Add the two fields after `scenicKey`, and the method above `isPresetContactGroundingEffective` (1773).

```ts
  private stageKeyPose: StageKeyPose | null = null;
  private placedStageKeyPose: StageKeyPose | null = null;

  /** Puts the neutral key light out front, sized to this stage, or back at its old fixed spot. */
  private placeStageKey(focused: boolean) {
    const rig = this.currentRig;
    if (focused && !this.stageKeyPose && rig) {
      this.stageKeyPose = this.surfaceLightingRuntime!.resolveStageKeyPose(rig.stageWidth, rig.stageDepth, rig.stageHeight);
    }
    const pose = focused ? this.stageKeyPose : null;
    if (pose === this.placedStageKeyPose) return;
    this.placedStageKeyPose = pose;
    const key = this.scenicKey;
    if (pose) {
      key.position.set(...pose.position);
      key.target.position.set(...pose.target);
    } else {
      key.position.set(-3, 12, 10);
      key.target.position.set(0, 2.8, -0.5);
    }
    key.angle = pose ? pose.angle : 0.80;
    key.penumbra = pose ? this.surfaceLightingRuntime!.stageKey.penumbra : 0.76;
    key.distance = pose ? 0 : 33;
    key.decay = pose ? 0 : 1.65;
    key.target.updateMatrixWorld();
  }
```

4. Same file, three places:
   - Right after `this.legacySideFillPoses = [];` in the rig rebuild add `this.stageKeyPose = null;`, so each new stage gets its own position.
   - In `updateScene`, replace the `this.scenicKey.intensity = …` line with the block below.
   - In both work-light lines, replace `320` with `(this.placedStageKeyPose ? this.surfaceLightingRuntime!.stageKey.workLight : 320)`.

```ts
    const stageKey = this.isShowCoupledFillEffective() ? this.surfaceLightingRuntime!.stageKey : null;
    this.placeStageKey(stageKey !== null);
    this.scenicKey.intensity = isShowDark ? 0 : stageKey
      ? Math.min(stageKey.max * previewMaster, activeLightPower * stageKey.gain) + previewBlinder * stageKey.blinder
      : Math.max(activeLightPower * 168 + previewBlinder * 80, customKeyFloor);
```

5. `venueReflectionSystem.ts`: change `float halfAngle = 0.24 * latSpacing;` to `0.13`. The dots become separate and round.
6. `concertOpticsDirector.ts`, so the dots land on the room:
   - Add `readonly getVenueRoot?: () => THREE.Object3D | undefined;` to `ConcertOpticsHost`, and `getVenueRoot: () => this.venueRoot,` to the host object in `StageEngine.ts`.
   - Add the field `private readonly mirrorBallCenter = new THREE.Vector3();` and the method below.
   - In `configureMirrorBallForCurrentRig`, add `this.mirrorBallCenter.copy(ballPos);` before `configure(true, {`, and pass `receivers: this.getMirrorBallReceivers(inXr),`. Remove the `mats` variable there if nothing else uses it.

```ts
  /** Walls, ceiling, curtains and floor catch the dots on a desktop. Phones and headsets keep the deck and steel. */
  private getMirrorBallReceivers(inXr: boolean): THREE.MeshStandardMaterial[] {
    const { stageDeck, darkSteel } = this.host.mats;
    const found = new Set<THREE.MeshStandardMaterial>([stageDeck, darkSteel]);
    if (this.host.renderTier === 'high' && !inXr) {
      this.host.getVenueRoot?.()?.traverse((obj) => {
        const own = (obj as THREE.Mesh).material;
        for (const mat of Array.isArray(own) ? own : [own]) {
          if (mat instanceof THREE.MeshStandardMaterial && !mat.transparent) found.add(mat);
        }
      });
    }
    return [...found];
  }
```

7. Same file, the mirror ball block in `updateEnvironmentAndEmitters`: give the ball its own small spotlight. Declare `let anyLight = false;` before the `for` loop. As the first line after `const fx = …` add `if (fx.root.visible && fx.lastPreviewIntensity > 0.05) anyLight = true;`. Then add this between the loop and `this.reflectionSystem.update(`. With no light on in the rig, or with the ball switched off for a section (`limit` is 0, Sprint 93), the spot is off too. `update` already handles the master level and blackout. Also add `reducedMotion?: boolean;` to `EnvironmentEmittersFrameInput`, pass `reducedMotion: this.prefersReducedMotion || this.renderSettings.reducedEffects,` in the `updateEnvironmentAndEmitters` call in `StageEngine.ts` (10415), and change the first argument of `this.reflectionSystem.update(` from `input.dt` to `input.reducedMotion ? 0 : input.dt`, so the ball and its dots stand still for people who ask for less motion.

```ts
      // The ball hangs above every rigged head, so it gets a small spotlight of its own.
      const pin = this.mirrorBeamPool[this.mirrorBeamView.length];
      if (anyLight && pin && !inXr && this.host.renderTier === 'high') {
        pin.id = 'mirror-ball-spot';
        pin.originX = this.mirrorBallCenter.x + 3.2;
        pin.originY = this.mirrorBallCenter.y - 0.6;
        pin.originZ = this.mirrorBallCenter.z + 3;
        pin.axisX = -0.723;
        pin.axisY = 0.136;
        pin.axisZ = -0.678;
        pin.lensRadius = 0.05;
        pin.slope = 0.03;
        pin.beamAngleDeg = 4;
        pin.intensity = 0.5;
        pin.r = 1;
        pin.g = 0.93;
        pin.b = 0.82;
        this.mirrorBeamView.push(pin);
      }
```

8. Update the pinned hash. Take the "after" pictures.

8. Same file, `onWebXrExit`: always call `this.configureMirrorBallForCurrentRig()`. Without it, a stage rebuilt in the headset lights only the deck and the steel afterwards.
9. `tests/e2e/sprint20-lit-puffs.spec.mjs`: lower the crossing-smoke red limit from 0.008 to 0.0065, with a comment. The front light brightens the set behind the smoke, so the same smoke adds a little less (0.0099 before, 0.0078 now).

**Keep as is**
- The two colour room lights, the ambient, side-fill and `theatreFill` numbers, the screen brightness, the fog colour and every material colour. Changing them too was tried and made no visible difference.
- No new three.js lights. `d3-surface-lighting.spec.mjs` pins the spotlight count at 3, and the ball's spot is only a direction for the dot shader. It sends nothing to real lights.
- The ball's height, size and speed.

**Done when**
- Whole-frame `y` in the receipt, against the "before" pictures, is within about a quarter of these trial results: 1:13 ×2.6 (nearly black before), 1:110 ×3.2, 2:60 ×1.9, 2:135 ×1.0, 3:60 ×1.8, 4:80 ×1.1, 6:70 ×1.7, 7:60 ×1.2. They were measured with all of Sprint 93 in place. If Sprint 93 left steps out, judge the two Act 1 pictures by eye instead. The truss isn't burned out in any picture.
- With the master fader at half, the front light is at about half.
- `mirrorBall.activeBeamCount` is 1 in `Mirror Ball`, `Soaring Lead` and `Curtain Rise`, and 0 in the rest of Act 1 and on blackout. Act 3 shows the ball all the way through until Sprint 102 gives it its moments.
- Dots pass any point at most 2 times a second. `clampMirrorBallRpm` already sees to that: with one beam, `mirrorBall.effectiveRpm` is about 0.95. With reduced motion on, the ball doesn't turn.
- Blackout still reads under 0.0005 for the whole frame.

**Tests**
- New unit file `tests/stage-key-light.test.mjs`, for the seven Detroit stage sizes: the light stands in front of the deck and at least 11 m above it, the cone covers half the stage width plus 1 m at the target, and `STAGE_KEY` is frozen.
- `tests/e2e/d3-surface-lighting.spec.mjs`: add one case. Detroit Act 3 on blackout reads under 0.0005.
- `tests/e2e/concert-optics.spec.mjs`: add one case with `startConcertAct(0)`. The ball has 1 beam at 13 s, none at 21 s, and none at 13 s on blackout. `effectiveRpm` is at most 1 at 13 s.
- Unit files to run: `d3-surface-lighting`, `sprint5-venue-crowd-mirrorball`, `f6-lagoon`.
- Browser specs to run: `d3-surface-lighting`, `sprint2-optics-blackout`, `b5-detroit-showcase`, `e2-contact-ao-hero-shadows`, `concert-optics`, `detroit-concert`, `sprint5-cutaway-acceptance`.
- Pictures: `--shots 1:13,1:110,2:60,2:135,3:60,4:80,6:70,7:60`.

**Quest:** nothing changes. `isShowCoupledFillEffective` is false in both headset modes, and the ball's spot and room dots are desktop only.
**Startup size:** about 2.1 KB (measured).
**If it runs long:** ship steps 1 to 4 and 8. Sprint 102 then starts with steps 5 to 7, because it needs them.

#### Sprint 95: good effects on for everyone

**Rules first:** find "Core plan 93 to 102" and "Core rules for 93 to 102" in this file and read those two sections. They set the rounds, the testing, the limits and the "new looks ship on" rule for this card.

**Starter code:** `95-1-startup-room.patch` and `95-2-effects-on.patch`, in the folder named in the Core plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** on a normal desktop, beams with a prism throw moving patterns on the floor, smoke and CO2 pick up the beam colours, and CO2 bursts rise, then sink and roll along the deck. Shows with an uploaded laser file also get glowing scan ribbons. Phones look exactly as before.

**Read first**
- `src/engine/qualityPolicy.ts`: `QualityPresetManagedKey` (66), `QUALITY_PRESET_MANAGED_KEYS` (79), `PresetSettingsPatch` (111), `QUALITY_PRESET_MATRIX` (126). This table is the whole change.
- `src/engine/renderSettings.ts`, `DEFAULT_RENDER_SETTINGS` (about 62): all four flags are `false` here. Leave it. Old saved settings and many tests depend on it.
- `src/engine/ParticleSystem.ts` (1008 to 1051): the two CO2 shapes. The classic jet shoots up 5 to 8 m. The falling one arcs 2 to 3 m, then sinks and spreads. There is no bug or speed reason on file for it being off.
- `tests/d2-quality-policy.test.mjs` (100 to 160) and `tests/e2e/d2-quality-presets.spec.mjs` (13 to 20, 85 to 112): they pin today's table.

**Steps**
1. Make room at startup, first and in its own commit, because the later sprints need it. `AudioMappingSection` is about 15 KB of the first download, but it only shows inside one tab of the bottom console. Keep this commit even if the rest of the card is blocked.
   - Move the `AudioModulationTelemetry` type and `EMPTY_AUDIO_MOD_TELEMETRY` from `src/components/AudioMappingSection.tsx` to `src/engine/audioModulation.ts`. Fix the imports in that section, in `App.tsx` (172) and in `BottomConsole.tsx` (39).
   - In `BottomConsole.tsx`, just below `LazyConsolePanel`, add `const AudioMappingSection = deferredComponent(() => import('./AudioMappingSection').then((m) => m.AudioMappingSection));`. `deferredComponent` comes from `./deferred`, the app's own helper for panels that load late.
   - Run `npm run typecheck` and the browser specs `audio-mappings` and `realism7-zoom`.
2. Take the "before" pictures (see Tests).
3. Add an optional `fallingCo2?: boolean` to `PresetSettingsPatch`, and `'fallingCo2'` to the `QualityPresetManagedKey` union and to `QUALITY_PRESET_MANAGED_KEYS`. Ticking its box in Display then turns the level into Custom, like the others.
4. In `QUALITY_PRESET_MATRIX`: `fallingCo2` is `true` for `balanced` and `cinematic`. Leave it out of `performance`, so a phone keeps the choice its owner saved.
5. In `balanced`, change `prismPools`, `litPuffs` and `ildaScanEnergy` to `true`.
6. Leave `QUALITY_PRESET_CINEMATIC_MATRIX` alone. The heavier passes stay in Cinematic, and Sprint 97 decides who gets them.
7. `docs/graphics.md`, the lines for falling CO2, prism pools, lit puffs and laser ribbons: they are now on in Balanced and Cinematic.
8. Take the "after" pictures. If a CO2 burst no longer reads as a burst at 2:49, set `fallingCo2` to `false` in `balanced` only, and log it.

**Keep as is**
- The phone tier and the `performance` row. No saved show changes: these are settings on the device.
- Blackout and the master level. All four effects already follow them.

**Done when**
- `resolveEffectiveQuality({ preset: 'auto', tier: 'high', … })` returns all four flags `true` and the three Cinematic flags `false`. With `tier: 'low'` or `preset: 'performance'` the first three are `false`, and `fallingCo2` is whatever the visitor saved (`false` unless they turned it on).
- Ticking "Falling CO2 plume" while on Auto changes the readout to Custom.
- On the RTX 5080, GPU p95 in the receipt grows by less than 1 ms in every shot. Log the before and after numbers.

**Tests**
- `tests/d2-quality-policy.test.mjs`: flip 109 to 111 and 229 (`litPuffs`) to `true`, and add `fallingCo2` checks for Auto high, Auto low and Cinematic. A trial of steps 3 to 5 broke no other unit test.
- The starter patch already makes the next three edits. They come from a trial run, where the specs assumed these effects start off.
   - `tests/e2e/d2-quality-presets.spec.mjs`: flip 18 to 20. The Custom steps (90 to 112) now untick `prismPools`, because it starts ticked.
   - `sprint16-prism.spec.mjs` (about 129), `sprint20-lit-puffs.spec.mjs` (about 108) and `realism7-zoom.spec.mjs` (`openDimmerPreview`, about 545) now switch the effect off first.
   - `sprint15-graphics.spec.mjs` (465 to 481) would still pass, but it would no longer prove that the setting is saved. It now unticks the box and expects `false` after the reload.
- In `realism7-zoom`, "composes mapped audio, demo and strobe" (795) already fails on `main`, and the fast and full gates skip it. Don't count it against this sprint.
- Also run these browser specs: `sprint21-ilda-scan-energy`, `sprint91-laser-lines`, `realism7-zoom`, `e2-contact-ao-hero-shadows` (its Enter XR case covers the headset preview).
- Pictures: `--shots 1:110,2:49,2:60,5:61,7:201`. 2:49, 5:61 and 7:201 are CO2 bursts. The theatre in Act 1 has haze but no CO2 or smoke, so look for the floor patterns there.

**Quest:** the headset show builds its own settings (`src/xr/XrShowApp.tsx`, about 1621) and never reads this table. In the browser VR preview, falling CO2 is forced off and smoke puffs are capped at 24, as today.
**Startup size:** step 1 frees about 15 KB. The rest adds about 60 bytes. (Both measured.)
**If it runs long:** leave `fallingCo2` out and ship the other three.

#### Sprint 96: smoky beams and grounded gear

**Rules first:** find "Core plan 93 to 102" and "Core rules for 93 to 102" in this file and read those two sections. They set the rounds, the testing, the limits and the "new looks ship on" rule for this card.

**Starter code:** `96-smoky-beams.patch`, in the folder named in the Core plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** in Cinematic, smoke drifts inside each beam, feet and gear sit in wider, softer shadows, and bright lights glow more gently. On big screens (1440p and up) Cinematic keeps its soft beams and contact shadows. Today it drops those two first to save memory, so most big-screen users never see them. Balanced, phones and the headset look the same as before.

**Read first**
- `src/engine/cinematicPipeline.ts`: `resolveCinematicMemoryPlan` (158), the six `if (measure() > capBytes` blocks, and the bloom block in `applySettings` (917 to 936).
- `src/engine/beamVolume.ts`: `INTERVAL_HOOK` (49), its `cacheKey` (51), and the `FRAGMENT_OUTPUT` replacement (about 104 to 140).
- `src/engine/beamIntervalGlsl.ts`: `sfUniformBeamScatter` (about 63). The new function must give the same answer for even smoke.
- `src/engine/shaders.ts`: `airNoise` (about 74) and `airDensityVariation` (about 81).
- `src/engine/contactAoPass.ts`: the constants (8 to 14), the radius clamp (98) and the blur clamp (159).

**Steps**
1. Take the "before" pictures (see Tests).
2. `resolveCinematicMemoryPlan`: put the `if` blocks in this order: MSAA to FXAA, Hero Shadows, bloom to half, Contact AO, Depth-Aware FX, bloom off. Keep every message as it is. Fix the comment above the function.
3. `beamIntervalGlsl.ts`: after `sfUniformBeamScatter` add `float sfSegmentedBeamScatter(vec3 density, float segment)`:
   - `vec3 tau = 0.18 * density * segment;`
   - `vec3 thin = 1.0 - tau * (0.5 - tau / 6.0);`
   - `vec3 thick = (1.0 - exp(-tau)) / max(tau, vec3(1e-6));`
   - `vec3 seg = density * segment * mix(thick, thin, vec3(lessThan(tau, vec3(0.02))));`
   - `return seg.x + seg.y * exp(-tau.x) + seg.z * exp(-(tau.x + tau.y));`
4. `beamVolume.ts`, at the end of `VOLUME_FRAGMENT`, add `float sfSmokeWisp(vec3 p) { return 1.0 + 0.9 * (airNoise(p.xy * 2.1 + vec2(p.z * 0.7) + vec2(0.23, -0.19) * uTime) - 0.5); }` (0.9 is a starting value). If `airNoise` isn't declared yet at that point, put the helper directly before the first use instead.
5. Same file, in the `FRAGMENT_OUTPUT` replacement, swap the two lines `float density = …` and `float integrated = …` for:
   - `float third = (sfInterval.y - sfInterval.x) / 3.0;`
   - `vec3 p0 = vWorld + rayBack * (worldDistance - sfInterval.x - 0.5 * third);`
   - `vec3 p2 = vWorld + rayBack * (worldDistance - sfInterval.y + 0.5 * third);`
   - `vec3 smoke = vec3(airDensityVariation(p0, uTime) * sfSmokeWisp(p0), airDensityVariation(point, uTime) * sfSmokeWisp(point), airDensityVariation(p2, uTime) * sfSmokeWisp(p2));`
   - `float integrated = sfSegmentedBeamScatter(uHaze * smoke, third);`
   Change `cacheKey` from `|sf.beamInterval4` to `|sf.beamInterval5`, or old compiled shaders stay in use.
6. `contactAoPass.ts` (starting values): `CONTACT_AO_RADIUS_M` 1.10, `CONTACT_AO_MAX_STRENGTH` 0.60, `CONTACT_AO_DEFAULT_STRENGTH` 0.55. On line 98 change `vec2(0.075)` to `vec2(0.11)`. On line 159 change the literal `0.55` to `${(1 - CONTACT_AO_MAX_STRENGTH).toFixed(2)}`, or the old limit hides the change. Keep 8 taps.
7. `cinematicPipeline.ts`, just above `if (plan.bloomScale === 0)`: `const bloomRadius = look.enabled && !look.reducedEffects && !look.trueColour ? Math.max(look.bloomRadius, 0.55) : look.bloomRadius;`. Use it in the two places that read `look.bloomRadius`. Don't change the bloom strength.
8. `docs/graphics.md`: the step-down order (73) and the 1440p and 4K sentence (82).
9. Take the "after" pictures.

**Keep as is**
- `resolveEffectiveLookOutput` and `DEFAULT_RENDER_SETTINGS`. Balanced shares them and tests pin them.
- `sfUniformBeamScatter`, `beamProfile`, `beamClipFade` and `beamAttenuation`. Each is still called once, at the middle point.

**Done when**
- With the same density three times, `sfSegmentedBeamScatter(vec3(d), L / 3.0)` matches `sfUniformBeamScatter(d, L)` within 0.00002 of its value, for d 0.2, 0.7, 1.5 and L 0.5, 3, 20.
- Memory plan for full Cinematic (MSAA 2, all three extras, full bloom), from my own calculation: 1920×1080 gives no message (183.3 MiB). 2560×1440 gives only the MSAA message (191.7 MiB). 3440×1440 gives only the MSAA message (235.6 MiB). 3840×2160 gives MSAA, Hero Shadows, then bloom to half (243.9 MiB), with Contact AO and Depth-Aware FX still on.
- In the receipt, GPU p50 is at most 0.30 ms above the "before" run on the RTX 5080. If it is over, remove the wisp (step 4) first, then use two segments.
- Haze-off and blackout pictures are as dark as before.

**Tests**
- Change these, because the order changed on purpose: `tests/e1-cinematic-depth.test.mjs` (502 to 518: `samples` 0, `contactAo` and `depthFx` stay true, one message, the MSAA one). `tests/e2-contact-ao-hero-shadows.test.mjs` (78 and 79: radius 1.1 and strength at most 0.60; 344 to 376: the numbers above). `tests/e2e/wave-e-hardening.spec.mjs` (461 to 470: MSAA, then Hero Shadows, then bloom, and no Contact AO message).
- New unit file `tests/smoky-beams.test.mjs`, with the `createServer` setup from the e2 test: the new cache key, three `airDensityVariation(` and three `sfSmokeWisp(` calls in the hook, one `beamProfile(` and one `beamClipFade(`, and the AO constants and blur limit.
- New browser spec `tests/e2e/smoky-beams.spec.mjs`: add `sampleSegmented` to `tests/support/beam-volume-scene.mjs` (copy `sampleShader`) and check the equality above.
- Also run these browser specs: `sprint90-beam-volume`, `sprint91-laser-lines`, `e2-contact-ao-hero-shadows`. Also run the Desktop specs `beam-volume` and `laser-lines`. If the sweep limit in `sprint90-beam-volume` fails, lower the wisp from 0.9 to 0.6. Don't change that spec.
- Pictures, in one run, because a second run replaces the first: `--optics --shots 1:110,2:60,5:160,7:60 --views haze-off,blackout`.

**Quest:** all of this sits in lazy files that the headset show never loads.
**Startup size:** 0 bytes.
**If it runs long:** ship steps 2, 6, 7 and 8 (memory order, shadows, glow) and leave the beam steps.

#### Sprint 97: Auto reaches for the best picture

**Rules first:** find "Core plan 93 to 102" and "Core rules for 93 to 102" in this file and read those two sections. They set the rounds, the testing, the limits and the "new looks ship on" rule for this card.

**Starter code:** `97-auto-quality.patch`, in the folder named in the Core plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** on a normal desktop, Auto starts the show on Balanced and moves up to Cinematic in the first seconds, while only two still beams are on: soft beam edges, contact shadows and moving light shadows. If the computer can't keep up, it goes back to Balanced once and stays there. The Display menu shows the level Auto picked. No memory message pops up.

**Needs first:** Sprint 96, which changes what Cinematic drops to save memory. Without it, big screens would step up and lose the soft beams.

**Read first**
- `src/engine/qualityPolicy.ts`: `QualityPolicyState` (56), `resolveAutoQualityPreset` (177), `resolveConcretePreset` (182), `resolveEffectiveQuality` (358), `applyQualityRenderEdit` (441), `selectQualityPreset` (483).
- `src/engine/StageEngine.ts`: `measureFrames` (4069). Call it with `gpu: false`. Read only, don't edit this file.
- `src/engine/renderProbe.ts`: `FrameMeasureReport` (58). Use `frameIntervalMs` and `cpuTotalMs`, each with `p50`, `p95` and `max`.
- `src/App.tsx`: the quality state (713 to 728), the four `resolveEffectiveQuality` calls (716, 791, 874, 898), `handleSelectQualityPreset` (896), the engine's message argument `showToast,` (3691), the `isAudioPlaying` line (3348), and the Detroit address effect that ends at 4233.
- `src/engine/enginePost.ts`: `getCinematicDiagnostics` (635). Its `active` turns true once the Cinematic code has loaded and is running.

**Know this first**
- While the start panel is open the engine is in `standby` (`StageEngine.ts` 652 and 4476): it draws nothing, and `measureFrames` throws. So nothing can be measured until the show is on screen.
- Act 1 opens with a black bar and two still beams (Sprint 93). That is the best moment to switch, because a short hitch is hard to see. It is also too easy a test, so the checks later in the show are the real one.
- Never decide from the GPU timer. Apple's reads about 18.4 ms at both levels.

**Steps**
1. `qualityPolicy.ts`: add `autoLevel?: 'cinematic'` to `QualityPolicyState` and to the input of `resolveEffectiveQuality`. `saveQualityRecord` names every field it saves, so this one is never saved.
2. Same file: `resolveConcretePreset(preset, tier, autoLevel?)` returns `'cinematic'` for `auto` when `tier === 'high' && autoLevel === 'cinematic'`. Otherwise it works as today. Pass `autoLevel` through in `resolveEffectiveQuality`, and pass `state.autoLevel` in the calls inside `applyQualityRenderEdit` and `selectQualityPreset`.
3. Same file, two small exports:
   `isAutoQuietNotice(m: string)`: `/VRAM cap\)|^Preparing cinematic/.test(m)`.
   `shouldRunAutoStepUp({ preset, tier, coarsePointer, automated, optIn })`: `preset === 'auto' && tier === 'high' && !coarsePointer && (optIn || !automated)`.
4. New lazy file `src/engine/autoQualityGovernor.ts`:
   - `AUTO_QUALITY_SENTINEL = 'stageforge.autoQuality.v1'`, used in one thrown error message so it stays in the built file.
   - `isWeakGpu(name)`: `/swiftshader|llvmpipe|softpipe|software|swrast|lavapipe|warp|basic render|intel.*\b(?:uhd|hd|iris)\b|radeon\(tm\) graphics/i.test(name)`.
   - `fastEnough(w)`: `p50 <= 17.5 && p95 <= 24 && cpuP95 <= 6`. `tooSlow(w)`: `p50 > 18.5 || p95 > 28 || cpuP95 > 10`. All in ms, all starting values.
   - `startAutoQualityGovernor({ engine, gpuName, eligible, isPlaying, cinematicReady, applyLevel })` returns a stop function. It never steps up twice, and never steps up after stepping down.
5. The governor's flow, in this order:
   - Stop if `isWeakGpu(gpuName)`. Then look at `eligible()` every 0.5 s and go on as soon as it is true.
   - Measure 30 warm-up and 90 sample frames, about 2 seconds. If that isn't `fastEnough`, wait 4 s and measure again, at most four times in all, then stop. People and venue parts are still loading in the first seconds, so one slow reading means little.
   - `applyLevel('cinematic')`. Check `cinematicReady()` every 250 ms. If it isn't ready after 8 s, `applyLevel('balanced')` and stop. Count only time while `eligible()` is true.
   - Measure 120 warm-up and 240 sample frames. If `tooSlow`, `applyLevel('balanced')` and stop.
   - Show checks, at most three: wait until `isPlaying()` has been true for 8 s in a row, then measure 30 warm-up and 240 sample frames. If `tooSlow`, `applyLevel('balanced')` and stop. Wait 60 s before the next check.
   - After the first step up, while `eligible()` is false, wait 2 s and look again. Measure and change nothing.
   - Throw a measurement away and repeat it after 2 s if `eligible()` was false at its start or end, if `frameIntervalMs.max` is over 250, or if `measureFrames` throws. Five in a row over 250 ms count as `tooSlow`.
6. `App.tsx`: move the second half of `handleSelectQualityPreset` into `commitQualityState(nextState, persist)`. Add `autoLevel` to the four `resolveEffectiveQuality` calls. In `handleSelectQualityPreset` and `updateRenderSettings`, copy `autoLevel` from the current state into `nextState`, so choosing Auto again returns to the level it had reached. Add `applyAutoLevel(level)`, which calls `commitQualityState({ ...qualityStateRef.current, autoLevel: level === 'cinematic' ? 'cinematic' : undefined }, false)`.
7. `App.tsx` line 3691: replace `showToast,` with `(m) => { if (qualityStateRef.current.autoLevel === 'cinematic' && qualityStateRef.current.preset === 'auto' && isAutoQuietNotice(m)) return; showToast(m); },`.
8. `App.tsx`, after the Detroit address effect, add one `useEffect(…, [])`. Return early unless `shouldRunAutoStepUp` says yes, with `automated` = `navigator.webdriver` or a `probe` address parameter, `optIn` = an `autoq` address parameter, and `coarsePointer` = `matchMedia('(pointer: coarse)').matches`. Then load the governor with `import()` and start it. `gpuName` is `engine.getRenderDiagnostics().debugRenderer ?? ''`. `eligible` means the preset is still `auto`, the page is visible, `!engine.getControlLoopHealth().standby`, `!engine.isWebXrSessionActive()` and `!webXrBlocksPhysicalOutput(webXrPhaseRef.current)`. Also not while something is being recorded or exported (`captureInterlockRef.current`, `captureRecordingActiveRef.current`). `isPlaying` is the expression on line 3348. The cleanup calls the stop function. Wait for `engineRef.current` before starting, because the governor file can load before the engine exists.
   - Crash guard: `createAutoQualityGuard()` in the governor file. It leaves a note in `localStorage` when Cinematic goes on trial, and clears it after the first show check or a step down. If the tab crashes, the note stays and Auto stays on Balanced for a week. Hiding or closing the page takes the note away, and coming back during the trial puts it back. In `onContextLossChange`, if Auto had reached Cinematic: on loss, stop the governor, and if Auto is still chosen and the page is visible, block Cinematic (a week during the trial, a day after it). On restore, call `applyAutoLevel('balanced')`. Known trade-off: if the browser is killed while the page is visible and no music has played yet, that also counts as a crash.
9. `scripts/check-bundle.mjs`: add `{ label: 'Auto quality governor sentinel', pattern: /stageforge\.autoQuality\.v1/ }` at the end of `E_FORBIDDEN_MARKERS`.
10. `docs/graphics.md`: say in one line that Auto tries Cinematic on a capable desktop and falls back to Balanced.

**Keep as is**
- `StageEngine.ts`, the headset show page and `src/capture/offlineExport.ts`, which has its own step-down list for exports.
- A level the visitor picked, Custom, or an old saved setting is never overridden. True colour and reduced effects still switch Cinematic's extras off, because `resolveEffectiveQuality` already does that.

**Done when**
- `/?probe&no-sw&autoq` on the RTX 5080, after `startConcertAct(0)`: `graphicsProbe().quality.effectivePreset` becomes `cinematic` within 25 s, `quality.preset` stays `auto`, and `localStorage['stageforge.quality.v1']` stays empty.
- With the start panel open, nothing is measured and the console shows no error. After `start-main-door` is clicked, the level becomes `cinematic` within 25 s. Use an address without `probe` here, since `probe` skips the panel, and read `data-testid="quality-effective-readout"` in Display.
- The first page without `autoq` is still `balanced` after 25 s. With CPU throttling at 6x (as in `phone-frame-pacing.spec.mjs`) it is `balanced` after 30 s.
- The governor code is only in a lazy file.

**Tests**
- `tests/d2-quality-policy.test.mjs`: add `autoLevel` cases. The existing Auto cases pass no `autoLevel`, so they stay as they are.
- New unit file `tests/auto-quality.test.mjs`: each limit just under and just over, the weak GPU names, and a fake engine that goes up and stays, goes up then down during the show, never steps up twice, waits while not `eligible`, and still steps up after one slow first reading.
- New browser spec `tests/e2e/auto-quality.spec.mjs`: the four page cases above. For the start panel case, set `navigator.webdriver` to false as `ldi-vegas-splash.spec.mjs` line 11 does. Skip the file when `PW_HARDWARE` isn't `1`, as `showcase.spec.mjs` line 697 does, because a software renderer counts as a weak GPU.
- Also run the browser specs `d2-quality-presets` and `e2-contact-ao-hero-shadows`.
- Pictures: `--shots 1:110,2:60,5:160,7:60`, once plain and once with `--optics`. Both runs write to `sprint-97`, so after the plain one rename that folder to `sprint-97-balanced`, copy its receipt, and point `--compare` at it in the second run. The second set is what Auto now shows. Say in the log if any shot looks worse than its plain version.
- Full gate: `-Gate wave` instead of the fast gate.

**Quest:** the headset show page never loads `App.tsx` or the governor. In the main app the governor waits while a headset session runs.
**Startup size:** about 1 KB in `qualityPolicy.ts` and `App.tsx`. The rest is lazy.
**If it runs long:** ship without the three show checks and the docs. Don't ship without the first `tooSlow` check.

#### Sprint 98: the camera follows the show

**Rules first:** find "Core plan 93 to 102" and "Core rules for 93 to 102" in this file and read those two sections. They set the rounds, the testing, the limits and the "new looks ship on" rule for this card.

**Starter code:** `98-camera.patch`, in the folder named in the Core plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** the picture no longer sits still for a whole act. In Acts 1, 2, 3, 5 and 6 the view glides to a new spot when the music changes: wide over the crowd for lasers and phones, side of the stage for the DJ, close for the quiet parts, then back to the middle for the payoff. Acts 4 and 7 already do this. In Act 2, the "Wide arena" and "Stage side" views show the show instead of a black picture.

**Read first**
- `src/data/demoLighting.ts`: `signalTowerCameras` and `signalTowerCamera` (12 to 20). This is the pattern to copy.
- `src/App.tsx`: `updateDemoCamera` (1385 to 1393). It returns early for every stage except Signal Tower, which is why the other acts never move. Moving the camera by hand sets `demoCameraManual`, and the next act start clears it.
- `src/engine/StageEngine.ts`: `setCameraPreset` (5560), the `wide_arena` case (5645) and the `stage_side` case (5654).
- `src/data/venueBounds.ts`: the warehouse walls are 14 m either side of the middle. The two views stand at x = 22 and x = -14.5, so the camera is outside the building.

**Steps**
1. `StageEngine.ts`, `wide_arena`: between the `this.room` branch and the final `else`, add `else if (this.currentRig?.venue === 'warehouse') { this.cameraTargetPos.set(13, 7.5, 26); this.cameraTargetLook.set(0, 4.5, 0); }`.
2. Same file, `stage_side`: between the `this.room` branch and the final `else`, add the same kind of branch with position `(-10, 4.6, 11)` and look `(2, 4, 0)`. Leave the Signal Tower branch first. Both spots were tried on the live site in Act 2, at 60 s and 135 s. Update the pinned hash.
3. `demoLighting.ts`: add a frozen `detroitCameras` table, keyed by `lightingProfileId` and then by section label, and `export function detroitActCamera(position: DemoPosition): CameraPreset` that returns the table entry or `'foh'`. Only these sections move. Every other section is `'foh'`.

| Act | `wide_arena` | `stage_side` | `front_row` |
|---|---|---|---|
| `detroit-act-1` | Mirror Ball, Phone Stars, Second Wave | none | none |
| `detroit-act-2` | Laser Tunnel, Detroit Peak | Warehouse Drop, Concrete Drive | Pressure Rise, Reset Pull, Final Climb |
| `detroit-act-3` | Neon Chorus, Crowd Climb, Last Call | Mall Floor, Guitar Break | Bridge Lift |
| `detroit-act-5` | Mainstage Drive, Laser Sweep, Movement Peak, Overdrive, Mega Climax | none | Skyline Breath, Dark Horizon, Final Lift |
| `detroit-act-6` | Hits the Floor, Midnight Blues, Deep Ride, Arena Finale | none | Solo Beam |

4. `App.tsx`, `updateDemoCamera`: replace the first line and the `const camera` line with:
   - `if (demoCameraManual.current || cameraDirectorRef.current?.isEnabled()) return;`
   - `const tower = isSignalTower(rigRef.current);`
   - `if (!tower && !position.lightingProfileId?.startsWith('detroit-act-')) return;`
   - `const still = prefersReducedMotionRef.current || window.innerHeight > window.innerWidth;`
   - `const camera = tower ? signalTowerCamera(position) : still ? 'foh' : detroitActCamera(position);`
   Leave the rest of the function alone.

**Keep as is**
- `signalTowerCamera` and everything Acts 4 and 7 do today. `tests/showcase.test.mjs` (282 to 287) pins it.
- The glide itself, the other views, and every camera position outside the warehouse.
- Someone who moves the camera, picks a view, or uses Director View keeps control until the next act starts.

**Done when**
- In Act 2, the `wide_arena` and `stage_side` cameras are inside the walls (x between -13.5 and 13.5, z under 34).
- Seeking one second into each section of Acts 1, 2, 3, 5 and 6 gives the view in the table. Every act opens on `foh`.
- After a view is picked by hand, seeking to another section doesn't move the camera.
- With reduced motion on, or in a portrait window, the camera stays on `foh`.

**Tests**
- New unit file `tests/detroit-cameras.test.mjs`: every label in the table exists in that act's `sections` in `DETROIT_CONCERT_ACTS`, the first section of each act gives `foh`, and an unknown label or act gives `foh`. Call `StageEngine.prototype.setCameraPreset` on a small stand-in object, as `tests/venues.test.mjs` does (57 to 66), to check the two warehouse spots.
- New browser spec `tests/e2e/detroit-cameras.spec.mjs`: `/?probe&no-sw`, start the act with `startConcertAct`, move with `seekTrack` and read `camera()`. Cover the four points above. Wait for `cameraPose()` to settle, then save one screenshot for each act and view in the table (about a dozen).
- Look at those screenshots. Each should show the stage or the crowd, with nothing solid covering more than a third of the picture. If one doesn't, change that entry to `foh` and log it.
- Unit files to run: `showcase`, `venues`, `f6-lagoon`. Browser specs to run: `showcase`, `b5-detroit-showcase`, `detroit-concert`.
- No `look-sheet` pictures. That script sets its own camera, so it can't show this change, and it isn't affected by it.

**Quest:** the headset show never loads `App.tsx`. In a headset the person's own position wins, as today.
**Startup size:** about 1.5 KB, most of it in `demoLighting.ts` (measured).
**If it runs long:** ship steps 1 and 2, then the table for Acts 2, 3 and 5 only.
**Left for later:** slow push-ins during long sections. Making beams stop at walls was here before. A trace of every laser showed they all aim over the crowd, and solid walls already hide what is behind them, so almost nobody would have seen it.

#### Sprint 99: a DJ who performs

**Rules first:** find "Core plan 93 to 102" and "Core rules for 93 to 102" in this file and read those two sections. They set the rounds, the testing, the limits and the "new looks ship on" rule for this card.

**Starter code:** `99-dj.patch`, in the folder named in the Core plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** the still, black DJ shape becomes a helmeted figure in a dark jacket with a glowing visor and headphones. The head nods with the beat, one hand rides the mixer, the other taps the deck, and one arm goes up for the first two bars of each drop and finale. In Cinematic it casts a real shadow. Act 1 has no booth and an empty stage today, so it gets the booth and the DJ too.

**Read first**
- `src/engine/geometryBuilders.ts`: `createDjBooth` (936 to 991). The old figure is lines 971 to 989. `batchHardware` (220) merges everything in a group by material and drops nested groups.
- `src/data/stageEquipment.ts`: the booth constants (10 to 15). In booth space the table top is at y 1.15, the mixer is at (0, 1.19, 0.05), the decks are at x -1.05, -0.58, 0.58 and 1.05, and the audience is towards +z.
- `src/engine/StageEngine.ts`: the booth build (6976 to 6982), `freezeLocalTransforms(stageGroup)` (7035), the reset `this.djStripMat = null` (6826), the strip colour update (10374), the probe object near `ledWalls` (about 3898) and `dispose()` (about 10565).
- `src/data/concertSetlist.ts`: `case 'detroit-act-1'` (346).
- `docs/assets.md`, line 163, on respectful depictions. That is why the figure has no face and no skin tone. The bundled crowd people can't be used here: they are still models without a skeleton.

**Steps**
1. `createDjBooth`: put the old torso, head, headphones and the four arm tubes into their own `THREE.Group` named `'DJ silhouette'`, not into `group`. Give the headphones `silhouetteMat` instead of `mats.chrome`, so the whole figure is one mesh. Call `batchHardware(silhouette)`. After the existing `batchHardware(group)`, set `userData.noBatch = true` on that mesh and call `group.add(silhouette)`. Return `{ group, stripMat, silhouette }`. Keep the role `'audience'` on these parts.
2. New lazy file `src/engine/djPerformer.ts`. It exports `createDjPerformer(stripMat: THREE.MeshBasicMaterial)`, which returns `{ group, update, diagnostics, dispose }`.
3. Materials: body `MeshStandardMaterial` `0x232a3d`, roughness 0.62. Helmet `0x3a4562`, roughness 0.35, metalness 0.2. The visor, cup rings and a 0.30 × 0.025 m chest stripe use the passed `stripMat`, so they follow the show colour and go dark with the master and blackout. Every mesh gets `withExportRole(mesh, 'performer')` and `userData.noBatch = true`.
4. Shapes. These exact sizes were built and photographed in the concert, so use them as written. Lay the shoulder bar and the cups on their side with `rotateZ(Math.PI / 2)` and turn the cup rings with `rotateY(Math.PI / 2)`, before moving them into place. Make the rounded parts with a small helper in this file, `capsule(radius, length, capSegments, radialSegments)`: take `new THREE.SphereGeometry(radius, radialSegments, capSegments * 2 + 1)` and move each point to `y + Math.sign(y) * length / 2`. Don't use `THREE.CapsuleGeometry`. Nothing else uses it, so it would add 1.3 KB to the startup files.
   - Chest pivot: a group at (0, 0.95, -0.5) in booth space. In it, one body mesh merged from three parts: torso `capsule(0.17, 0.21, 4, 12)` scaled (1.18, 1, 0.72) with its centre at y 0.28, shoulder bar `capsule(0.075, 0.26, 3, 10)` on its side at y 0.46, and neck `CylinderGeometry(0.055, 0.065, 0.12, 10, 1)` at y 0.58. The chest stripe is a box 0.30 × 0.025 × 0.02 at (0, 0.36, 0.118).
   - Head pivot: a group inside the chest group at (0, 0.60, 0), so the head leans with the body. Helmet mesh, merged: `SphereGeometry(0.15, 16, 12)` scaled (0.94, 1.08, 1) at y 0.15, two cups `CylinderGeometry(0.075, 0.075, 0.05, 14)` on their side at (±0.155, 0.14, 0), and a headband `TorusGeometry(0.17, 0.014, 6, 18, Math.PI)` at y 0.15. Glow mesh, merged: visor `CylinderGeometry(0.152, 0.152, 0.055, 14, 1, true, -1.0, 2.0)` at (0, 0.17, 0.004) and two cup rings `TorusGeometry(0.052, 0.008, 5, 14)` turned to face out at (±0.182, 0.14, 0).
   - Arms: shoulders at (±0.21, 1.41, -0.5) in booth space, not inside the chest group. Upper arm `capsule(0.048, 0.32, 3, 8)`. Forearm `CylinderGeometry(0.034, 0.042, 0.36, 8, 1)` with a hand `SphereGeometry(0.05, 8, 6)` merged at its tip.
   - That makes 8 meshes and 1,768 triangles.
5. `solveTwoBone(shoulder, target, l1, l2, pole, outElbow, outHand)`, exported and pure: clamp the distance `d` to `l1 + l2 - 0.01`, then `a = (l1*l1 - l2*l2 + d*d) / (2*d)` and `h = sqrt(max(l1*l1 - a*a, 0))`. The elbow is `shoulder + dir*a + side*h`, where `side` is `pole` with its part along `dir` removed, then normalised. Reuse module-level vectors, so a call creates nothing.
6. `djArmRaise(pos)`, exported and pure: 1 when `sectionId` is `drop` or `finale`, `sectionBars >= 4` and `barInSection < 2`. Otherwise 0, also when `pos` is undefined.
7. `update({ t, dt, beat, pos, reduced })`, with `amp = reduced ? 0.35 : 1`:
   - `nod = Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * beat), 2)`. It is smooth, so nothing snaps.
   - Head `rotation.x = 0.05 + 0.30 * nod * amp + 0.04 * Math.sin(t * 0.9)`. Chest `rotation.x = 0.03 + 0.06 * nod * amp` and `rotation.z = 0.04 * Math.sin(t * 1.7) * amp`.
   - `raise += ((reduced ? 0 : djArmRaise(pos)) - raise) * (1 - Math.exp(-9 * dt))`.
   - Right hand target (0.18 + 0.04·sin(0.9t), 1.26, -0.06 + 0.02·sin(0.6t)), pole (0.6, -0.5, -0.4).
   - Left hand target goes from (-0.46, 1.25 - 0.02·nod·amp, -0.08) to (-0.32, 2.06, -0.44) by `raise`. Its pole goes from (-0.6, -0.5, -0.4) to (-0.9, 0.1, 0.2).
   - Place each tube at its midpoint and turn it with `setFromUnitVectors`, as `addTubeStrut` does.
8. `StageEngine.ts`: add the fields `djPerformer` and `djSilhouette`. In the booth block store `this.djSilhouette = dj.silhouette`. When `!this.xrShowLighting`, load the file with `void import('./djPerformer').then(…)`. In the callback, return if `this.disposed` or `this.djSilhouette !== dj.silhouette`, then create the performer and `dj.group.add` it. Add it only there: anything added earlier is frozen at line 7035 and won't move. Declare the field type as `ReturnType<typeof import('./djPerformer').createDjPerformer> | null`, so the file stays lazy. At the reset (6826) dispose the old performer and set both fields to `null`.
9. Beside the strip colour update (10374): `const inVr = this.webXrLease !== null;`. Show the performer when `!inVr`, and the old figure when `inVr` or no performer exists yet. Call `update({ t, dt, beat: audio.musicClock?.beat ?? t, pos: demo, reduced: this.prefersReducedMotion || this.renderSettings.reducedEffects })`. Also dispose it in `dispose()`, and add `djPerformer: this.djPerformer?.diagnostics() ?? null` to the probe, with `meshCount`, `triangles`, `headPitch` and `raise`.
10. `concertSetlist.ts`, `case 'detroit-act-1'`: add `rig.audioRig = { ...rig.audioRig, djBooth: true };`. The rig is already a copy, so the preset doesn't change.
11. Update the pinned hash for `StageEngine.ts`.

**Keep as is**
- The booth table, strips and decks, and the name `'DJ booth'`. Tests pin it.
- `heroShadows.ts` and `stageGlb.ts`. The role `'performer'` already casts a shadow and already stays out of stage exports.
- The headset shows the old figure, so Acts 2 to 7 cost the same there. Don't edit `presets.ts`.

**Done when**
- `graphicsProbe().djPerformer` has at most 10 meshes and 2,000 triangles in all seven acts on a desktop.
- The solved hand is within 0.01 m of each resting target, and the arm lengths stay 0.32 and 0.36, also when the target is out of reach.
- `raise` is above 0.9 half a second into a drop and below 0.1 one second after bar 2.
- In the headset, Act 1 grows by at most 10 calls and 2,500 triangles for each eye. Acts 2 to 7 stay at or under 149 calls and 416,798 triangles.

**Tests**
- New unit file `tests/dj-performer.test.mjs`: `solveTwoBone`, `djArmRaise`, the mesh and triangle limits, the roles, and `classifyHeroShadowMesh` giving `cast: true` for the body.
- New browser spec `tests/e2e/dj-performer.spec.mjs`: `/?probe&no-sw`, `startConcertAct(0)` and `startConcertAct(5)`, seek to a drop and wait for `raise`.
- Unit files to run: `concert-setlist` (it also checks that the headset viewpoints in Act 1 stay clear), `gear-models`, `stage-detail`, `stage-glb`, `f6-lagoon`.
- Browser specs to run: `stage-export-roles`, `b5-detroit-showcase`, `xr2-show`, `xr-c5-touring`, `concert-optics`.
- Pictures: `--optics --shots 1:40,1:102,2:49,3:60,5:161`. Look for arms going through the mixer, a gap at the elbow, or the old figure showing through the new one.

**Quest:** run `xr2-show.spec.mjs`. The new figure is never loaded there.
**Startup size:** the figure is a lazy file. The rest adds about 0.9 KB (measured).
**If it runs long:** ship the figure with the nod and the mixer hand, without the raised arm.
**Left for later:** a full band, after the owner has seen drawings.

#### Sprint 100: live cameras on the side screens

**Rules first:** find "Core plan 93 to 102" and "Core rules for 93 to 102" in this file and read those two sections. They set the rounds, the testing, the limits and the "new looks ship on" rule for this card.

**Starter code:** `100-side-cameras.patch`, in the folder named in the Core plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** in Acts 4 to 7, both side screens cut to a live close-up of the DJ for four bars at a time during drops and finales, then cut back to the graphics.

**Needs first:** Sprint 99, so there is a DJ worth filming.

**Read first**
- `src/engine/avCameraPip.ts`: `AvCameraPipRenderer.render` (about 196 to 322). Copy how it saves and restores the renderer, and how it resets the draw counters.
- `src/engine/StageEngine.ts`: `wingMat` (7186 to 7189), which is one material shared by both side screens. The LED loop `for (const m of this.ledWallMats)` (10222 to 10234) rewrites brightness and mode every frame. `bindScreenTexture` (5853). The existing picture-in-picture block in `renderViewport` (2963 to 2984) has the checks to copy.
- `src/engine/shaders.ts`: the custom picture mode (about 755) and `mediaUV` (about 611). If the picture has the same shape as the screen, it fills it with no bars.
- `src/data/demoShow.ts`: `DemoPosition` (106). `barInSection` starts at 0 and `lightingProfileId` is `'detroit-act-N'`.

**Steps**
1. In `avCameraPip.ts` add the exports `SIDE_CAM_ACTS` (`detroit-act-4` to `detroit-act-7`), `SIDE_CAM_MAX_PIXELS = 57_600`, `SIDE_CAM_THROTTLE_MS = 67`, `SIDE_CAM_MIN_DWELL_MS = 1500`.
2. `sideCameraSize(aspect)`, pure: the largest even width and height with that shape, at most 57,600 pixels and between 64 and 320 on each side. Aspect 1 gives 240 × 240. Aspect 0.625 gives 188 × 300.
3. `sideCameraBurst(pos)`, pure: returns shot 0, shot 1 or -1. It is -1 unless `pos` exists, is not `beforeDownbeat` or `finished`, the act is in `SIDE_CAM_ACTS`, `sectionId` is `drop` or `finale`, and `sectionBars >= 8`. With `bar = barInSection % 16`, return `(sectionIndex + Math.floor(barInSection / 16)) % 2` when `bar >= 4 && bar < 8` and the four bars fit in the section (`barInSection - bar + 8 <= sectionBars`). Otherwise -1.
4. `sideCameraShots(baseY, boothZ)`, pure. Shot 0 stands at `[0, baseY + 1.70, boothZ + 3.4]`, looks at `[0, baseY + 1.52, boothZ - 0.45]`, field of view 21. Shot 1 stands at `[-2.4, baseY + 1.75, boothZ + 2.2]`, looks at `[0.05, baseY + 1.52, boothZ - 0.45]`, field of view 23. Both were photographed with the new DJ in Acts 4 to 7, square and at 0.625. The helmet, both hands and the mixer are always in the picture, and nothing stands in front. On the tall screens the decks are cut off at the sides, which is fine.
5. `class AvSideScreenCamera` with one `WebGLRenderTarget` (unsigned byte, depth buffer, no multisampling, linear filter) sized from the side screen's `uAspect`. Methods: `tick`, `render`, `diagnostics`, `onContextLost`, `dispose`. Two public fields link them, because the first picture must be drawn before the screens may show it:
   - `shot`: 0, 1 or -1. Only `tick` sets it. -1 means the camera is off.
   - `live`: `true` once `render` has drawn a picture in this burst. `tick` sets it back to `false` whenever `shot` is -1.
6. `tick({ pos, wing, baseY, nowMs, brightness, graphicsMode })` sets `shot`, then returns `live`:
   - Keep a running average of the time between ticks (`0.9 * average + 0.1 * Math.min(gap, 100)`). Stop above 28 ms and start again below 22 ms.
   - Ignore a change of shot within 1.5 s of the last one.
   - When `live` is true, set on `wing.uniforms`: `uCustomTex` to the target, `uHasCustom` 1, `uCustomTexDecode` 0, `uMode` `LED_MODE_INDEX.custom`, `uBrightness` the given brightness.
7. `render({ renderer, scene, wing, blackout, nowMs, hide })`: do nothing when `shot` is -1. Draw at most every 67 ms, and at once while `live` is false. Set `live = true` after the first picture. Before drawing, set `uHasCustom` to 0, `uCustomTex` to `null` (the shader still declares the picture, so `uHasCustom` alone doesn't stop the loop), `uMode` to `graphicsMode` and `uBrightness` to the normal brightness. Put everything back in `finally`. The screens must never sample the picture while it is being drawn, or WebGL reports a feedback loop. Restore the hidden objects from last to first, so one listed twice still comes back. Don't restore `renderer.info.render.frame`: three.js uses it to upload each buffer once per frame, and winding it back makes lamps and beams judder. On blackout, clear the target to black. Camera near 0.25, far 80.
8. `StageEngine.ts`: add the fields `sideCam`, `sideCamLoading`, `sideCamWing`, `sideCamBaseY`, `sideCamLive` and `sideCamGraphicsMode`. Set `sideCamWing = wingMat` after line 7189, and `sideCamBaseY = stageSurfaceHeight(rig, 0, DJ_BOOTH_Z)` in the booth block. Reset both to `null` beside `this.djStripMat = null`.
9. Add `sideCamEligible()`: `renderTier === 'high'`, and none of these: `xrShowLighting`, `webXrLease`, `offlineSession`, `captureFrameObserver`, `stillCaptureActive`, `sbsMode !== 'off'`, `prefersReducedMotion`, `disposed`.
10. Right after the LED loop (10234): if eligible, in a Detroit act, with both fields set, load `./avCameraPip` once, then every frame set `sideCamLive` to what `tick` returns (pass `previewLedBright` as `brightness`). When `sideCamLive` goes from true to false, call `this.bindScreenTexture()`. If it stops being eligible in the middle of a burst, set `sideCam.shot = -1` and `sideCam.live = false` and do the same.
11. In `renderViewport`, after the picture-in-picture block (2984): if eligible and `sideCam.shot >= 0`, call `render`. Don't wait for `sideCamLive` here: `tick` needs this first picture before it can return true. Pass each `crowdBatches` mesh and its phones, the detailed people and the selection highlight in `hide`. Leave out `this.crowdMesh`: it is already one of the batches. They stand behind the camera, and skipping them saves most of the cost.
12. Add `sideCamera: this.sideCam?.diagnostics() ?? null` to `ledWalls` in the probe. Call `onContextLost()` and `dispose()` where the existing picture-in-picture does. Update the pinned hash.

**Keep as is**
- Acts 1 to 3, the Signal Tower show on its own, phones, and the main wall. Act 2's side stacks are separate screens and stay on graphics.
- The existing exports of `avCameraPip.ts`. Tests pin them.

**Done when**
- `graphicsProbe().ledWalls.sideCamera.active` is true only in bars 4 to 7 of each 16 bars of a drop or finale in Acts 4 to 7.
- The camera is on for at most 25% of the bars in any act. There are never two cuts within 1.5 s.
- On blackout the side screens have brightness 0 and the target is black.
- The whole crowd is still visible after a burst.
- The browser console shows no `INVALID_OPERATION` and no feedback-loop message during a burst.

**Tests**
- New unit file `tests/side-screen-camera.test.mjs`: the sizes above, `sideCameraBurst` over the real `DETROIT_CONCERT_ACTS`, and a stand-in renderer copied from `av-camera-frustums-pip.test.mjs` that checks `uHasCustom` is 0 while drawing and everything is put back.
- New browser spec `tests/e2e/side-screen-camera.spec.mjs`: `/?probe&no-sw`, `startConcertAct(5)`, `seekTrack(72)`, then wait for `sideCamera.active`. Save a front-of-house screenshot there, and do the same for Act 4 at 156 s, Act 5 at 71 s and Act 7 at 57 s. Save one more with blackout on.
- Unit files to run: `av-camera-frustums-pip`, `f6-lagoon`. Browser specs to run: `av-camera-frustums-pip`, `studio-screens-hangs`, `b5-detroit-showcase`.
- Look at those five screenshots instead of `look-sheet` pictures. That script jumps through time in quarter-second steps, so the frame-time check in step 6 can switch the cameras off there. The part of the DJ above the decks should fill about 45% of the side screen's height. If not, change the field of view in step 4.

**Quest:** `sideCamEligible()` is false in both headset modes, so the file is never loaded.
**Startup size:** the new code is in a file that already loads late. About 40 lines in `StageEngine.ts`.
**If it runs long:** ship Act 6 with shot 0 only.
**Left for later:** the older picture-in-picture camera in the same file also winds back `renderer.info.render.frame`, and its test pins that. the side cameras in exported videos, and Act 2's side stacks.

#### Sprint 101: crowd wristbands

**Rules first:** find "Core plan 93 to 102" and "Core rules for 93 to 102" in this file and read those two sections. They set the rounds, the testing, the limits and the "new looks ship on" rule for this card.

**Starter code:** `101-wristbands.patch`, in the folder named in the Core plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** everyone in the Detroit crowd wears a small glowing wristband. The lights roll from front to back in waves, wash the crowd in the act's two colours, and sparkle in time with the music. Quiet sections stay nearly dark. Drops light up the whole room.

**Needs first:** the `sectionEffects` table from Sprint 93 (steps 5 to 8 of that card, in this file). If `sectionEffects` isn't anywhere in `src` yet, do those four steps first.

**Read first**
- `src/engine/concertCrowdArchetypes.ts`: `BalladPhoneSystem` (729 to 834) and its two shaders (about 680 to 720). It draws many points in one call. Copy it. The file already loads late.
- `src/engine/concertOpticsDirector.ts`: `OpticsCrowdAnchor` (63), `ConcertOpticsHost` (75), `EnvironmentEmittersFrameInput` (339), `releaseDetroitOpticsOverride` (834), `setDetroitActOpticalScenery` (1102), `updateDetroitSectionDynamics` (1185), `evaluateDetroitArmMotion` (1206), `reflectionCaptureExclusions` (1509), `onRigRebuilt` (1611), `updateEnvironmentAndEmitters` (about 1745), `getDiagnostics` (1855).
- `src/engine/geometryBuilders.ts`: `CrowdBaseTransform` (about 1250). Every person is in `getCrowdBaseTransforms()`, whichever way they are drawn. Attach the lights there, never to a figure.

**Steps**
1. `concertCrowdArchetypes.ts`: add `WRISTBAND_MAX_INSTANCES = 680` and `class CrowdWristbandSystem`, built like the phone system (one instanced quad, additive, `depthWrite: false`, role `'preview'`, `frustumCulled = false`, name `'Crowd wristbands'`). Per person: `wbAnchor` (x, feet y, z) and `wbParams` (scaleY, seated 0 or 1, a random 0 to 1, a raise amount 0.4 to 1). Get the random numbers from `mulberry32(0x57a1b4d)` in crowd order.
2. Methods: `rebuildFromCrowd(anchors)`, `setEnabled(on)`, `setTargetMix(wave, wash, sparkle, base)`, `update(input)`, `getActiveCount()`, `getMix()`, `dispose()`. `update` moves the live mix towards the target with `Math.min(1, dt * 3)`. When off, not allowed, on blackout or at master 0: `visible = false`, `instanceCount = 0`, intensity 0. Otherwise the intensity is `previewMaster * 1.8` (starting value).
   - Add up how far the beat moves beyond three beats a second, in either direction: `drift = max(0, drift + abs(step) - dt * 3)`. When it passes 0.15, set it to 0, set the live wave, wash and sparkle to 0, and hold them there for half a second. Don't update `uBeat` during the hold, so the colours stay still too. Dragging the track slider or holding an arrow key on it could otherwise make 680 lights flicker.
3. Vertex shader. Wrist height is `scaleY` times a value that goes from 0.95 (seated) or 1.30 (standing) up to 1.50 or 2.05, by arm lift times the person's raise amount. Sideways offset 0.24 m to the left or right (by the random number), plus `(random - 0.5) * 0.16` m. Quad half size `max(0.07, distance * 0.0042)` m. These sizes come from pictures: at the first, smaller ones nobody could see the wristbands from front of house.
4. Fragment shader: the phone's halo and near-camera fade with a tighter core, `exp(-14.0 * r * r)`, that is up to 45% white, ending with `DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL`. Brightness is the sum below, limited to 1. `beat` is in beats.
   - Wave: `smoothstep(0.55, 1.0, 0.5 + 0.5 * sin(6.2831853 * ((z - uFrontZ) * 0.07 - beat * 0.25)))`.
   - Wash colour: `mix(primary, accent, 0.5 + 0.5 * sin(6.2831853 * (x * 0.035 + beat * 0.0625)))`. Wash brightness: `0.5 + 0.3 * exp(-3.0 * fract(beat))`.
   - Sparkle: a person is picked when `fract(sin((random * 91.7 + floor(beat * 0.5)) * 127.1) * 43758.5453) > 0.82`. It fades with `exp(-5.0 * fract(beat * 0.5))` and is 60% white.
   - Reduced motion: a steady wash, no wave, no sparkle.
5. `concertOpticsDirector.ts`: give `OpticsCrowdAnchor` optional `scaleY`, `pose` and `phase`. Give `ConcertOpticsHost` an optional `isXrShowEngine?: () => boolean`. Give `EnvironmentEmittersFrameInput` an optional `beat`, and `reducedMotion` if Sprint 94 hasn't added it already.
6. Same file: add `wristbands: boolean` to `DetroitActOpticsProgram`, `true` for all seven acts. Export `WRISTBAND_ROLE_MIX` (starting values):

| Section role | Wave | Wash | Sparkle | Base |
|---|---|---|---|---|
| intro | 0 | 0 | 0.35 | 0.05 |
| groove | 0 | 0.45 | 0.20 | 0.10 |
| build, rebuild | 0.45 | 0.35 | 0.15 | 0.12 |
| drop, finale | 0.85 | 0.55 | 0.45 | 0.18 |
| breakdown | 0 | 0 | 0.55 | 0.04 |
| outro | 0 | 0.25 | 0.10 | 0.06 |

7. Same file: add `wristbands?: 'role' | 'wave'` to `DetroitSectionEffects`. In `updateDetroitSectionDynamics`, on every call (it runs each frame, and the wristbands load late, so doing this only when the section changes would leave the first section dark): if `this.sectionEffects` is set, then `'role'` uses the table above, `'wave'` uses `setTargetMix(0.9, 0, 0, 0.04)`, and a missing key uses `setTargetMix(0, 0, 0, 0)`. If it is `null`, use the table above. In Act 1's `sectionEffects`, give `wristbands: 'role'` to `Soaring Lead`, `Second Wave` and `Curtain Rise` only.
8. Same file, `setWristbandsEnabled(on)`: create the system only when `renderTier === 'high'`, not in a headset, and after `await this.preloadConcertCrowd()`. Then call `rebuildFromCrowd(this.host.getCrowdBaseTransforms())`. Call it with `program?.wristbands ?? false` right after `setBalladPhonesEnabled(wantsPhones)` (1157), and with `false` when there is no act and in `releaseDetroitOpticsOverride`.
9. Same file, the rest: rebuild it in `onRigRebuilt`. Store the arm lift at the end of `evaluateDetroitArmMotion` and pass it on. Call its `update` in `updateEnvironmentAndEmitters` with `beat ?? timeSec * 2`, the primary and accent colours, and `frontZ = stageDepth / 2`. Add its mesh to `reflectionCaptureExclusions`. Add `wristbands: { enabled, activeCount, mix }` to `getDiagnostics`. Dispose it in `dispose`. In `onWebXrExit`, create it if an act that started in the headset left it out.
10. `StageEngine.ts`: pass `isXrShowEngine: () => Boolean(this.xrShowLighting)` to the director (about 1541), and `beat: audio.playing ? audio.musicClock?.beat : undefined` and `reducedMotion: this.prefersReducedMotion || this.renderSettings.reducedEffects` to `updateEnvironmentAndEmitters` (10415). Update the pinned hash.

**Keep as is**
- The phones, the confetti, the flash limiter and `XR_BUDGET_FALLBACK_ORDER`.

**Done when**
- In all seven acts on a desktop, the probe's `wristbands.activeCount` equals the crowd size in a drop (at most 680). It is 0 on blackout and at master 0.
- Exactly one more draw call and at most 1,360 more triangles.
- No point of light changes faster than 3 times a second. The wave is at most 0.6 Hz, the wash 2.35 Hz and the sparkle 1.2 Hz at the fastest act (141 bpm). Check it from the constants.
- Act 1 has no wristband light outside the three sections named above.

**Tests**
- New unit file `tests/crowd-wristbands.test.mjs`, with the setup from `tests/concert-crowd.test.mjs`: the limit of 680, seated and standing heights, the easing, blackout, and the rates.
- New browser spec `tests/e2e/crowd-wristbands.spec.mjs`: seek each act to a drop (Act 5 to 161 s, because `Mainstage Drive` has no wristbands after Sprint 102), check the count, then check 0 on blackout.
- Unit files to run: `touring-showcase`, `concert-crowd`, `sprint5-venue-crowd-mirrorball`, `f6-lagoon`. Browser specs to run: `b5-detroit-showcase`, `xr-c5-touring`, `concert-optics`.
- Pictures: `--shots 1:110,3:60,5:161,6:110,7:60`.

**Quest:** never created on phones, in a headset session, or in the headset show.
**Startup size:** about 2.7 KB (measured). The new class loads late, but the director's part doesn't.
**If it runs long:** ship the wash and the sparkle at a fixed wrist height, without the wave. Then in Sprint 102, use `'role'` where its table says `'wave'`.

#### Sprint 102: a signature moment for every act

**Rules first:** find "Core plan 93 to 102" and "Core rules for 93 to 102" in this file and read those two sections. They set the rounds, the testing, the limits and the "new looks ship on" rule for this card.

**Starter code:** `102-signature-moments.patch`, in the folder named in the Core plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** each act from 2 to 7 gets one effect that owns a short, dark section by itself: lasers, the mirror ball, the video wall, the wristbands or the phones. A few sections later that effect comes back in a big payoff together with the others.

**Needs first:** Sprints 93, 94 (the mirror ball's light) and 101. Read steps 5 to 8 of the Sprint 93 card and step 7 of the Sprint 101 card in HANDOFF.md. This card only adds tables and one switch on top of them. If `mirror-ball-spot` isn't anywhere in `src` yet, do steps 5 to 7 of the Sprint 94 card first, or Act 3's moment stays dark.

**Read first**
- `src/engine/concertOpticsDirector.ts`: `DetroitSectionEffects`, Act 1's `sectionEffects`, and the programs for Acts 2 to 7 (about 143 to 300).
- `src/data/concertSetlist.ts`: `DETROIT_CONCERT_ACTS` (50 to 295). Copy the labels from here. A wrong label silently does nothing.
- `tests/touring-showcase.test.mjs` (228 to 425): confetti is pinned to Act 7.

**The plan**

| Act | Signature | Alone in | Payoff in |
|---|---|---|---|
| 2 | Lasers | Laser Tunnel | Second Impact |
| 3 | Mirror ball | Bridge Lift | Club Rush |
| 4 | Video wall | Starlight | Tower Peak |
| 5 | Wristbands | Laser Sweep | Movement Peak |
| 6 | Phones | Midnight Blues | Arena Finale |
| 7 | Lasers | Dub Laser Solo | Grand Encore |

**Steps**
1. `concertOpticsDirector.ts`: add `readonly sideCameras?: boolean` to `DetroitSectionEffects`, and a third value, `'stars'`, to `wristbands`. It calls `setTargetMix(0, 0, 0.5, 0.4)`: a steady glow with soft white twinkles. As in Sprint 93, a listed section switches off every effect it doesn't name.
2. Same file: add frozen constants for the combinations, then a frozen `sectionEffects` table to each program. Give every section of the act exactly one entry. `X` is `pixelFx`, `W` is `wristbands: 'role'`, `V` is `wristbands: 'wave'`, `M` is `mirrorBall`, `P` is `phones`, `C` is `sideCameras`, `S` is `wristbands: 'stars'`.

| Act | Nothing | X | X W | Other |
|---|---|---|---|---|
| 2 | Steel Floor, Sub Pocket, Laser Tunnel, Reset Pull, Flash Cut, Blackout | none | Pressure Rise, Warehouse Drop, Machine Pulse, Second Impact, Concrete Drive, Final Climb, Detroit Peak | none |
| 3 | Count-In, Guitar Break | Mall Floor | Neon Chorus, Second Chorus, Crowd Climb | M: Bridge Lift. M X W: Club Rush, Last Call |
| 4 | Signal Open, Starlight, Midnight Laser | Chasing Light, Real Time, Final Lift | First Horizon, Videoland | X W C: Tower Peak, Afterglow, Signal Climax |
| 5 | Arp Ignition, Skyline Breath, Dark Horizon, Night Air | Hart Plaza, Second Surge, Festival Climb, Final Lift | none | V: Laser Sweep. X C: Mainstage Drive. X W C: Movement Peak, Overdrive, Mega Climax |
| 6 | Solo Beam, Final Breath | Smoky Brass, Slow Burn, Velvet Pocket | none | P S: Midnight Blues, Warm Resolve. X W: Deep Ride. X W C: Hits the Floor, Arena Groove, Soul Surge. P X W C: Arena Finale |
| 7 | Dub Laser Solo | Echo Climb | Encore Rise, Final Ascent | P: Operatic Veil, Dub Space, Curtain Call. X W C: The Trail, Cathedral Wave, Encore Surge. P X W C: Grand Encore |

3. Side cameras, only if Sprint 100 is in: export a small getter from the director, `sideCamerasAllowed()`, that returns `!this.sectionEffects || this.sectionEffects.sideCameras === true`. A section with a table entry shows the cameras only if the entry names them. Add it to the checks in `sideCamEligible()` in `StageEngine.ts` and update the pinned hash. If Sprint 100 isn't in, skip this step and leave `C` out.

**Keep as is**
- Confetti, every act's `pixelFx` field, Act 1's table, the lighting data, the set list and the bar counts.
- The mirror ball's own on and off switch. Turning it off for a section means giving it no beams, as Sprint 93 does. The other switch rebuilds the ball.
- Calls that pass only a role, such as `updateDetroitSectionDynamics('intro', 2.0)`. They keep today's behaviour.

**Done when**
- A unit test goes through every section of Acts 2 to 7 in `DETROIT_CONCERT_ACTS` and finds exactly one entry for each, with none missing and none extra.
- In each section in the "Alone in" column, only the signature is active. In Act 6 the wristbands join the phones, because from the back of the arena the phones alone are a dozen tiny dots. In each payoff, everything listed for it is active.
- Log these visible changes: Act 3's mirror ball, lit all the way through since Sprint 94, now shows only in `Bridge Lift`, `Club Rush` and `Last Call`, and Acts 6 and 7 show phones only in the sections listed.

**Tests**
- Add the completeness test to `tests/touring-showcase.test.mjs`, and check there that confetti is still only in Act 7.
- Add two cases to `tests/e2e/crowd-wristbands.spec.mjs`: Act 5 at `Laser Sweep` has wristbands on (the unit test checks that pixel effects are off, because the probe doesn't show it), and Act 3's `mirrorBall.activeBeamCount` is 1 in `Bridge Lift` and 0 in `Neon Chorus`.
- Unit files to run: `touring-showcase`, `concert-setlist`, `sprint5-venue-crowd-mirrorball`. Browser specs to run: `b5-detroit-showcase`, `xr-c5-touring`, `concert-optics`, `crowd-wristbands`, and `side-screen-camera` if it exists.
- Pictures, alone then payoff for each act: `--shots 2:135,2:160,3:90,3:190,4:130,4:160,5:136,5:161,6:176,6:332,7:175,7:250`.
- Full gate: `-Gate wave` instead of the fast gate.

**Quest:** nothing new is drawn, and fewer effects are on at once.
**Startup size:** about 2 KB of data (measured). After this sprint the headset page is 631 B over its baseline. That passes with a warning (the limit is 1,536 B), but leaves little room for anything more.
**If it runs long:** ship Acts 2, 3 and 6 only. The other acts keep today's behaviour.
**Left for later:** low fog over the deck. There is no ground fog layer today, so it needs a new emitter.

#### VR plan 103 to 110 (agreed 2026-12-17)

**What the owner wants**
- The headset page looks as good as the desktop from the first second. Nothing good hides behind a setting.
- The plain headset address opens the Detroit concert, Act 1, in the classic theatre.
- The show comes first and the menu stays out of the way. Features are teased one at a time.
- Cool graphics first, efficient coding, small testing.
- The live site gets a visible improvement after every round, for early adopters.

**Who does what** (the same as for Sprints 93 to 102)
- Gemini (AGY) leads, applies the starter code, tests, commits and pushes. Nobody else commits or pushes.
- Claude Sonnet 5.5 reviews every diff. It can also do simple jobs while Gemini isn't editing. Gemini checks that work before committing it.
- Unfinished work goes to Claude Fable 5.2 first: `ask-fable.ps1 -TaskFile <path>` in the VR starter folder, from a clean tree, while Gemini isn't editing. It edits and tests but can't commit or push. Then Sonnet reviews the diff, and Gemini checks it and commits.
- Claude Opus 5.5 helps with hard coding problems and big decisions: `scripts\ask-advisor.ps1 -Advisor opus -QuestionFile <path>`. Claude Fable 5.2 helps with the really tough ones: add `-OpusModel fable`.
- No Codex while its credits are out. That rules out `scripts\overnight.ps1`, `-Advisor auto`, `-Advisor astra` and `-Reviewer astra`, which all call Codex.

**Rounds.** Eight cards, four rounds, in this order. Find code by its name, not by a line number.
- Round 1: Sprints 103 and 104. A lighter stage, then real stage light and mirror-ball dots.
- Round 2: Sprints 105 and 106, with the full gate. A picture that stays smooth, the DJ and the wristbands. This closes wave VR 1.
- Round 3: Sprints 107 and 108. The theatre is the front door, and the show comes before the menu.
- Round 4: Sprints 109 and 110, with the full gate. An easy way in, and a report from the headset. This closes wave VR 2.

**One round, step by step**
1. Note the commit you start from. That is `<base>`.
2. Do the cards in order from the starter code. Each card gets its own commit.
3. Review before the gate, so the gate runs once: `scripts\qa-diff.ps1 -Base <base> -Label "Round N"`. Check each finding against the code and fix the real ones, with a test for every bug. In Rounds 2 and 4 also run `scripts\wave-review.ps1 -Base <commit before the wave> -Label "VR 1" -Reviewer opus` (or `"VR 2"`).
4. Run the gate on the final code (see Testing).
5. Write one Overnight log entry for the round and commit it. This file keeps five entries, so move the oldest to `docs/archive/handoff-history.md` in the same commit.
6. Push with `git push origin main`. The owner approved a push after every round that passes, for these eight sprints (2026-12-17). `D:\stageforge` has no push guard on at the moment. Read the next cards while the site deploys. Before the next round's first commit, check that the GitHub Pages run of your commit passed and that the live Studio and headset pages load the new build, the same way as in the last rounds. If that takes longer than 30 minutes, carry on and check again before the next push. If the live site is broken, undo the round with `git revert`, push, and log it.

**If a card is blocked,** try its "If something doesn't fit" version first. That counts as the finished card. If that fails too, undo its commit with `git revert`, log `BLOCKED` with the reason, and finish the round with the cards that passed. Each patch expects the ones before it, so a later patch may then not apply in places. Write those places from its card, Fable first. 104 and 106 need 103. 110 needs 105. The others stand alone. If a round still fails its review or its gate, push nothing.

**Starter code.** All eight sprints have finished, tested code with their unit and browser tests, in `$env:USERPROFILE\.gemini\antigravity\scratch\stageforge-3d\vr-starter-code` on the owner's PC. Its `README.md` says how to apply each patch and how to tell that the result is exactly the tested code. The card still decides what finished means. If the folder is gone, write the code from the card.

**What the picture costs, for each eye.** The highest number in any seat and any section, with the full look, seen through a wide 110 degree lens. The limit is 165 draws and 420,000 triangles.

| | Before | After all eight |
|---|---|---|
| Act 1 | 71 draws, 130,000 triangles | 63 draws, 132,000 triangles |
| Act 2 | 104 and 209,000 | 95 and 204,000 |
| Act 3 | 95 and 52,000 | 77 and 52,000 |
| Act 4 | 164 and 383,000 | 143 and 286,000 |
| Act 5 | 152 and 441,000, over the limit, so every look on the list went off | 132 and 374,000, nothing switched off |
| Act 6 | 136 and 327,000 | 121 and 278,000 |
| Act 7 | 165 and 384,000 | 144 and 288,000 |
| Signal Tower | 162 and 396,000 | 135 and 299,000 |

The "after" numbers include the DJ, the wristbands, the dots and the stage light.

**What only a headset can tell.** No real headset has opened this page yet. All of it was tested with a fake headset on a desktop computer, which can count draws and triangles but can't say how fast a Quest is. So never write in a log, a card or the docs that something runs smoothly on a Quest. After Sprint 110 the owner can make a first visit with the checklist in `docs/vr.md` and paste the report.

**After that first report, not carded yet**
- If `Page's own work` is the larger part: trim the work in each frame, starting with `updateMatrixWorld`, `RenderBatcher.sync` and shader switches.
- If the graphics chip is the larger part: tune the numbers at the top of `xrLivePicture.ts`, then cut the mirror-ball dots or the split beams on a Quest.
- Stage sound on by default, the menu as a layer of its own, and 72 frames a second as the starting rate.

#### VR rules for 103 to 110

Read this before the card. For these eight sprints, the VR plan and these rules win wherever `AGENTS.md` or the rest of this file says something else. That covers:
- who codes, and which advisor and reviewer options to use;
- one review and one gate for each round, with the review first, and Opus for the wave review;
- rerunning timeouts (Testing 5) and the pictures;
- the push after every round that passes;
- the DJ and the crowd wristbands in the headset show (Sprint 106). `AGENTS.md` and rule 12 keep decorative models out of it. These two are the only exception. The text inside `qa-diff.ps1` and `wave-review.ps1` doesn't know about it, so a finding that only says they are there doesn't count.

Everything about safety, saved show versions, the Quest budget, the startup size, licences and git history still applies in full. `docs/implementation-plan.md` isn't used for these sprints.

**Building**
1. One card, one commit. If the code no longer matches a step, log what differs and do the smallest version that still gives the visible result. Log what was left out.
2. The new look ships on. Add no settings or menu toggles that the card doesn't name.
3. No change to the saved show format, physical output, arming, blackout, the flash limiter, Electron permissions, the service worker's code or CI. If a card seems to need one, the card is blocked.
4. The Studio must look and behave as before. These cards change the headset page, and Studio VR only where a card says so.
5. Every new light or effect goes dark on blackout, follows the master level, and never changes faster than 3 times a second. VR and the flat headset view never start before the visitor has passed the flashing-light warning.
6. **Headset budget:** at most 165 draws and 420,000 triangles per eye in every section, with `xrBudgetFallbackStep` 0. Signal Tower costs at most 141 draws and 385,000 triangles at entry. `vr-every-section` and `xr2-show` check this.
7. **Startup size:** the gate fails at +1,536 B over the baseline. After all eight sprints the headset page is 5,310 B under it and the Studio 3,008 B under it. Put new headset code in a file that loads late and list it in `scripts/xr-lazy-modules.mjs`. Its `id` must be the name of the built file, or the page breaks offline.
8. The numbers at the top of `xrLivePicture.ts` are starting values that only a real headset can settle. Don't tune them on a desktop computer.
9. After editing `StageEngine.ts`, `presets.ts` or `demoLooks.ts`, put the new hash in `tests/f6-lagoon.test.mjs` in the same commit. `update-hash.mjs` in the VR starter folder does it for you and prints the old and the new hash. Log both, with the file and the reason.

**Testing**
1. After each patch, run `npm run typecheck` and the unit files the card names, plus `tests/f6-lagoon.test.mjs`: `node --import ./tests/support/vite-unit-defaults.mjs --test tests/<file>.test.mjs`
2. Commit the card, then run `node "$vr\same-as-tested.mjs" N`. `$vr` is the VR starter folder. `SAME` means your code is exactly the code that passed every test in the trial, so run only the first browser spec in the card's list. `DIFFERENT` lists the files that differ. Then run all the browser specs in the list. Either way use a production build: `npm run build:web`, set `PW_PRODUCTION=1` and `PW_HARDWARE=1`, then `npx playwright test tests/e2e/<spec>.spec.mjs --workers=1`.
3. Rounds 1 and 3: after the review fixes, run `scripts\check-sprint.ps1 -Gate fast` once. It covers types, all unit tests, the build, the startup size, the browser safety tests and the Pages build. Then run `npm run desktop:prepare:built` and `npx playwright test --config=playwright.desktop.config.mjs --workers=1 --grep '@safety'`.
4. Rounds 2 and 4: run `scripts\check-sprint.ps1 -Gate wave` instead. It already covers step 3.
5. Four browser tests at once overload this PC. If 35 or fewer browser tests fail at four workers, rerun exactly those once, with `--workers=1` and nothing else running, and log their names. If they all pass, the step is green. Carry on from the next step with `-From safety-serial` (fast gate) or `-From perf` (full gate) instead of starting the gate again. If one fails again, it is a real failure: fix it. In the trial one browser test failed at four workers in Round 1, and it passed alone. Rounds 2, 3 and 4 had no failure.
6. If a review fix changes code, rerun the unit files and browser specs of the card it belongs to.

**Pictures**
- `node "$vr\vr-shot.mjs" --sprint N` takes the card's pictures with the fake headset and says where they are.
- Open every one and compare it with the picture of the same name (`.jpg`) in `$vr\pictures\sprint-N`. Those come from the tested code. Log what you saw in one line.
- Don't commit pictures or receipts for these sprints.

**Never skip:** blackout, flash limit, output-off, the warning before VR, startup size on the Pages build, and the safety list check.

#### Sprint 103: a lighter stage for headsets

**Rules first:** find "VR plan 103 to 110" and "VR rules for 103 to 110" in this file and read those two sections. They set the rounds, the testing, the limits and the push for this card.

**Starter code:** `103-lighter-stage.patch`, in the folder named in the VR plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** the big peak in Act 5 keeps its mirror ball, glare and confetti in the headset. Before, the stage cost more there than a headset may draw, so the page switched looks off. Nothing else should look different. The saving is what pays for Sprints 104 and 106.

**Know this first**
- The headset draws every picture twice, once for each eye, so each saved draw counts twice.
- Repeated parts are already drawn as instances, and the walls of the room are already merged. The stage and speaker gear was the largest group left.
- The merge writes each part's colour, roughness and metalness into its points, so every part keeps its own finish. Parts with a picture, a glow or see-through material are left alone.
- Some shared materials get the haze shader after the stage is built. The merge notices that and merges again, with the haze.
- The Studio keeps every part separate, because its detailed gear models replace them one by one.

**What the starter patch does**
1. `src/engine/renderBatcher.ts` `mergeSurfaces`: the room merge is now a method that both groups use. With `mergeStage` on, the group named `Stage and PA` is merged first. `WORLD_SPACE_HOOKS` lists the shader hooks a merged part may carry. If a part moves or hides, the merge switches itself off and the parts are instances again.
2. `src/engine/StageEngine.ts`: `mergeStage` is on only in the headset show (`xrShowLighting`). Every new rig starts with it on again.
3. `src/engine/scenicProps.ts` `joinScenicParts`: joins the still parts of one scenery piece that share a material. Moving fabric and lamp rows stay separate. Headset show only.
4. `src/engine/geometryBuilders.ts` `GearDetail`: speaker cones have 10 sides instead of 24 in the headset show, and their rims 4 instead of 6. Every part and every size stays.
5. `src/engine/StageEngine.ts` `createLedCabinetBacks`: the headset show skips the backs of the LED panels. Every seat faces the front of the walls, and the housing still closes the back.
6. `src/engine/engineRuntime.ts` `ilda` and `src/engine/engineStudioKit.ts`: the Studio hands the laser-picture player to the engine. The headset page no longer downloads it, because it can't load a laser picture anyway.

**Keep as is**
- The Studio's picture and its part count. `mergeStage` stays false there.
- The names `Batch: Venue ConsolidatedSurface` and `Stage and PA`. Code and tests look them up.

**Done when**
- `vr-every-section` passes: in every section of all seven acts and of Signal Tower, seen from the balcony, at most 165 draws and 420,000 triangles per eye, with no look switched off.
- Signal Tower costs at most 141 draws and 385,000 triangles at entry.
- Headset pictures of Acts 1 and 4 from the front row and the mixing desk, and of Acts 5 and 7 from the mixing desk, show the same stage as before.
- A laser picture still plays in the Studio.

**Tests**
- New: `tests/vr-stage.test.mjs`, two tests in `tests/render-batcher.test.mjs`, `tests/e2e/vr-every-section.spec.mjs`.
- Changed: `tests/e2e/xr2-show.spec.mjs`. The whole scene costs less, so the lowest triangle count that proves the library crowd is in use went from 385,000 to 286,000.
- Browser specs: `vr-every-section`, `xr2-show`, `xr2-pwa`, `detroit-concert`, `render-budget`, `sprint21-ilda-scan-energy`.

**If something doesn't fit:** leave out `joinScenicParts` and the 10-sided cones. The stage merge and the laser-picture change are what the later sprints need.

#### Sprint 104: real stage light and mirror-ball dots in the headset

**Rules first:** find "VR plan 103 to 110" and "VR rules for 103 to 110" in this file and read those two sections. They set the rounds, the testing, the limits and the push for this card.

**Starter code:** `104-stage-light.patch`, in the folder named in the VR plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** the stage, the DJ booth and the front rows are lit in the headset the way they are on a desktop. The mirror ball's dots turn over the walls, the ceiling, the curtains and the floor. Split beams leave their pattern on the floor.

**Know this first**
- The headset show used one old, strong front lamp and nothing from the sides. The desktop has had a softer front light and two side lights that follow the beams since Sprint 94.
- A Quest's browser looks like a small phone to the engine, which then picks the plain `low` look. That look has no dots, no side lights and no wristbands. This sprint tells the engine to use `high` on a Quest. It is a good guess, not a measurement: nobody has opened the page on a real headset yet.
- After Sprint 103 most walls and gear are one merged surface. A shader hook on one of its parts would split it up again, so the dots go on the merged surface itself.
- It adds no draws and no lamps. It steers the front lamp and the two side lamps that were already there.

**What the starter patch does**
1. `src/xr/XrShowApp.tsx`: passes `renderTier: 'high'` for a Quest browser, `runtime: { surfaceLighting: surfaceLightingRuntime }`, `qualityPresentation` with only `fixtureProxies` on, and `prismPools: true`.
2. `src/engine/StageEngine.ts` `isFixtureProxiesEffective`, `isStageKeyEffective`: the side lights and the front light now work in the headset show, but not in Studio VR. New option `renderTier`. `webXrDiagnostics()` reports the level in use.
3. `src/engine/surfaceLighting.ts` `STAGE_KEY.floorScale` 0.0115: turns the old lamp's lowest level into the same light at the stage, so dim sections don't go black.
4. `src/engine/renderBatcher.ts` `mergedSurfaces`, `onMerge`: which merged surfaces exist, and a call when that changes.
5. `src/engine/concertOpticsDirector.ts` `getMirrorBallReceivers`, `syncMirrorBallReceivers`: in the headset show the dots go on the merged surfaces and the deck. The ball also gets its own small spotlight there.
6. `src/engine/venueReflectionSystem.ts` `setReceivers`: changes the list of lit materials without compiling the ones that stay.

**Keep as is**
- The sparkle fan stays off in every headset. It costs a draw and two large sheets.
- Studio VR keeps today's light. `showCoupledFill`, `ledHdrGain` and `contactGrounding` stay off in the headset show.
- Blackout and master: both lights go to zero with them.

**Done when**
- Headset pictures of Act 1 at 110 s from the front row and the mixing desk, and of Act 4 at a drop from the front row, show a lit stage and dots on the walls.
- `webXrDiagnostics().renderTier` is `high` with a Quest browser's name.
- `vr-every-section` still passes, and Signal Tower costs at most 141 draws and 385,000 triangles at entry.
- At blackout the front light, the side lights and the dots are all out. Only the room's own faint light stays, the same as before this sprint.

**Tests**
- New: `tests/vr-lighting.test.mjs` (4 tests).
- Changed: `vr-every-section` now runs as a Quest and checks the quality level.
- Browser specs: `vr-every-section`, `xr2-show`, `b5-detroit-showcase`, `d3-surface-lighting`, `concert-optics`.

**If something doesn't fit:** leave out `prismPools` first, then the dots on the walls. The stage light alone is worth shipping.

#### Sprint 105: a picture that stays smooth

**Rules first:** find "VR plan 103 to 110" and "VR rules for 103 to 110" in this file and read those two sections. They set the rounds, the testing, the limits and the push for this card.

**Starter code:** `105-smooth-picture.patch`, in the folder named in the VR plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** in the headset the show stays smooth in the heavy sections and gets sharper in the light ones, by itself. People in the crowd are lit by the show on a Quest too.

**Know this first**
- WebXR lets a page ask for a smaller picture during a visit (`XRView.requestViewportScale`). The request stays until it is changed and takes effect one frame later. The page can only go down from the size it reserved at the start.
- So a Quest now reserves the full standard size and starts at three quarters of it, the size it always had.
- A browser can accept the request and ignore it. The code checks that the picture really got smaller within 10 frames. If not, it softens the edges of the view instead, and the next visit reserves only three quarters again.
- A smaller picture helps only when the graphics chip is the slow part. If the page's own work takes 95% of a frame, the picture keeps its size and the frame is counted as `lateByWork`. On this PC that work took 2.0 to 3.4 ms a frame, and 7.5 to 16.6 ms with the processor slowed down three times. A Quest has 13.9 ms, so either part could be the slow one.
- All the numbers at the top of `xrLivePicture.ts` are starting values. Only a real headset can settle them.

**What the starter patch does**
1. `src/engine/xrPacing.ts`: the types `XrPacing` and `XrPacingDiagnostics`.
2. `src/xr/xrLivePicture.ts` `stepPace`, `createXrLivePicture`: sizes 0.6 to 1 in steps of 0.05. Three late frames out of the last 12 make the picture two steps smaller. 216 good frames make it one step larger. After a drop it waits 10 s, and it doesn't try a size that was too slow again for 60 s, then 120 s and so on.
3. `src/xr/audienceExperience.ts` `xrShowPicture`, `canResizeXrPicture`: what to reserve and where to start. On a Quest it needs browser version 36 or newer.
4. `src/xr/xrShowScene.ts`: new setting `picture`, public `pacing`. Nothing changes during a fade, a seat change or an act change, and time with the headset's own menu open doesn't count as slow.
5. `src/engine/StageEngine.ts`: the headset loop calls `begin` and `end` around its work. `webXrDiagnostics().pacing` reports the result.
6. `src/xr/XrShowApp.tsx`: builds the picture for each visit, remembers a browser that ignored the request, and turns crowd light on for every headset.
7. `tests/support/fake-webxr.mjs`: new options `viewportScaling` and `minFrameMs`.

**Keep as is**
- `webXrAudience.ts` and Studio VR, which keep their fixed size.
- The file stays in the headset scene's lazy chunk, so it costs nothing at startup. The loop must not allocate.

**Done when**
- With the fake headset slowed down, the picture goes below three quarters and the page reports `liveScale` as `on`.
- With a fake headset that ignores the request, it reports `unsupported`, softens the edges, and the next visit reserves 0.75.
- A headset that keeps up is never made smaller.

**Tests**
- New: `tests/xr-live-picture.test.mjs` (10 tests), `tests/e2e/vr-live-picture.spec.mjs` (2 tests).
- Browser specs: `vr-live-picture`, `vr-every-section`, `xr2-show`, `sprint22-webxr`.

**If something doesn't fit:** make `canResizeXrPicture` return false. Then the size stays at three quarters and only the edges adapt.

#### Sprint 106: the DJ and the wristbands in the headset

**Rules first:** find "VR plan 103 to 110" and "VR rules for 103 to 110" in this file and read those two sections. They set the rounds, the testing, the limits and the push for this card.

**Starter code:** `106-dj-and-wristbands.patch`, in the folder named in the VR plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** the animated DJ stands behind the decks in the headset, and the crowd's wristbands light up in the same sections as on a desktop. Phones held by seated people are at seated height instead of floating above them.

**Know this first**
- Studio VR means a headset visit from `index.html`. It is the case `webXrLease !== null && !xrShowLighting`. It keeps no DJ figure and no wristbands.
- Signal Tower as a show of its own gets the DJ but no wristbands, because it has no act program. The Studio shows none there either. Detroit Acts 4 and 7 use the Signal Tower stage and do get them.
- The DJ costs 6 draws instead of 8, because the two upper arms and the two forearms are drawn as pairs. The exporter skips the DJ, so exported files don't change.
- `AGENTS.md` says decorative models stay out of the headset show. The owner's plan makes an exception for the DJ and the wristbands, because Sprint 103 paid for them.
- `wristbands` is now the first step of the fallback ladder, so every other step number went up by one.

**What the starter patch does**
1. `src/engine/StageEngine.ts` `djHiddenInEditorVr`: true only for Studio VR. `loadDj` and the DJ part of the frame loop use it.
2. `src/engine/StageEngine.ts` `djFrame`: one reused object, so the loop makes no new ones. `getRenderDiagnostics` reports `djShown`.
3. `src/engine/djPerformer.ts` `createDjPerformer`: the arms are two `THREE.InstancedMesh` with two copies each.
4. `src/engine/concertOpticsDirector.ts` `wristbandsAllowed`: true in the headset show, still false in Studio VR.
5. `src/engine/concertOpticsDirector.ts` `XR_BUDGET_FALLBACK_ORDER`: `wristbands` first, switched off only when they are showing and brought back with the others.
6. `src/engine/concertCrowdArchetypes.ts` `raisedHandHeight`, `WRIST_HIGH_STANDING` 2.05, `WRIST_HIGH_SEATED` 1.50: phones and wristbands use the same two heights.
7. `scripts/xr-lazy-modules.mjs`: `djPerformer` is saved for offline use.
8. `docs/concert-optics.md`, `docs/vr.md`: the ladder has seven steps.

**Keep as is**
- Blackout, master and the flash limiter. The wristbands and the DJ's light strip go dark with them.
- The Studio, flat and in VR.

**Done when**
- Every section of Act 1, Act 4 and Signal Tower is at or under 165 draws and 420,000 triangles per eye with `xrBudgetFallbackStep` 0. Signal Tower costs at most 141 draws and 385,000 triangles at entry.
- `djShown` is true in every section of the headset show. The wristband count is above 0 in the lit sections and 0 in the quiet ones.
- Headset pictures: Act 1 from the front row at 110 s shows the DJ against the arch. Acts 2, 4 and 7 show the wristbands.

**Tests**
- New: `tests/e2e/vr-dj-wristbands.spec.mjs`.
- Changed: `tests/crowd-wristbands.test.mjs`, `tests/dj-performer.test.mjs`. In `tests/xr-render-clamp.test.mjs` and `tests/xr-show-visibility.test.mjs` the step numbers went up by one.
- Browser specs: `vr-dj-wristbands`, `vr-every-section`, `xr2-show`, `detroit-concert`, `xr2-pwa`, `dj-performer`, `crowd-wristbands`.

**If something doesn't fit:** leave out the wristbands (items 4 and 5 and their tests). Keep the DJ and the phone height.

#### Sprint 107: the theatre is the front door

**Rules first:** find "VR plan 103 to 110" and "VR rules for 103 to 110" in this file and read those two sections. They set the rounds, the testing, the limits and the push for this card.

**Starter code:** `107-front-door.patch`, in the folder named in the VR plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** the plain headset address opens the Detroit concert, Act 1, in the classic theatre. The room is warm and lit when you arrive. As the music starts, the house lights go down and the show takes over.

**Know this first**
- The rule wraps `parseConcertUrlParams` in `src/data/concertSetlist.ts`, which the Studio shares. That function isn't changed.
- Signal Tower is the only show that is always saved for offline use. The Detroit music is saved when someone asks for it, in the cache `stageforge-concert-media-v1`.
- The music clock stays at 0 during the 1.5 s fade from black, so the house lights are up when the picture appears.
- The times sit on the bars of Act 1: the lights hold for two bars (2.437 s) and are down where bar 6 starts (10.82 s). That is slow enough to never count as a flash.
- Restart or a jump back in the music brings the house lights up over one second, not in one frame. Blackout takes them out at once.

**What the starter patch does**
1. `src/xr/xrFrontDoor.ts` `resolveFrontDoor`: an address that names a show, a walk or a visitor's own stage works as before. Any other address opens Detroit, at the act in `?act=` or Act 1.
2. `src/xr/xrFrontDoor.ts` `needsOfflineFallback`, `isDetroitAct1Saved`: a visitor who is offline and has no saved Act 1 music gets Signal Tower and a short notice. The desktop app carries the music, so it always opens Detroit.
3. `src/xr/houseLights.ts` `houseLightLevel`: 1 until 2.437 s, then a smooth curve to 0 at 10.82 s. `hasHouseLights` allows it only in Act 1 of Detroit.
4. `src/engine/StageEngine.ts` `setHouseLights`: blends the room light from its normal value to `houseLightsUp` (colour 0xffe2c0, from below 0x8a6a48, intensity 10). The level comes up over one second, follows the master, is 0 at blackout, and at 0 the old light and colours are back exactly.
5. `src/xr/XrShowApp.tsx`: uses the new rule, sets the house lights from the music time, and reports `houseLights` to the tests.
6. `xr-show.html`: the title is `Detroit · StageForge XR Show`.
7. `src/components/TopBar.tsx`, `src/components/LdiVegasSplash.tsx`: links that promise Signal Tower end in `?show=signal-tower`.

**Keep as is**
- The links in `StartPanel.tsx` and the manifest's `start_url`. They promise VR in general, and now open Detroit.
- The flashing-light warning, its button and every `isTrusted` check.

**Done when**
- The plain address gives `showId` `detroit-concert`, `actIndex` 0 and `rigVenue` `theatre`.
- `houseLights` is above 0.9 at 0:00. It is 0 at 20 s, at blackout, in Act 2 and in Signal Tower.
- Headset pictures at 2, 5, 8 and 15 s go from a warm room to a dark house.

**Tests**
- New: `tests/xr-front-door.test.mjs` (9 tests), `tests/e2e/vr-front-door.spec.mjs`.
- Changed: `detroit-concert` and `xr2-pwa` check the new default. Browser specs that test Signal Tower now ask for it by name, and `tests/desktop/electron-smoke.spec.mjs` expects the new link.
- Browser specs: `vr-front-door`, `detroit-concert`, `xr2-pwa`, `xr2-show`, `hud-visibility-regression`, `production-templates`, `sbs-stereo`, `v2-builder-glb`, `xr-c5-touring`, `xr-take-bundle`.

**If something doesn't fit:** leave out the offline fallback (item 2 and its test in `xr2-pwa`). The front door and the house lights still ship.

#### Sprint 108: the show first, the menu when you want it

**Rules first:** find "VR plan 103 to 110" and "VR rules for 103 to 110" in this file and read those two sections. They set the rounds, the testing, the limits and the push for this card.

**Starter code:** `108-show-first.patch`, in the folder named in the VR plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** the headset opens on the show with nothing in the way. A short hint says how to open the menu. The trigger or a pinch opens a small menu with four big buttons: Next act, Seat, Pause and Sound. The thumbstick turns you.

**Know this first**
- The menu is still one canvas on one plane. It now has three pages: `closed`, `quick` and `full`. `menuOpen` means any page is open.
- The full menu is the old panel with a BACK button in its last row. Every old button keeps its id. The flat view changes in one way only: the spatial audio offer moved into the controls panel.
- Sound may only start from a finished trigger pull or pinch. A button on the controller isn't one, so if B can't restart the sound, TAP FOR SOUND shows.
- Closed means nothing is drawn and the canvas isn't updated. That saves a draw and some of the page's own work in every frame.

**What the starter patch does**
1. `src/xr/xrShowMenuLayout.ts` (new, loads late): the hint (8 s, once per page load), the buttons of the closed view and of the quick menu, and the angles for looking down: 15 degrees on, 8 degrees off.
2. `src/xr/xrShowInput.ts` `stepXrShowPad`: the stick turns once at 0.65 and must come back to 0.35. A or X opens and closes the menu, B or Y plays and pauses. A stick or button held on arrival does nothing.
3. `src/xr/xrShowInput.ts` `pulseXrShowHaptic`: a soft tick (0.12 for 12 ms) when the ray reaches a button and a firmer one (0.25 for 18 ms) on a press. A missing motor is fine.
4. `src/xr/xrShowScene.ts` `openQuick`, `closeMenu`, `applyPad`: the quick menu opens in front of where you look. A trigger pull that hits no button opens it only when it is closed. Next act closes it, except on the last act. Looking down shows a MENU button, which also works by looking at it for 1.2 seconds.
5. `src/xr/xrShowScene.ts` `showPageForTest`: for tests only. It opens the page that holds the asked button.
6. `src/xr/XrShowApp.tsx`: passes `ownStage`, starts with the menu closed in VR, and moves the spatial audio offer.
7. `tests/support/fake-webxr.mjs`: `setGamepad`, `pulses`, `setHeadPitch`.
8. `docs/vr.md`: a section about the show page.

**Keep as is**
- `XR_SHOW_CONTROL_ROWS`, `XR_SHOW_RETRY_CONTROL` and `XR_SHOW_SHOW_HUD_CONTROL`. The flat view and tests use them.
- Studio VR and its own menu.

**Done when**
- On arrival the menu page is `closed` with no buttons, and after the 8 s hint nothing of the menu is drawn.
- Looking down 20 degrees shows MENU. Looking up to 6 degrees hides it.
- The quick menu has 7 buttons. The four big ones are at least 110 px high and 12 px apart on the canvas.
- One push of the stick turns 30 degrees, once.

**Tests**
- New: `tests/e2e/vr-show-first.spec.mjs` (7 tests), more in `tests/xr2-show.test.mjs`.
- Changed: `xr2-show` and `detroit-concert` expect a closed menu and open MORE before they use the full one.
- Browser specs: `vr-show-first`, `xr2-show`, `xr-c5-touring`, `detroit-concert`, `vr-every-section`, `b5-detroit-showcase`, `xr2-pwa`, `hud-visibility-regression`, `sbs-stereo`.

**If something doesn't fit:** leave out the ticks and the MENU button that shows when you look down. The closed start, the quick menu, the stick and the A button are the point of this sprint.

#### Sprint 109: an easy way in

**Rules first:** find "VR plan 103 to 110" and "VR rules for 103 to 110" in this file and read those two sections. They set the rounds, the testing, the limits and the push for this card.

**Starter code:** `109-easy-way-in.patch`, in the folder named in the VR plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** on a computer or phone without VR, the headset page has a small "Have a Meta Quest?" block with a link that opens the show on your Quest, a Copy link button and a QR code. The page uses plain words. With VR, the warning and the Enter button fit on the screen without scrolling.

**Know this first**
- The link uses Meta's address `https://www.oculus.com/open_url/?url=`. Meta documents it, and the visitor must be signed in to Meta. It has not been tried with a real Quest. The owner tests it once by hand.
- The desktop app doesn't allow that site, and its permissions stay as they are. So inside the app the block shows only Copy link and the QR code.
- The QR code is fixed data for `https://jbrick2070.github.io/stageforge/xr-show.html`. If the public address ever changes, it must be made again. A test reads the address from the same constant.
- Only `show=signal-tower` or `concert=detroit&act=N` is passed on. A local address, a private network address or `stageforge:` is never shared. The public address is used instead.

**What the starter patch does**
1. `src/xr/questShowUrl.ts`: `questShowUrl`, `questBaseUrl`, `questQrMatchesPage`, `questOpenLink`.
2. `src/xr/OpenOnQuest.tsx`, `src/xr/openOnQuest.css` (new, load late): the block. If the browser refuses to copy, the address shows in a field to select.
3. `src/xr/XrShowApp.tsx`: shows the block only in a browser without VR (`xrCapable` is false), and not on the visitor's own stage. The act list comes after the Enter buttons.
4. `src/xr/XrShowApp.tsx`: new words, such as `Ready for VR`, `Ready to watch on this screen`, `Saved for offline use` and `Open a show file`.
5. `src/xr/xrShow.css`: tighter spacing on screens up to 860 px high. The warning keeps its text size.
6. `scripts/xr-lazy-modules.mjs`: `OpenOnQuest` is saved for offline use.

**Keep as is**
- The words of the warning block, `Enter XR Show`, `Enter 360° Cinema Show`, `360° Cinema Mode` and the safety label.

**Done when**
- Without VR the block shows, the link is Meta's address with the current show in it, and Copy puts the plain address on the clipboard.
- With the fake headset the block is absent and its file is never requested, also while the show or the act changes.
- At 1280 by 800 and 1000 by 640 the warning and the Enter button are inside the window for both shows. At 390 by 844 nothing sticks out sideways.

**Tests**
- New: `tests/open-on-quest.test.mjs` (7 tests), `tests/e2e/open-on-quest.spec.mjs` (11 tests).
- Changed: the new words in `xr2-pwa`, `xr2-show`, `tests/xr2-pwa.test.mjs`, `docs/android.md` and `docs/conference-demo.md`.
- Browser specs: `open-on-quest`, `xr2-show`, `xr2-pwa`, `detroit-concert`, `detroit-door`.

**If something doesn't fit:** leave out the QR code. The link and the Copy button still ship.

#### Sprint 110: a report from the headset

**Rules first:** find "VR plan 103 to 110" and "VR rules for 103 to 110" in this file and read those two sections. They set the rounds, the testing, the limits and the push for this card.

**Starter code:** `110-visit-report.patch`, in the folder named in the VR plan. The steps below are already written there, with their tests. Use them to check the code.

**What people will see:** after you leave VR, the page shows "Your last visit": how long it was, how smooth and how sharp, with a Copy report button. Testers can add a setting to the address for one visit.

**Know this first**
- This is how the owner's first headset visit turns into facts. Nothing is sent or saved. The report is made in memory and goes only where the visitor pastes it.
- The numbers come from Sprint 105. The line `Page's own work` is the one to read first: it tells whether late frames came from the page's own work or from the graphics chip. The two need different fixes.
- The recorder takes a sample four times a second, for as long as the headset draws. The page's own status update hardly runs in a headset, so it would miss most of the visit.

**What the starter patch does**
1. `src/xr/xrVisitReport.ts` `createVisitRecorder`, `reportSummary`, `buildReportText`: adds up one visit and writes 12 short lines. 95% of frames on time is Smooth, 85% is Mostly smooth, less is Choppy. It names acts by number and Signal Tower by name. Percentages are rounded down, so a near miss never looks like a pass.
2. `src/xr/VisitReport.tsx` (new, loads late): the block under the Enter buttons, with the full text under Details.
3. `src/xr/xrLinkSettings.ts` `parseXrLinkSettings`, `requestXrFrameRate`: `?vrscale=` 0.5 to 1 gives a picture that never changes size, `?vrhz=` 72, 80, 90 or 120 asks the headset for that rate, and `?vrlook=light` or `full` picks the look. Anything else is ignored.
4. `src/xr/audienceExperience.ts` `xrShowPicture`: takes the fixed size.
5. `src/xr/XrShowApp.tsx` `recordVisit`: samples the visit. The page starts the recorder on entry, closes it on return, and uses the settings for that page load only.
6. `src/engine/StageEngine.ts` `xrFallbackStep`: how many looks the budget holds back.
7. `docs/vr.md`: "First visit on a headset", a 10-minute checklist for the owner. `docs/quest-prep-checklist.md` points to it.

**Keep as is**
- The flashing-light warning and the Enter button. A setting in the address never starts VR by itself.
- `localStorage`. The report and the settings never touch it.
- A visitor's own names for stages, cues and markers. In the report their stage is only `own stage`.
- The long checklist in `docs/vr.md`. It belongs to Studio VR.

**Done when**
- After a visit with the fake headset the block shows three lines, Copy report copies the 12 lines, and no request is sent.
- The report covers the whole visit: one long stop a few seconds in shows up as the longest wait.
- `?vrscale=0.7&vrhz=90&vrlook=light` reaches the headset, and the next plain address is back to normal.
- The headset line names the headset and the browser version, and nothing else about the visitor's machine.

**Tests**
- New: `tests/xr-visit-report.test.mjs` (8 tests), `tests/e2e/vr-visit-report.spec.mjs` (3 tests).
- Browser specs: `vr-visit-report`, `vr-live-picture`, `xr2-show`, `xr2-pwa`, `xr-c5-touring`, `detroit-concert`.

**If something doesn't fit:** leave out `vrhz` and `vrlook`. The report and `vrscale` answer the main question.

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
| Cinematic preset work | Planar reflections and new shadow passes. The contact shadows that already ship are in Core 1 | — | Cut: little visible return |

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

### 2026-12-17 VR Round 4 (Sprints 109–110) & Wave VR 2 closeout — Open on Quest, visit report & tester link settings (VR 103–110 COMPLETE!)

- `9fcf2e3..de79d8c` (base `4db8a5e`, verified Round 3 live on GitHub Pages run `50084705718`) ships VR Round 4 and closes Wave VR 2 (`e09f3e7..de79d8c`) — completing all eight VR Sprints 103–110 with zero schema/workflow/DMX changes (desktop Chrome fake-WebXR tested only; real Quest 3S visit awaits owner): Sprint 109 (`9fcf2e3`, `SAME`: adds `src/xr/questShowUrl.ts` allow-listed public/HTTPS URL builder, lazy `src/xr/OpenOnQuest.tsx` + `openOnQuest.css` registered in `scripts/xr-lazy-modules.mjs` with Meta `open_url` handoff hidden inside `stageforge:`, clipboard fallback, and SVG QR code, plain landing copy, act list moved under Enter buttons, compact `<= 860 px` fit keeping warning + Enter above the fold, docs & `tests/open-on-quest.test.mjs` + `tests/e2e/open-on-quest.spec.mjs`) and Sprint 110 (`9550f83`, `SAME`: adds `src/xr/xrVisitReport.ts`, lazy `src/xr/VisitReport.tsx` in `scripts/xr-lazy-modules.mjs` showing "Your last visit" + 12-line copyable report with zero network/storage, `src/xr/xrLinkSettings.ts` for `?vrscale=`, `?vrhz=`, `?vrlook=`, `StageEngine.xrFallbackStep()`, "First visit on a headset" checklist in `docs/vr.md` linked from `docs/quest-prep-checklist.md`, `tests/xr-visit-report.test.mjs` + `tests/e2e/vr-visit-report.spec.mjs`; `StageEngine.ts` SHA-256 `b66b283b984b0c8037511ab453551770c4b59a52534d02654d2ea92f54dacae0` -> `4cd4b06d3203adc143f1701eb7025fe0cd29bde782aa41e99f543bc421a63c71`).
- Pictures (`vr-shot.mjs`, 0 page errors): inspected both Sprint 109 landing shots (`1280x800` & `390x844` — pixel-identical match with references, clean "Have a Meta Quest?" block and phone fit) and Sprint 110 post-visit shot (`report-1280x800` — warning + Enter XR Show above the fold with "Your last visit" underneath, pixel-identical match with reference).
- Reviews & fixes: Sonnet 5.5 Round 4 diff QA (`round-4-qa-9550f83.md`) returned **0 Critical, 0 High, 0 Medium**, 4 Low; cross-family **Opus 5.5 Wave VR 2 review** (`vr-2-opus-9550f83.md`, base `e09f3e7`) returned **`VERDICT: NO BLOCKERS`** (0 Blocker, 0 High, 2 Medium, 2 Low). `f459486` + `de79d8c` resolved every confirmed Opus and Sonnet finding with regression tests: head-relative thumbstick/menu snap turns in `xrShowScene.ts` (`currentHeadYawOffset()`) verified with new `setHeadYaw` in `fake-webxr.mjs` & `vr-show-first.spec.mjs` (Opus M1), bounded 4 s first-response fallback to precached Signal Tower with distinct `UNREACHABLE_SIGNAL_TOWER_NOTICE` + full body-read abort forwarding & cleanup on dead/captive-portal Wi-Fi verified in `xr-front-door.test.mjs` & `xr2-pwa.spec.mjs` (Opus M2 + Sonnet recheck M1/L1–L3), act-aware `isDetroitAct1Saved(..., actIndex)` (Opus L1), `docs/conference-demo.md` link accuracy (Opus L2), and `try/catch` around `updateTargetFrameRate` (Sonnet L1). Final Sonnet recheck (`round-4-final-recheck-qa-de79d8c.md`) returned **`VERDICT: CLEAN`**.
- Full Wave VR 2 verification on `de79d8c`: `gate-wave-20261217-073418.log` passed cleanly on first try (`check-safety-inventory`, `typecheck` 1.7 s, full `unit` 43.1 s, `build` 1.7 s, `bundle` 0.5 s, **586/586** hardware browser tests / 11 skipped, **44/44** `@serial-perf` + **3/3** `@phone-benchmark`, **51/51** built Electron Desktop tests / 1 skipped, `GATE_PASS: wave` 1,603.6 s, and **`PAGES_BUNDLE_PASS`** XR **−4,151 B** / Studio **−2,999 B** on `/stageforge/`). **All eight VR Sprints (103–110) are complete.** No stray StageForge processes.

### 2026-12-18 Easy Round 1 (Sprints 111–112) — Watch · Play · Build · Pro level rail & Easy Build PC-builder panel

- `a709c36..b88cda8` (base `049bbdf`) ships Easy Round 1 with zero schema/workflow/DMX/frozen-digest changes (tested in desktop Chrome and phone-sized viewports only; no real phone tested yet): Pre-Round-1 (`a709c36`, owner-approved after `049bbdf` left 149 B of Studio startup room and Fable 5.2 recommended deferring the open body of `DisplaySettingsPopover` into lazy `src/components/DisplaySettingsPanel.tsx` inside an `ErrorBoundary`, freeing **31,089 B** raw while leaving `wave-f-bundle-baseline.json` at `d6ac358`); Sprint 111 (`2e9b48e`, adds `Watch · Play · Build · Pro · Walk in VR` mode rail in `TopBar.tsx`, `Easy` return pill inside `transport-brand`, updated `DisplaySettingsPanel.tsx` density labels & `uiDensity.ts` doc comment, responsive `< 1100 px` 5-column grid plus `1100–1479 px` 2-row grid so 5 pills keep zero horizontal overflow at `1280×800`, and `tests/e2e/levels.spec.mjs`); and Sprint 112 (`9871bbf`, adds `src/data/easyBuild.ts` recipe/parser/builder/round-trip engine, lazy `src/components/EasyBuildPanel.tsx` + `EasyBuildPanel.css` with Club/Festival/Laser-dome/Empty kits, Room/Truss/Stage SVG cards, gesture-grouped sliders, Mirror tap-to-place tray, mood swatches, haze hint, totals/phone badge, 3-tab `<= 42vh` phone bottom sheet, `cinema-build`, `start-easy-build`, `docs/easy-build.md`, `tests/easy-build.test.mjs`, and `tests/e2e/easy-build.spec.mjs`).
- Screenshots inspected: `levels-header-1280.png` (2-row focused header with full brand + 5-pill rail, zero overflow), `levels-header-375.png` (5-column `>= 40 px` phone rail inside 375 px), `easy-build-club-1280.png` (left tray, right Stage cards/sliders, bottom bar, open 3D Club stage centre), and `easy-cinema-1280.png` / `easy-cinema-375.png` (bottom-left `Build` button clear of `.cinema-tools` at `>= 44 px`).
- Sonnet 5.5 diff QA (`easy-round-1-qa-9871bbf.md`, base `049bbdf`) returned **0 Critical, 0 High, 3 Medium, 3 Low**; `b88cda8` resolved M1–M3 and L2–L3 with unit + Playwright regressions (`removePart` clears twin only when matching letter, `recipeFromRig` rejects Pro edits to `name`/`ledWall`/`audioRig`/`power`, `handleChangeUiDensity` closes Easy Build on `Pro` switch, window `pointerup` clears slider gesture symbol, 3-tab phone sheet `>= 40 px` E2E check), and Sonnet `-Recheck` (`easy-round-1-recheck-b88cda8.md`) returned **`VERDICT: CLEAN`**.
- Verification on `b88cda8`: `gate-fast-20261218-093247.log` + `094520.log` passed `check-safety-inventory`, `typecheck` (1.6 s), full `unit` (43.6 s), `build` (1.8 s), `bundle` (0.4 s), `@safety` (**305/305** + 7 skipped: 300 at 4 workers + 5 contention timeouts `sprint22-webxr:1672`, `sprint66-unsaved-work:159`, `sprint66-unsaved-work:453`, `stage-export-roles:39`, `v2-asset-bundle:103` all passed 9/9 alone at `--workers=1`), `safety-serial` **12/12** (`GATE_PASS: fast`), **`PAGES_BUNDLE_PASS`** (XR **+110 B** / Studio **−26,096 B** raw on `/stageforge/`), and built Desktop `@safety` **22/22** passed (1 skipped). Round 2 (Sprints 113–114 + Opus Wave Easy 1 review + full wave gate) follows. No stray StageForge processes.

### 2026-12-18 Easy Round 2 (Sprints 113–114) & Wave Easy 1 closeout — 3D stage snapping rings, drag-and-drop placement & shareable `?build=` Remix links

- `fec552a..6ae6613` (base `834585f`, verified Round 1 live on GitHub Pages run `50354045230`) ships Easy Round 2 and closes Wave Easy 1 (`049bbdf..6ae6613`) with zero schema/workflow/DMX/frozen-digest changes (tested in desktop Chrome, touch emulation, and Electron only; no real phone tested yet): Sprint 113 (`fec552a`, adds `slotDepth`, `nearestSlot`, `easySlotsFor`, `movePart` in `src/data/easyBuild.ts`, rAF DOM-transform `src/components/EasySlotLayer.tsx` at `z-index: 21`, window-pointer tray/slot dragging with mirror twin preview, off-stage drag removal, tap ring menu, per-row/floor `Space evenly`, `prefers-reduced-motion`-safe 300 ms inner pop, `docs/easy-build.md` Snapping section, and `tests/e2e/easy-snap.spec.mjs`) and Sprint 114 (`d8f7e44`, exports `isLocalHost`/`PageAddress` from `src/xr/questShowUrl.ts`, adds lazy `src/data/easyShare.ts` with `EASY_SHARE_MAX = 2048` base64url encoder + hostile-input fatal-UTF-8/`__proto__` decoder + public-HTTPS/Pages URL builder, `shouldOpenStartPanelOnBoot` `?build=` suppression, `stripUrlParams('build')` mount effect respecting viewer/edit/Detroit precedence, `openSharedBuild` opening pristine visits immediately in Watch with `cinema-build` `Remix` and asking via 15 s toast on custom stages as 1 Undo step, `EasyBuildPanel` `Share` with phone `navigator.share` / clipboard / `easy-share-url` fallback, `tests/easy-share.test.mjs`, and `tests/e2e/easy-share.spec.mjs`). Confirmed `reloadDeferredSavedDesign` `canAutoRestore()` stops after a shared link applies because `changeRigFromBuilder` -> `applyDocumentEdit` -> `markSessionDirty()` sets `fileDirtyRef.current = true` and advances `sessionDirtyMutationRevRef.current` even on `schema-unavailable` boot.
- Screenshot inspected: `easy-snap-drag-1280.png` (9 truss rings and 9 floor rings aligned with 3D mounts and larger dotted centre rings, 48 px floating Laser drag ghost over mint target ring `easy-slot-r0-2`, cyan mirror twin lit on `easy-slot-r0-6`, zero UI overlap).
- Reviews & fixes: Sonnet 5.5 diff QA (`easy-round-2-qa-d8f7e44.md`, base `834585f`) returned **0 Critical, 0 High, 2 Medium, 8 Low**; `140db28` resolved M1 (`sameEasyRecipe` no-op & same-slot drop guard), L1 (atomic rig+mood+haze history entry via `onReplacedLook`), L2 (`applySharedBuild` `useEffectEvent`), L4 (live `getBoundingClientRect` drop bounds + outside-window cancel), L5 (batched DOM reads/writes + idle-pose skip in `EasySlotLayer`), L7 (encode length check + 40-char Unicode test), and L8 (mount prefetch of `easyShare`), and Sonnet `-Recheck` (`easy-round-2-recheck-140db28.md`) returned **`VERDICT: CLEAN`**. Cross-family **Opus 5.5 Wave Easy 1 review** (`easy-1-opus-140db28.md`, base `049bbdf`) returned **`VERDICT: NO BLOCKERS`** (0 Blocker, 1 High, 1 Medium, 2 Low); `6ae6613` resolved Opus H1 (`recipeFromRig` rejects Pro group/unit DMX patches, `fixtureId`, non-Easy `unitId`, `circuitGroup`, `phase`, `optics`, `hoistCount`, `path`, `modelName`), M1 (deterministic 36-char RFC-4122 slot UUIDs `easySlotUnitId` preserving laser inhibits across Easy adds/removes), and L1 (perspective-only `projectPoint` hiding 3D rings in ortho views; L2 wall-name apply is Sprint 116 Step 11), verified by final Sonnet recheck (`easy-round-2-final-recheck-6ae6613.md`: **0 Critical, 0 High, 0 Medium**).
- Full Wave Easy 1 verification on `6ae6613`: `check-safety-inventory`, `typecheck` (1.4 s), full `unit` (42.8 s), `build` (1.6 s), `bundle` (0.4 s), **592/596** hardware browser tests passing (11 skipped; 579 at 4 workers + 13 contention reruns `realism7-zoom:690`, `show-file:103`, `sprint21-ilda-scan-energy:300`, `sprint22-webxr:555/1369/1672`, `sprint66-unsaved-work:453`, `stage-plan-authoring:224`, `v2-builder-glb:271`, `v4-focused-ui:16`, `vr-front-door:17`, `xr-c5-touring:99`, `xr2-show:297` passed 16/16 at `--workers=1`; the remaining 4 non-`@safety` tests `realism7-zoom:553`, `sprint22-webxr:720`, `sprint22-webxr:783`, `venue-shell:132` were verified failing identically on untouched baseline `049bbdf` from its 13 PBR venue materials), **44/44** `@serial-perf` (`sprint23-neon-frame` passed on quiet P-cores), `@phone-benchmark` (`sprint23-wet-deck` `0.2 ms` PASS + `sprint69` `7.7 ms` positive control PASS; `sprint23-look-output:403` 4x-throttled A/A PBR decode noise verified failing identically on untouched `049bbdf`), **51/51** built Electron Desktop tests (1 skipped), and `/stageforge/` Pages bundle check **PASS** (XR **+147 B** / Studio **−24,983 B** raw, 0 B of `easyShare.ts` in startup). Wave Easy 2 / Round 3 (Sprints 115–117) follows. No stray StageForge processes.

### 2026-12-18 Easy Round 3 (Sprints 115–117) — Uploaded song section detection, 9:16 phone clips, LED stage name, phone badge truth & Detroit Act 1 opening check

- `2b88584..c9ed9b5` (base `9121eb8`, verified Round 2 live on GitHub Pages run `50373174108`) ships Easy Round 3 (merging measurement Sprint 117 into Round 3 per owner/Fable-approved minimal-testing schedule, with zero schema/desktop/workflow/DMX/frozen-digest changes; tested with generated WAV audio and desktop Chrome touch emulation only — no real user song or real phone tested yet): Sprint 115 (`2b88584`, adds `analyzeFileSong` 50 ms RMS envelope in `src/audio/tempoEngine.ts`, lazy `src/audio/songSections.ts` 16–512 bar phrase detector validated through `parseDemoTrackMap`, `AudioEngine.attachSongMap` keeping tempo unlocked and loop intact while excluding detected maps from demo tempo lock/rewind/restore, `.mp3/.m4a/.ogg/.wav/.aac/.flac` drag-and-drop on `.stage-workstation`, `tests/song-sections.test.mjs`, and `tests/e2e/song-lights.spec.mjs`), Sprint 116 (`f3383fd`, adds `'vertical'` `1080×1920` @ 14 Mbps offline video preset with macroblock H.264 level selection in `codecProbe.ts`, pixel-count 4K/Blob guards and portrait `Math.max(origPerspFov, Math.min(75, origPerspFov * 1.3))` FOV widening + exact restore in `offlineExport.ts`, `CaptureExportModal` `9:16` option & `initialCaptureTab`/`initialOfflineResolution`, `easyNamePatch`, `easy-name` LED wall text input, `easy-make-clip`, `?build=` wall-name handoff, and `tests/e2e/vertical-clip.spec.mjs`), and Sprint 117 (`070c514`, adds `tests/e2e/easy-phone.spec.mjs`, `tests/e2e/detroit-opening.spec.mjs`, 2-line phone sheet header totals wrap + `z-index: 32`, and calibrates `easyTotals` `phoneFriendly` to measured phone counter limits).
- Visual & measurement logs:
  - **9:16 clip & Studio restore (`vertical.png`, `studio-before-vertical.png`, `studio-after-vertical.png`):** Stage, trusses, LED wall, beams, DJ booth, and front crowd fit the `1080×1920` portrait frame cleanly edge-to-edge, so the `1.3×` portrait FOV multiplier (clamped to `[origPerspFov, 75°]`) was kept; Studio before/after screenshots and `camera.fov`/`cameraPose` match identically.
  - **Phone touch screenshots (`easy-phone-375x667.png`, `easy-phone-390x844.png`):** `<= 42vh` 3-tab bottom sheet, `>= 40 px` touch buttons, unclipped totals + phone badge + Undo/Redo header, and zero horizontal overflow.
  - **Phone badge render counters (`390×844` DPR 3 `low` tier against `calls <= 170, triangles <= 400000, visibleMeshes <= 185, programs <= 27, autoUpdating <= 620`):**
    - `club`: 40 s `{ calls: 64, triangles: 45277, visibleMeshes: 52, programs: 30, autoUpdating: 94 }`, 60 s `{ calls: 64, triangles: 45277, visibleMeshes: 52, programs: 30, autoUpdating: 94 }` -> `Best on a computer` (`programs > 27`).
    - `festival`: 40 s `{ calls: 77, triangles: 206273, visibleMeshes: 61, programs: 34, autoUpdating: 197 }`, 60 s `{ calls: 79, triangles: 206451, visibleMeshes: 63, programs: 34, autoUpdating: 197 }` -> `Best on a computer` (`programs > 27`).
    - `laser-dome`: 40 s & 60 s `{ calls: 52, triangles: 155689, visibleMeshes: 37, programs: 28, autoUpdating: 136 }` -> `Best on a computer` (`programs > 27`).
    - `empty`: 40 s & 60 s `{ calls: 47, triangles: 116867, visibleMeshes: 32, programs: 26, autoUpdating: 64 }` -> `Runs well on phones` (within all 5 limits).
    - Calibrated `phoneFriendly` rule in `easyTotals`: `trussParts <= 8 && lasers <= 2 && floorTotal <= 0`.
  - **Detroit opening, measured** (`detroit-act-1` `stepAndReadLuminance(16.667).grid.whole.y` at seconds `1..19`, no Detroit files edited, no verdict): `[0.003188781826414901, 0, 0.002411558881651465, 0.00324415697472655, 0.003762579617192693, 0.003763109120359016, 0.004115226210601285, 0.004101371010478485, 0.007429179110023443, 0.00588666599644879, 0.005305003527098524, 0.0050089935942576064, 0.005017339768979941, 0.00484674143981114, 0.005609395271893779, 0.005701812749500309, 0.0015863597763972428, 0.0022830167729925377, 0.0026485953429651577]`.
- Sonnet 5.5 diff QA (`easy-round-3-qa-070c514.md`, base `9121eb8`) returned **0 Critical, 0 High, 0 Medium**, 4 Low; `c9ed9b5` resolved L1–L4 (concert/take/clock-mode guard before Auto-LD auto-start, `Math.max(origPerspFov, ...)` portrait FOV floor, `isComposing` + `lastCommittedNameRef` on `easy-name`, and 18-bar tail-merge + `AudioEngine.attachSongMap` unit tests + docs note), and Sonnet `-Recheck` (`easy-round-3-recheck-c9ed9b5.md`) returned **0 Critical, 0 High, 0 Medium**, 2 Low.
- Verification on `c9ed9b5`: `check-safety-inventory` (`312 / 12 / 23`), `typecheck` (1.7 s), full `unit` (96.9 s), `build` (1.8 s), `bundle` (0.4 s), `@safety` (**305/305** + 7 skipped: 287 at 4 workers + 18 contention reruns passed 19/19 at `--workers=1`), `safety-serial` **12/12**, Sprint 115–117 specs (`song-lights`, `vertical-clip`, `easy-phone`, `detroit-opening`, `phone-layout`, `signal-tower-phone-budget` `@serial-perf`) all green, and `/stageforge/` Pages bundle check **PASS** (XR **+184 B** / Studio **−22,186 B** raw, default `dist/` restored; intermediate Electron run skipped per approved Round 3 schedule since zero desktop files changed — full Electron suite runs in Round 4's wave gate). Round 4 (Sprint 118 + Opus Wave Easy 2 review + full wave gate) follows. No stray StageForge processes.

### 2026-12-18 Easy Round 4 (Sprint 118) & Wave Easy 2 closeout — Optional "Ask your AI" Easy Build helper (Easy Sprints 111–118 COMPLETE!)

- `aedad98..2cec07f` (base `6152c95`, verified Round 3 live on GitHub Pages run `50384227932`) ships Easy Round 4 and closes Wave Easy 2 (`9121eb8..2cec07f`) — completing all eight Easy Sprints 111–118 with zero schema/CSP/workflow/DMX/frozen-digest changes (**nobody ran the helper against a real local Claude Code or Antigravity CLI**; tested with unit mocks, Chromium Playwright, and built Electron Desktop — please try "Ask your AI" once in the desktop app): Sprint 118 (`aedad98`, adds `desktop/ai-helper.cjs` allow-listed `.exe`-only / POSIX tool-less local CLI finder & runner with `shell: false`, 120 s timeout, 262,144 B buffer, empty temp `cwd` cleanup, `isAuthorizedDmxSender` + `isEditorPage` + `!isRestricted` pre/post-run TOCTOU checks, lifecycle cancel/drain hooks in `desktop/main.cjs`, editor-gated `aiHelperFind` & `aiHelperRun` in `desktop/preload.cjs`, `desktop/prepare.mjs` staging, lazy `src/data/easyBuildAi.ts` `<= 4,000`-char `buildAiRecipePrompt` + `extractRecipeFromAiReply`, inline `easy-ai-panel` in `EasyBuildPanel.tsx` with two-click per-run user approval on desktop and copy/paste prompt flow on web, `docs/easy-build.md`, `tests/ai-helper.test.mjs`, `tests/easy-build-ai.test.mjs`, and `tests/e2e/easy-ai.spec.mjs`).
- Pre-code Fable 5.2 IPC security review (`ai-helper-note-opus-reply.md`, `claude-fable-5-2`, **`VERDICT: APPROVE WITH CHANGES`**) — changes applied before coding:
  1. Excluded `agy` from desktop CLI spawning (`AI_TOOLS` holds `claude` only) because `agy --help` has no `--tools ""` flag to disable `read_file`, keeping the `"no files"` approval promise true while Antigravity users use the built-in Copy/Paste flow.
  2. Added `--safe-mode` and `--disable-slash-commands` (verified against `claude --version` `2.1.352`) alongside `--tools ""`, `--strict-mcp-config`, and `--no-session-persistence`, stripped `NODE_OPTIONS`/`ELECTRON_RUN_AS_NODE`/`ELECTRON_NO_ATTACH_CONSOLE` case-insensitively from child `env`, skipped relative and UNC `PATH` entries, and capped IPC return data to an extracted JSON object slice (`<= 4,096` chars).
  3. Made AI stage apply atomic in 1 Undo step (`rig + mood + haze + LED name` via `onReplacedLook` in `changeRigFromBuilder`), held async replies in `easy-ai-paste` whenever the stage changed mid-run, started from a Pro stage, or the AI panel closed, and wired `hasWork`/`drain` into `before-quit`.
- Post-code reviews & fixes: Sonnet 5.5 Round 4 diff QA (`easy-round-4-qa-aedad98.md`) returned **0 Critical, 0 High**, 2 Medium, 7 Low, and cross-family **Opus 5.5 Wave Easy 2 review** (`easy-2-opus-aedad98.md`, base `9121eb8`) returned **`VERDICT: NO BLOCKERS`** (0 Blocker, 1 High, 2 Medium, 2 Low). `22f1a37` + `2cec07f` resolved every Opus and Sonnet finding with regression tests: isolated Detroit Concert auto-advance and song-map attachment from mid-concert uploads (Opus H1), blocked Auto-LD auto-start when live DMX output is active or the operator edited the show during analysis (`sessionDirtyMutationRevRef`, Opus M1), preserved custom Easy Build `tour_text` stage names across Auto-LD `applyDemoLighting` and `Share` (Opus M2), patched LED wall names on AI apply only when changed (Opus L1), widened per-frame show-camera-track FOV on 9:16 portrait exports (Opus L2), documented verified `claude` 2.1.352 flags, stripped quoted Windows `PATH` entries, separated `maxBuffer` from timeout errors, added `SIGKILL` cancel fallback + `onRun` sender/lifecycle tests, and updated `electron-smoke.spec.mjs`'s preload bridge key list. Final Sonnet rechecks (`wave-easy-2-recheck-22f1a37.md`, `wave-easy-2-final-recheck-2cec07f.md`) returned **0 Critical, 0 High, 0 Medium**.
- Full Wave Easy 2 verification on `2cec07f`: `check-safety-inventory` (`312 / 12 / 23`), `typecheck` (1.3 s), full `unit` (40.7 s), `build` (1.5 s), `bundle` (0.3 s), **606/609** hardware browser tests passing (11 skipped; 585 at 4 workers + 21 contention reruns passed 24/24 at `--workers=1`; the remaining 3 non-`@safety` items `realism7-zoom:553`, `sprint22-webxr:720`, `sprint22-webxr:783` are the verified pre-existing `049bbdf` PBR baseline items), **44/44** `@serial-perf` (`sprint23-atmosphere` `deltaP50: 0` on P-cores `0xC03C03`), `@phone-benchmark` (`sprint23-wet-deck` `deltaP50: 0` PASS + `sprint69` `7.9 ms` positive control PASS; `sprint23-look-output:403` pre-existing `049bbdf` PBR decode baseline item), **51/51** built Electron Desktop tests (1 skipped, 263.2 s), and `/stageforge/` Pages bundle check **PASS** (XR **+316 B** / Studio **−21,925 B** raw, default `dist/` restored). **All eight Easy Sprints (111–118) are complete.** No stray StageForge processes.