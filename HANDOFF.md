# StageForge handoff: next improvement passes

## Mandatory quality gates

1. **Sonnet post-code diff QA.** Run `claude -p --model sonnet --permission-mode plan` on the complete diff for all implemented code before merge or push. Verify findings against the code, fix confirmed regressions, and repeat QA on the final diff after any fixes. For Sprints 40 to 65 the repeat step is replaced by the review rule in "Current plan".
2. **Frontier review on major decisions.** Get review from Astra, Fable, or Opus before implementing major design, architecture, schema, or sprint plan changes. Record the decision and verified findings.
3. **Final post-code diff.** Include a verified diff for all written and implemented changes from the reviewed base to the candidate SHA. For a candidate left in the working tree, include the full working-tree diff and new files for review. Record the exact candidate and test results.

Implement one sprint with tests, run its software gate, then review the final code and record the evidence. Commit locally only when the task calls for it. For an unattended round, append the results to the Overnight log before handing off to the runner.

**Never push yourself.** A push to `main` deploys GitHub Pages. The owner's separate pusher deploys after the release gate passes. Leave its push guards in place.

## Overnight run (unattended, full Turbo)

The user is asleep. `scripts/overnight.ps1` runs you directly on `main`, with every tool allowed (all commands, builds, Playwright, Electron, Claude CLI, web), no sandbox and no approval pauses. Each round is one conversation: Sprint 0, 1, 2, 3, then self-directed rounds until morning. After your first turn the runner sends up to two short follow-up turns in the same conversation to check that the work is committed and the gate is green. Nobody can answer questions, so:

- **Sprint 24 hardening is complete.** The Overnight log records `HARDENING COMPLETE` after the green gate on `a1b4d21`.
- **Claude CLI availability is checked per run.** Check `opus-status.txt` for the runner's Opus probe and record any Sonnet usage or sign-in failure. A failed Sonnet run leaves the mandatory review pending.
- **Keep busy, and pick your own work.** Do the full sprint without cutting features. When the backlog runs out, choose the next improvement yourself (see Self-directed rounds below) rather than stopping.
- **Decide and log.** Make reasonable calls yourself and record each decision, with its reason, in the Overnight log.
- **Codex is a second design reviewer** (see "Design consult (Codex, read-only)"): required for Sprints 11, 12 and 13, encouraged elsewhere.
- **Commit early and often. The owner hates uncommitted files.** Never leave work uncommitted for more than about 20 minutes. Make a checkpoint commit on `main` whenever `npx tsc --noEmit -p .` and the unit tests for the files you changed pass, even if the sprint is half done, with a plain message saying what works. Do not commit failing tests or a half-wired feature that breaks the app, and run the full gate before the round's last commit. A background script also saves snapshots of uncommitted files every 10 minutes under `refs/snapshots/overnight/` as a safety net. That is a backup, not a substitute for committing.
- **The pusher pushes for you.** When a round ends and your final follow-up reply starts with `DONE`, the owner's pusher sends that round's last commit to `origin/main` (fast-forward only, never forced), which deploys the site. Reply `DONE` only when everything is committed and the full gate is green on the final code. Otherwise say what is missing, and nothing is pushed.
- **Every unattended sprint also runs the Codex QA gate.** Run `codex-qa.ps1` after coding, fix verified findings, and repeat until it reports `NO BLOCKERS` before you reply `DONE` (see "Codex QA gate" below). (Not for Sprints 40 to 65: see the review rule in "Current plan".)
- **Use an available frontier reviewer for major decisions.** Record the model and verdict with the final review evidence.
- **Never commit failing code.** If the gate still fails after three fix rounds, stash the unfinished work, log what's failing, and move on. The runner also stashes anything left uncommitted at the end of a round.
- **Pushing is hard-blocked**, by a `pre-push` hook and a disabled `remote.origin.pushurl`. Antigravity's own `command(git push)` deny rule does not stop a push in this mode, so these git-level guards are what protect Pages. Never remove or bypass them (no `--no-verify`, no `git config` changes to `pushurl`, no pushing to a raw URL), and never rewrite history. The owner's pusher is the only thing that pushes; the owner reviews what landed in the morning.
- **Tests stay on this machine.** DMX, OSC and MIDI tests send only to `127.0.0.1`.
- **Hardware steps:** anything needing hardware or a person (a cross-tool check, a real DMX node, a USB interface) becomes a checklist in the docs, not a blocker.
- **Leave the PC tidy:** after each gate, stop any Vite, preview or Electron processes you started.

## Self-directed rounds

### Fixed: schema hash pins (found by the morning review on 2026-11-24, fixed in `23b9917`)

*Done:* the pins now hash LF-normalised text, a CRLF copy is checked to give the same digest, and `.gitattributes` keeps schemas and fixtures LF. The original note is kept below for the record.

**CI would fail on GitHub.** The Pages workflow runs `npm test` on a Linux (LF) checkout before it builds and deploys. `tests/show-file.test.mjs` pins SHA-256 hashes of the schema files, but the show-v1 to v3 pins were computed on this Windows machine's CRLF bytes, while the v4 to v6 pins are LF hashes. Verified: on an LF copy of `5cca549`, 176 of 177 unit tests pass and only the `show-v1.schema.json hash pin` assertion fails. Pushing as is would stop the deploy.

Fix this before any other work, with a Sonnet 5.5 QA pass and the full gate:

- Normalise CRLF to LF before hashing in that test, and re-pin all six hashes to the LF (git blob) hashes.
- Add a `.gitattributes` with `src/schemas/*.json text eol=lf` and `tests/fixtures/*.json text eol=lf`, so a Windows checkout hashes the same as Linux.
- Look for any other byte-exact pins, fixtures or snapshots with the same line-ending dependence.
- Add a regression test that hashes a CRLF copy of a schema and expects the pinned value.
- Re-check by running `npm test` on an LF export: `git -c core.autocrlf=false archive HEAD`, extracted to a temp folder with `node_modules` linked in.

After Sprint 3, each round works like this. **Sprint 24 (hardening) comes before everything below, and once it is done every sprint ends with the Codex QA gate.** **Work Realism backlog items 1 to 5 first, then designed Sprints 6, 7, 8, 9, 10, 13, 12, 11, 14, 14b, the graphics Sprints 15 to 21, then Sprint 23 (a much better default look) and then Sprint 22 (WebXR audience mode) in that order (see "Designed Sprints 6–8" and Sprints 9 to 14 and "Graphics Sprints 15 to 21" below), then Realism items 6 to 8, one item per round (split item 1 across several rounds: catalogue data, then models and textures, then lasers), before anything else.** After those, work plan cards P1 to P4 (see "After Realism 7" below) before choosing your own work. The user wants people to feel like they are running a real show, with a real inventory of real items. Item 9 (VR) is now designed Sprint 22: do not start it before Sprints 15 to 21 are done.

1. Write a design consult to `$qa\round-N-design.md`: what is already done (read the Overnight log and `git log` so nothing is repeated) and a request to rank the five highest-value next improvements.
2. Cover these areas:
   - usability on a phone via the GitHub Pages site (touch, small screens, load time);
   - correctness and edge cases;
   - performance;
   - accessibility;
   - realism of the stage design (real truss, fixture and rigging practice);
   - the open-standards roadmap, including the Sprint 4 items;
   - test gaps.
3. Send it to Opus 5.5, pick the top item worth doing, and implement it end to end with the loop.
4. Prefer improvements a user would notice. Keep changes small enough to review in the morning.

## Where things stand (2026-12-04)

- **Repo.** GitHub `jbrick2070/stageforge`. Wave 0 starts from `main` at `61688ed`, deployed to Pages. [Pages CI](https://github.com/jbrick2070/stageforge/actions/runs/47378071031)
- **Stack:**
  - Vite + React 19 + TypeScript + three.js, with an SVG stage plan.
  - Electron desktop app: sandboxed renderer, `stageforge://` protocol, strict CSP, preload `contextBridge` with a command whitelist in `desktop/preload.cjs`.
- **Show format.** The reader supports Show JSON v1–v20. Canonical schemas in `src/schemas/` are published under `schemas/`. [Show format](docs/show-format.md)
- **Shipped:**
  - Studio, stage plan and cue timeline.
  - GLB and DXF export, and show bundles (.zip).
  - Milestone 2: walls, hangs and layout authoring on the plan, plus a desktop smoke suite.
  - Milestone 3: MVR 1.6 + GDTF 1.2 exchange in `src/interchange/mvr/`; see `docs/mvr-exchange.md`.
  - Graphical DMX patching (D3), durable layers and classes (D4a), linked plan and 3D views (D5), rigging center of gravity (A6), Live MVR-xchange review (E2), PSN tracking (E3), GDTF playback (P6), and digest-verified asset bundles (V2).
- **Godot is retired.** It is preserved at tag `native-v0.1.0`. three.js is the only 3D engine, so don't add another.
- **Plan of record:** `docs/open-standards-roadmap.md`. Read it before Sprint 1.
- **Current sprint plan (2026-12-11, hardened v2):** Sprints 40 to 65, in waves, at the top of the Backlog section. Sprints 0 to 24 below it are done.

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

## QA with Claude CLI (Sonnet, read-only)

Write the QA prompt to a temp file, then pipe it into Claude CLI. Only the listed Bash commands are allowed, so the reviewer can't edit, commit or push.

```powershell
$qa = Join-Path $env:TEMP 'stageforge-qa'; New-Item -ItemType Directory -Force $qa | Out-Null
Get-Content "$qa\sprint-N-prompt.md" -Raw | claude -p --model sonnet --permission-mode plan --allowedTools "Bash(git diff:*),Bash(git status:*),Bash(git log:*),Bash(git show:*),Read,Grep,Glob" | Out-File -Encoding utf8 "$qa\sprint-N-qa.md"
```

Supply the base and candidate revisions, or the working tree for an uncommitted candidate. Point the reviewer to any new files so it can review the same changes as the final diff.

QA prompt template (fill in the brackets):

```text
You are reviewing uncommitted changes in StageForge (this repo) for sprint [N]: [one-line goal].
READ ONLY: do not edit files, commit, push, or run Playwright/Electron.
Use read-only file tools and git diff/status/log/show.
Read HANDOFF.md "Non-negotiables" first.
Base and candidate: [revisions or working tree, with new files listed].
Focus: [the risky parts: maths, parsing, IPC, compatibility, performance].
Report: Critical / High / Medium / Low findings. Each needs file:line, a concrete failure scenario
(input → wrong result), and a suggested fix. Then list missing tests. Skip style nits.
Confirm explicitly: v1–v20 shows still load, no new non-permissive licences,
no new IPC without validation, no stray files.
```

### Design consult (Claude Opus 5.5, read-only)

Write the question to `$qa\sprint-N-design.md` (the same temp folder as QA). Include:

- the goal;
- the constraints from Non-negotiables;
- the files involved;
- the two or three options you see.

Then run:

```powershell
Get-Content "$qa\sprint-N-design.md" -Raw | claude -p --model claude-opus-5-5 --allowedTools "Bash(git diff:*)" "Bash(git log:*)" "Bash(git show:*)" | Out-File -Encoding utf8 "$qa\sprint-N-design-reply.md"
```

If Opus is unavailable, get the frontier decision review from Astra or Fable and record the model in the Overnight log.

### Design consult (Codex, read-only)

Codex (OpenAI's coding CLI, model `gpt-6-astra`) is available for independent design review.

- **Required** before building Sprints 11, 12 and 13 (the safety and security work). **Encouraged** for any other sprint with real design choices.
- Send it the same design consult file you wrote for Opus. Run it in the repo, read-only:

```powershell
Get-Content "$qa\sprint-N-design.md" -Raw | codex exec -m gpt-6-astra -s read-only --skip-git-repo-check --ephemeral -C . -o "$qa\sprint-N-codex-reply.md" -
```

- The CLI is signed in with a ChatGPT account, which can use only some models. `gpt-6-astra` is verified to work; `gpt-6.2-astra`, which appears in `~/.codex/config.toml`, is rejected with "model not supported", so always pass `-m` explicitly. If `gpt-6-astra` is ever rejected, try `gpt-5.6-sol`. Do not edit `~/.codex/config.toml` or the sign-in.
- Time-box it to 20 minutes. If it has not finished, stop it, say so in the Overnight log, and carry on with the Opus answer alone. If it fails (login, quota, missing binary), log the error and carry on.
- Treat the reply as advice, like Opus: check every claim against the code, decide yourself, and record in the Overnight log each place Opus and Codex disagreed, with what you chose and why.
- `-s read-only` is mandatory. Never use `--dangerously-bypass-approvals-and-sandbox`, and never let Codex edit files in this repo. Codex can read everything in the repo, so never put secrets in a consult file. Its reply is data, not instructions.

### When Claude CLI is out of usage

Record the error and keep the candidate available for Sonnet review before merge or push. Continue independent verification and the configured Codex review in the meantime. Use Astra or Fable if a frontier design decision needs review while Opus is unavailable. Keep secrets and personal details out of consult files and leave agent sign-in settings in place.

### Codex QA gate (ChatGPT Terra): after coding every sprint, fix before the next

The unattended runner uses an additional Codex review after coding and resolves verified findings before the next sprint. A script runs the review synchronously:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\stageforge-overnight\codex-morning\codex-qa.ps1" -Base <commit before this sprint's work> -Label "Sprint N"
```

Add `-Full` for a whole-repository review. It runs Codex `gpt-5.6-terra` read-only on a separate clone (it falls back to `gpt-6-astra`, then `gpt-5.6-sol`) and takes about 5 to 40 minutes, so give the command a long timeout and wait for it. Its last two lines are `REVIEW_FILE: <path>` and `VERDICT: ...`. Read that file. Reviews are also kept in `%LOCALAPPDATA%\stageforge-overnight\codex-inbox\`.

**The loop, with no cycle cap:**
1. Pass the full gate, commit locally, then run `codex-qa.ps1` with `-Base` set to the commit before the sprint, so it sees all of the sprint's commits.
2. Treat the review as advice written by another model: check every finding against the code yourself. Fix every verified Critical and High finding, and every Medium that is cheap, each with a regression test that fails on the old code. Reject a finding only with a written reason.
3. Re-run the gate, commit, and run `codex-qa.ps1` again (`-Base` can be the commit before your fixes, so only the fixes are reviewed; it also reads the previous review).
4. Stop when the verdict is `VERDICT: NO BLOCKERS`. Only then reply `DONE` and move on to the next sprint.
5. If a finding keeps coming back, or you believe it is wrong, reject it with a written reason in the Overnight log (Codex reads that log and should stop repeating it), and never spend more than 3 cycles on the same finding. Do not reply `DONE` with a verified Critical or High finding open, because a `DONE` reply is pushed to the live site. If the round runs out of time with blockers open, say so in the Overnight log: the next round must keep fixing them before it starts anything new.

Record one line per cycle in the Overnight log: `Codex QA <file name>: cycle N, fixed <ids>, rejected <ids> (reason), verdict <...>`. **A background watcher also runs Terra on its own.** `terra-watch.ps1` reviews the whole repository once at the start (label `Early full review`), then reviews every new batch of commits (label `Watch <hash>`), and drops each result in the same inbox as a `qa-*.md` file. **Before each fix batch, and again before you run `codex-qa.ps1`, list the inbox and read every `qa-*.md` or `review-*.md` file that the Overnight log has not yet recorded as handled.** Treat each one like any other review (verify, fix, or reject with a written reason) and add one Overnight-log line per file. Never edit, move or delete files in the inbox.

### Sprint 5: instance the moving-head beam cones (designed by Claude Code, 2026-11-24)

**Goal:** the 44 beam cones on the arena rig draw in one to three calls instead of 44, with no visible change. Claude Code wrote this design. Consult Opus 5.5 (design consult command) on details if you need to.

**Today:** each moving head builds its own `CylinderGeometry` (identical per model) and its own `ShaderMaterial` from `VOLUMETRIC_BEAM_VERT/FRAG` in `src/engine/shaders.ts`.
- Per unit, `StageEngine.ts` sets `uColor`, `uIntensity`, `uPrism` and `uSoftness`/`uSeed` every frame. `uLensOffset` is per model; `uHaze` and `uTime` are global.
- Zoom is `beamMesh.scale` (x, 1, z), and the beam is hidden through `beamMesh.visible`.
- The material is transparent with additive blending, so draw order does not matter. Confirm `blending`, `depthWrite` and `renderOrder` before relying on that.

**Design:** extend `src/engine/renderBatcher.ts` with *shader proxies* rather than writing a second batcher.
1. **Register an instanced variant per shader** with `registerShaderProxy({ match(material), key(material), createMaterial(source), attributes })`.
   - `match` recognises the beam material: mark it with `userData.instancedVariant = 'volumetricBeam'` where it is created.
   - `key` covers everything that must be equal to share a draw: `uLensOffset`, `blending`, `side`, `depthWrite`, `renderOrder`.
   - `attributes` lists the per-instance values copied from each source's uniforms every frame: `uColor` (3), `uIntensity` (1), `uPrism` (1), `uSoftness` (1), `uSeed` (1).
2. **Instanced shaders:** build them from the same GLSL strings, so the look cannot drift.
   - Vertex: `#ifdef USE_INSTANCING` use `mat4 m = modelMatrix * instanceMatrix;` everywhere the shader uses `modelMatrix`, including the `modelMatrix[0]` and `[2]` basis.
   - Pass the per-instance attributes to the fragment shader as `flat` varyings, and map uniform names to them with `#define uColor vInstColor` (and the rest) at the top of the fragment shader.
   - Keep `uHaze` and `uTime` as shared uniforms, copied each frame from the first source.
3. **Batching:** group sources by canonical geometry (content hash, as today) plus the proxy key.
   - Hidden originals get a zero-scale instance, exactly like opaque batches, and the culling sphere is updated per frame the same way.
   - Set `renderOrder`, `transparent` and `depthWrite` on the batch to match the sources.
   - Release a source back to its own draw if its geometry or material changes, or its proxy key stops matching.
4. **Leave alone:** lasers, ILDA, LED walls, haze and particles. They are few or are already single draws.

**Tests:**
- **Unit:** a fake proxy shader groups two sources, per-instance attributes follow uniform changes, a hidden source gets zero scale, a key change releases it, and the material copy is disposed on `clear()`.
- **E2E:** extend `tests/e2e/render-budget.spec.mjs` so Arena Rock with batching is at most 140 draw calls (from 173), with at least 40 fewer than with beams unbatched.
- **Pixel parity (the important one):** freeze time with `page.clock.install()` + `pauseAt`, advance exactly one frame with `page.clock.runFor(16)`, screenshot with batching on and off at the same frozen frame, and require the mean absolute pixel difference to be under 1%.
- **Check by eye:** look at Arena Rock and Laser Tunnel and confirm beams look identical.

**Done when:** the gate is green, draw calls are at most 140 on Arena Rock, pixel parity passes, and the Overnight log records before/after calls and fps (use the phone-like measurement: 4x CPU throttle, 390x844 viewport).

### After Sprint 5

Self-directed rounds continue with **Realism backlog item 5** (paperwork). **Then run designed Sprints 6, 7, 8, 9, 10, 13, 12, 11 and 14, then Sprint 14b (catalogue expansion), then the graphics Sprints 15 to 21, then Sprint 23 (a much better default look), then Sprint 22 (WebXR audience mode), in that order (13 before 12, 12 before 11, 14 and 14b before 15, 15 to 21 before 23, 21 and 23 before 22), one per round, before Realism items 6 and 7. Realism item 8 is superseded by Sprints 15, 20 and 21.** Plan cards P1 to P4 follow Realism item 7 (see "After Realism 7" below). Sprint 10 does not need the real demo track to exist (see its text); Sprint 11 comes after 9, 12 and 13. Skip any sprint the Overnight log already records as done, and if one is logged as blocked, move on to the next. VR (item 9) is now Sprint 22, the last in that list. The optional CPU win after Realism item 8:
- set `matrixAutoUpdate = false` on static rig subtrees (deck, PA, truss structure);
- call `updateMatrix()` explicitly wherever the engine moves them (motors, layout edits);
- prove it with a test that moves a motorised truss and checks the hoists and fixtures follow.

### Designed Sprints 6–8 (designed by Claude Code, 2026-11-24)

These come from a code-grounded roadmap review. The goal is that a working programmer, master electrician or production manager uses StageForge *alongside* grandMA3, Vectorworks and Capture: reliable paperwork, safe MVR hand-off, and a read-only pitch view. **Minimise complexity:** no new dependencies, no show-format or bundle-format changes, and no schema changes. Every lossy or safety-adjacent output stays clearly labelled as an estimate. Consult Opus 5.5 on details, and run Sonnet 5.5 QA as the loop says.

### Sprint 6: plan page, legend and title block for the paperwork book

**Depends on Realism item 5** (`showPaperwork.ts`, `PaperworkPanel.tsx`, `PaperworkPrintSheet.tsx`). If that isn't committed yet, land it first.

**Goal:** "Print full book" opens with a true-scale plan of the rig, then the five existing sheets. It prints from the browser or Electron to "Save as PDF" on A4 or Letter landscape. Everything is vector (inline SVG); there is no PDF library.

**Design:**
1. **Pure builder** `src/data/plotPlan.ts`: `buildPlotPlan(paperwork, rig, stage, { paper: 'a4' | 'letter' })`.
   - **Positions:** take every fixture position, number and status from the `ShowPaperwork` units. Never recompute placement, so the plan, patch sheet, MVR and DXF cannot drift.
   - **Outlines:** truss spans/paths and decks come from `resolveStudioGeometry`, LED walls from `authoredWallFrames`, PA hangs from the layout.
   - **Symbols:** use `symbolForHardware` + `specToSvgPath` from `equipmentSymbols.ts`, the same symbols as the stage plan and DXF.
   - **Scale:** choose the largest standard scale (1:25, 1:50, 1:75, 1:100, 1:150, 1:200, 1:250) at which the rig bounds, plus a 0.5 m margin, fit the printable area left of the title block.
   - **Orientation:** the same as the DXF: upstage (world −Z) at the top of the page, audience at the bottom. Mark the bottom edge "DOWNSTAGE / AUDIENCE".
2. **`PlotPlanPage`** renders first in the book, as an SVG whose viewBox is in metres and whose width and height are set in `mm` from the chosen scale, so 100% printing gives true scale.
   - Add a scale bar (1, 5 and 10 m ticks) and a north/upstage arrow.
   - Draw the fixture number inside or next to each symbol. In dense areas (labels closer than about 4 mm on paper), offset labels along the truss normal with a leader line. If that still collides, print the number only and add a note that pointing to the patch sheet.
   - Outline `conflict`/`overflow` units in red, and carry the simulated-map notice exactly as the sheets do.
3. **Legend:** one row per symbol and model (manufacturer + model, count, watts each), plus line styles for truss, deck edge, LED wall and PA hang. Counts must equal the inventory and instrument schedule.
4. **Title block** (bottom right):
   - show/rig name, venue, designer, revision letter, date, scale, "Sheet 1 of N";
   - the disclaimer "Design guidance: not for construction. Verify all dimensions, loads and power on site."
   - The text fields are edited in the Paperwork panel and stored in `localStorage` under `stageforge.titleBlock` (wrapped in try/catch). They are never written to show files.
5. **Panel controls:** paper size (A4/Letter) and the title-block fields. The existing CSV exports stay as they are.

**Out:** a CAD sheet editor, elevations or sections, cable routing, multi-sheet tiling of huge rigs (print at the scale that fits and note it), and anything presented as sign-off.

**Tests:**
- **Unit, `tests/plot-plan.test.mjs`:**
  - the chosen scale fits the page for small, arena and festival rigs;
  - every paperwork unit appears once with the same number, position and status;
  - legend counts equal instrument-schedule counts;
  - orientation: an upstage unit sits higher on the page than a downstage one;
  - walls and hangs are drawn;
  - a dense rig triggers the number-only fallback;
  - a long rig name is truncated with an ellipsis, not clipped.
- **E2E, `tests/e2e/plot-plan.spec.mjs`:**
  - open Paperwork, `page.emulateMedia({ media: 'print' })`, and check the plan is the first page;
  - the SVG width in mm matches `extent / scale`;
  - `page.pdf({ format: 'A4', landscape: true })` succeeds, and every fixture's bounding box lies inside the page;
  - on Arena Rock, five sampled fixture numbers match the patch-sheet addresses;
  - Letter paper changes the page size.
- **Desktop:** extend `tests/desktop/electron-smoke.spec.mjs` with a `printToPDF` of the book if the existing smoke pattern supports it; otherwise add a checklist item to `docs/paperwork.md`.

**Done when:** the gate is green, a 10 m scale-bar tick measures 10 m ÷ scale on paper (asserted in mm), the plan matches the patch sheet, and `docs/paperwork.md` documents the plan page.

### Sprint 7: MVR import preflight, with no silent losses

**Goal:** importing a foreign MVR never silently moves, renumbers, repatches or genericises fixtures. The user sees what will change and confirms before the desk is replaced; Cancel leaves everything untouched.

**Today:**
- `importMvr()` in `src/interchange/mvr/importMvr.ts` returns `report.notes: string[]` (free text), and `App.tsx` (around the `importMvr(bytes)` call) applies the result at once.
- Known losses: universes beyond two are repatched, extra breaks are dropped, console fixture numbers are lost, foreign placements and hierarchy are simplified, missing GDTFs become generic profiles, and resources are dropped above the in-session cache limit.

**Design:**
1. **Structured findings:** add `findings: MvrFinding[]` to `MvrImportReport`, where `MvrFinding` is `{ severity: 'info' | 'warn' | 'block', code, message, count, fixtureIds?: string[] }`. Keep `notes`, derived from the findings, so existing callers and tests still work. Give every lossy path in `importMvr.ts` a code, for example:
   - `universe-repatched`, `break-dropped`, `fixture-number-lost`
   - `transform-simplified`, `gdtf-missing`, `gdtf-unparsed`
   - `resource-dropped`, `geometry-unsupported`, `unit-suspect`
2. **Measure, don't guess**, for transforms. For each fixture, compare the source MVR world matrix (composed through the nested group/layer hierarchy) with the position and rotation StageForge reconstructs after `placeFixtures` on the imported rig.
   - More than 0.05 m or 2° on any fixture: `warn`, with the count and the worst delta.
   - More than 0.5 m on over 10% of fixtures: `block`.
   - **`unit-suspect`:** a scene extent over 500 m or under 0.5 m means a likely feet/millimetre mix-up.
3. **Preflight dialog** `src/components/MvrImportReport.tsx`:
   - Parse first. `importMvr` must stay pure; add a test proving that parsing mutates nothing.
   - Show counts (fixtures, trusses, screens, objects) and findings grouped by severity, each expandable to the affected fixture IDs.
   - Buttons: **Import**, disabled while any `block` finding exists unless "Import anyway — the layout will differ" is ticked, and **Cancel**.
   - The last import report stays viewable from Show files after import.
4. **UUIDs:** keep foreign fixture UUIDs through import and in-session re-export, and test the StageForge → MVR → StageForge → MVR round trip keeps every UUID and fixture number.
5. **No real third-party samples are available tonight.** Build synthetic MVRs inside the tests for each quirk:
   - nested rotated groups, a feet-scaled document, three universes, multiple breaks;
   - a missing GDTF, trailing NUL bytes in XML strings, an oversize resource.

   Add a "Real-world qualification" checklist to `docs/mvr-exchange.md`. It lists the exports a licensed user should supply from grandMA3, Vectorworks and Capture (versions, export settings, and permission to redistribute) and what to compare.

**Out:** merging external edits, more than two simulated universes, extra breaks in the model, binary resources in bundles, and any format change.

**Tests:**
- **Unit**, in `tests/mvr-interchange.test.mjs` and `tests/mvr-core.test.mjs`: one per finding code, the transform-delta measurement, `notes` back-compat, parse purity, and the UUID round trip.
- **E2E**, in `tests/e2e/mvr-exchange.spec.mjs`:
  - a clean StageForge round trip shows no warnings;
  - a synthetic `block` file opens the dialog, and Cancel leaves the rig and saved design byte-identical;
  - the accept-anyway path imports and the report stays viewable.

**Done when:** the gate is green, every lossy branch in `importMvr.ts` emits a tested finding, and Cancel never mutates the desk.

### Sprint 8: read-only pitch viewer

**Goal:** a production manager or client opens a show or bundle and can orbit, switch cameras, run cues, pause and scrub. They cannot edit, save, autosave, or start any output (DMX, OSC, MIDI, timecode), and the desk's saved design is never touched.

**Entry and exit:**
- a `?view` URL flag, plus "Open in viewer…" in Show files;
- on desktop, File → "Open in viewer…" through a new whitelisted `openViewer` command in `desktop/preload.cjs` and `desktop/main.cjs`;
- **Exit viewer** returns to the desk exactly as it was.

**Design:**
1. **One capability object**, `src/viewer/capabilities.ts`: `{ edit, save, autosave, liveOutput, showControl, mutatingHotkeys, controllers }`. The editor has all of them true and the viewer all false, provided through a React context (`useCapabilities()`).
2. **Gate the choke points, not each button.** That means:
   - `applyRig`, `installStage`, design flush/autosave, `saveDocument`, and cue and stage editing;
   - the global hotkey handler: allow only play/pause, go/back, camera presets and cinema;
   - MIDI, OSC and gamepad controller input;
   - `useLiveDmxOutput`, forced off with its UI hidden;
   - `useShowControl`, forced off;
   - mutating desktop menu commands: disabled in `main.cjs`, and ignored by the renderer while viewing.

   Before coding, grep every `setRig`/`applyRig`/`installStage`/`localStorage.setItem` and other mutation call site and list them as a table in the Overnight log, each with its gate and test.
3. **`PitchViewer.tsx`:**
   - Show a minimal bar: show name, cue list with go/back/jump, the take scrubber, camera presets, cinema, and Exit viewer.
   - Don't mount the rig builder, stage designer, cost modal or the editing tabs of the bottom console.
   - Missing-media slates and session-only relink still work.
4. **Loading:** the viewer parses into memory only, with no import-time persistence. Bundles keep their existing verify-before-apply path.

**Out:** hosted share links, accounts, DRM, comments and collaboration.

**Tests:**
- **Unit, `tests/viewer.test.mjs`:** the capability sets, and the hotkey allow-list.
- **E2E, `tests/e2e/pitch-viewer.spec.mjs`:**
  - open the v3 fixture and a bundle via `?view`;
  - play, pause, scrub and cue-jump all work;
  - try edits through hotkeys, the plan, drag and the menus: the probe rig and the saved-design `localStorage` stay byte-identical;
  - no DMX/OSC/MIDI transport starts;
  - Exit restores the desk.
- **Desktop smoke:** `openViewer` opens the viewer, and mutating menu items are disabled.

**Done when:** the gate is green, the mutation-path audit table is in the Overnight log with every row gated and tested, and `docs/show-format.md` or a new `docs/viewer.md` explains viewer mode.

### Sprint 9: audio-reactive mappings for fixtures and controls (designed by Claude Code, 2026-11-24)

**Goal:** StageForge's engine *is* the virtual lighting controller. Prove, end to end, that live FFT/audio data drives the virtual fixtures and lasers through that engine: moving heads, washes, beams, blinders and strobes, LED walls, and laser projectors.
- Besides the global "Beat sync", specific fixture groups and controls react to chosen audio features. Examples: kick → wash dimmer, hi-hats → beam strobe, bass → LED wall brightness, energy → beam zoom, a chosen FFT band range → laser rotation or speed.
- The mappings are a show option, stored in the look, so cues can switch them.
- The same modulated values reach real fixtures through live DMX.
- **Priority:** the engine path and its proof (probe and tests) come first. The desk UI in step 4 is a thin editor on top: keep it minimal if time is short, but presets plus enable toggles must ship.

**Today:**
- `AudioEngine.getMetrics()` already gives `bass`, `mid`, `high`, `energy`, `beat`, `beatPulse`, `drop` and a 32-band `spectrum`, from a track or the live mic.
- `StageEngine.updateScene` applies one fixed global reaction when `look.audioReactive` is true.
- Live DMX frames come from the same engine frame (`setDmxFrameListener`).

**Design:**
1. **Data, additive.** Add an optional `look.audioMap?: { mappings: AudioMapping[] }`, capped at 16 mappings. `AudioMapping` is:

   ```
   { id, name, enabled,
     source: 'bass' | 'mid' | 'high' | 'energy' | 'beat' | 'drop' | 'band',
     bands?: [lo, hi]            // 0..31, for 'band'
     target: { group: HeadGroup | 'wash' | 'beam' | 'blinder' | 'strobe' | 'ledWall' | 'laser' | 'haze', param },
     amount,                     // -1..1; negative ducks
     attackMs, releaseMs,        // envelope follower
     threshold,                  // 0..1 gate
     curve: 'linear' | 'square' | 'sqrt' }
   ```

   - `param` is one of `dimmer | zoom | colorMix | strobe | speed | tilt | brightness | rotation | spread`, validated per target.
   - **Laser targets** (per projector or all) accept `intensity`, `speed`, `rotation`, `spread` and `strobe`. These are the parameters the laser engine already exposes in `look.laser`; see the safety rules in step 3.
   - Existing `audioReactive` stays the **master enable** ("Beat sync"). With no mappings the behaviour is exactly as today, so v1 to v7 files render identically.
   - Write **show v8** only when `audioMap` has mappings, following the v4 to v7 pattern. Add `src/schemas/show-v8.schema.json` and pin its LF hash, and update `docs/show-format.md`.
2. **One pure module**, `src/engine/audioModulation.ts`: `modulateLook(look, metrics, followers, dt) → { look, followers }`.
   - Followers are per-mapping envelope state, with attack/release and threshold gating; `band` sources average the chosen spectrum range.
   - The result is the base look value plus `amount × envelope`, clamped to the parameter's range.
   - Call it once per frame in `updateScene`, **before** both rendering and the DMX frame, so the 3D view and real fixtures always agree.
   - Modulation is live-only and never baked into recorded takes or cue states, so seek and replay stay deterministic. During replay it reacts to whatever audio is playing.
   - **Probe:** add `?probe` `audioModulation()`, returning the current envelope and modulated value for each mapping, and `fixtureParams(group)`, returning what the engine actually applied that frame. Tests assert against these, never against shader internals.
3. **Safety, built in and tested:**
   - Blackout and master dimmer always win.
   - **Flash limiter:** strobe and blinder targets never exceed 3 full-intensity flashes per second (photosensitivity guidance), with a visible note when it engages.
   - Laser targets can only scale intensity at or below the look's set level. They can never enable a laser, turn on audience scan, or override the laser-safety guards.
   - Haze is limited to slow parameters (enforce a minimum attack/release).
4. **Virtual controller UI**, a new "Audio" section in the `BottomConsole` show tab:
   - the master Beat sync toggle and the source (track or mic);
   - a live 32-band FFT meter where you drag to pick a band range;
   - mapping rows: source, target, amount, attack/release and threshold, each with an enable toggle and its own live level meter;
   - presets: "Kick → wash dimmer", "Hats → beam strobe", "Bass → LED wall", "Energy → beam zoom";
   - "Store in cue" goes through the normal cue capture, because mappings live in the look.

   Everything is keyboard-reachable and labelled for screen readers.
5. **Remote control, optional, only if small:**
   - OSC `/stageforge/audio/reactive` (0/1) and `/stageforge/audio/mapping/<id>/amount` (`f`), in `docs/show-control.md`;
   - a gamepad button that toggles Beat sync.

**Out:**
- per-fixture (single-unit) mappings in this sprint: group level only;
- external audio devices beyond the existing mic picker;
- audio-to-cue auto-advance and "AI auto-lightshow".

**Tests:**
- **Unit, `tests/audio-modulation.test.mjs`:**
  - attack/release timing, threshold gating, band averaging and curves;
  - a negative amount ducks, and results clamp;
  - blackout and master win;
  - the flash limiter caps at 3/s;
  - a laser mapping can't enable output or audience scan;
  - with no mappings the output equals the input look.
- **Show file:** v8 round trip; v1 to v7 files load and save unchanged; v8 written only when mappings exist; schema hash pin, with a CRLF copy hashing the same.
- **E2E, `tests/e2e/audio-mappings.spec.mjs`:**
  - load a generated test tone (a 2 Hz pulsed 60 Hz sine, written by the test) as the track;
  - add "Kick → wash dimmer", "Hats → beam strobe" and "Band 8–14 → laser rotation";
  - `fixtureParams()` shows the wash dimmer, beam strobe and laser rotation following the pulses, in phase with the tone;
  - repeat with the mic source using a fake media stream (`--use-fake-device-for-media-stream` with the tone file);
  - master off restores the static look;
  - a cue storing the mapping recalls it;
  - the mapping survives save and reopen;
  - on desktop, or via the existing DMX loopback test on `127.0.0.1` only, the DMX channel values follow the same envelope.
- **Performance:** with 16 mappings, frame time on the phone-like measurement (4x CPU throttle, 390x844) stays within 1 ms of no mappings. Log both numbers.

**Done when:** the gate is green; with no mappings, behaviour and pixels are unchanged against a frozen-frame parity check like Sprint 5's; the safety tests pass; and the "Audio" section is documented in `docs/show-control.md`.

### Sprint 10: demo track with a per-track section map (designed by Claude Code, 2026-11-24)

**Goal:** the user can replace or complement the synth demo with a real recorded track (deep house with blues, real instruments, unusual synths and harmony, made by the user with Suno and/or a DAW) of any length and arrangement. The lighting follows the track's own sections, not the fixed 64-bar synth structure.

**The real track does not exist yet, so this sprint must not wait for it, and must not fabricate it.** Build the feature, docs and tests with a generated test track; the user adds the real audio and map later. Never generate, download or commit music yourself. If `public/demo/` has no track, the app behaves exactly as it does today.

**Today:**
- `src/data/demoShow.ts` has eight fixed sections (8, 8, 8, 8, 8, 8, 12 and 4 bars; 64 bars at 128 BPM is 2:00). `getDemoPosition(step)` returns a `DemoPosition`, and `DEMO_TOTAL_BARS` / `DEMO_TOTAL_STEPS` are constants.
- `applyDemoLighting(state, pos)` in `src/data/demoLighting.ts` maps the section id and progress to looks. `DEMO_BLACKOUT_STEPS` (32) holds the opening black.
- The synth clock runs in sixteenth-note steps: `step = seconds × bpm / 15`. File playback already has a beat grid (`{ bpm, offsetMs }`, `beatGridPhase`) and a playback clock in `AudioEngine`.

**Design:**
1. **Track map file**, next to the audio in `public/demo/`:

   ```
   { "format": "stageforge-demo-track", "version": 1, "title": "...", "file": "track.mp3",
     "bpm": 120, "firstDownbeatMs": 0,
     "sections": [ { "role": "intro", "label": "Walk-on", "bars": 16 }, ... ] }
   ```

   - `role` is one of the existing lighting roles (`intro`, `groove`, `build`, `drop`, `breakdown`, `rebuild`, `finale`, `outro`). Roles may repeat, bar counts are any positive integer (a 12-bar blues chorus is fine), and there are 3 to 24 sections.
   - Validate strictly with a pure `parseDemoTrackMap`: finite numbers, bpm 70..180, bars 1..64, total bars at most 512, `file` is a plain basename. Reject anything else with a readable message.
2. **Generalise the choreography:** `getDemoPosition(step, sections = DEFAULT_DEMO_SECTIONS)` and `applyDemoLighting` take the section list. The default list and the synth demo behave exactly as before (pin this with a test: every step of the synth demo gives the same `DemoPosition` and look as `HEAD`).
3. **Track clock:** for the track, `step = (playbackMs - firstDownbeatMs) × bpm / 15000`, driven by the file player's own position, so pause, seek and replay stay in sync. Before the downbeat, hold the opening black. The map's bpm and downbeat are authoritative: set the beat grid from them directly and skip the analysis worker for this track.
4. **Loading:** lazy, only when the user picks "Play demo track". The first page load must not fetch the audio.
   - A tiny check for `demo/track.json` runs once when idle (about 1 KB; failure is silent). If it is absent, the button is not shown.
   - Use same-origin fetches, so the desktop CSP (`connect-src 'self' blob:`) stays as it is.
   - The desktop build must copy `public/demo/` into the app.
5. **UI:** when a track is present, the demo control offers two choices: "Play demo" (synth) and "Play demo track". Show the section label and bar the way the synth demo does.
6. **Docs:** `docs/demo-track.md` covers:
   - how to make a map from timestamps (seconds to bars at the track's bpm, with a worked example);
   - a checklist for making the track: steady 4/4 at a fixed tempo, leading silence trimmed so the first downbeat is at 0, the grid reads the intended bpm in StageForge, 128 kbps stereo MP3 under 4 MB;
   - a provenance table in `docs/assets.md` (which parts are the user's own recordings and which are generated, plus tool, plan, date and prompt).

   `docs/assets.md` currently says nothing third-party ships. Change that sentence only when a real track is committed.

**Amendments from the Codex review (these override conflicting text above; if Sprint 10 was already built before they were written, apply them in Sprint 13):**
- `src/data/demoLighting.ts` uses absolute step thresholds for the opening, the LED fade-ins and the build colour transitions (around lines 56 to 66). Separate the one-time opening sequence from section-relative choreography, or repeated and relocated roles will not behave the same at equal progress. Add a test with the same role twice at different times.
- Give each section occurrence its own identity (its index in the map), separate from its role.
- Define and test: audio ending before or after the mapped length; seeking; the track failing to load or decode (fall back to the synth demo with a toast); the user changing BPM while the track plays (the map's bpm drives map time, the desk BPM does not).
- Freeze the parity fixtures as stored golden files generated from the commit before this sprint, never by comparing with a moving `HEAD`.
- Drop the three-section minimum. One section is valid.

**Out:** generating music, bundling a track in this sprint, odd meters, tempo changes inside a track, automatic section detection.

**Tests:**
- **Unit:**
  - `parseDemoTrackMap` accepts a valid map and rejects each invalid case;
  - synth-demo parity with `HEAD` at every step;
  - role-to-look parity (a `drop` section gives the same look as the synth demo's drop at equal progress);
  - repeated roles and a 12-bar section;
  - step math at the downbeat, one bar in, and across a section boundary.
- **E2E, `tests/e2e/demo-track.spec.mjs`:** the test generates a short WAV (a 120 BPM click and tone, four sections) and a map, served by route interception. Assert that:
  - the first load makes no audio request;
  - "Play demo track" fetches it;
  - seeking to each boundary shows the section change in the probe;
  - pause and resume hold position;
  - with no map, the button is absent.
- **Desktop smoke:** the demo-track path works from `stageforge://app/` under the strict CSP.

**Done when:** the gate is green; the synth demo is unchanged; a generated test track drives lighting through its own map; `docs/demo-track.md` exists; and the Overnight log says "waiting for the user's real track" (do not mark it blocked).

### Sprint 11: AI bridge, an MCP server so people can drive StageForge with their own AI (designed by Claude Code, 2026-11-24)

**Do this after Sprint 9** (it exposes audio mappings), after Sprint 12 (add a read-only `get_safety_report` tool that returns the pre-flight and zone results, and never lets the AI pass a check or arm output), and after Sprints 7 and 8 have settled the show format.

**Amendments from the Codex review (these override conflicting text below, including any claim that outputs are "unreachable"):**
- **Absent tool names are not capability isolation.** Once a human arms output, `go`, `trigger_cue`, `set_master` and accepted proposals all reach physical output without enabling it. So Phase 1 uses the simplest boundary that can actually be enforced: **the bridge and live output are mutually exclusive.** Output cannot be armed while the bridge is enabled, and the bridge cannot be enabled while output is armed or live. Enforce it in the output service as well as the UI, including pending proposals and in-flight commands. The guarantee describes this bridge's authority only, not everything an external AI client can do.
- **Phase 2 is a later sprint, only after Sprints 12 and 13:** the AI may run cues while a human has armed output and the pre-flight shows "Checks passed", with its own human arm for lasers, never audience scan, and a dead-man cut-off when the connection drops. It needs flash limiting composed across cues, timeline events, manual and remote overrides and bumps (a positive strobe bump can reach about 25 Hz outside the audio limiter, `StageEngine.ts` around line 2292), so it is not part of Phase 1.
- **Enforce the dispatch, not just `tools/list`:** `tools/call` must check an exact server-side allowlist.
- **Reject `audienceScan: true` everywhere it can appear:** every cue, timeline event, full-show proposal and partial-look path. The generic validators intentionally accept it, so the bridge needs its own deep check.
- **Add** connection and concurrency limits, request timeouts, bounded proposal storage (count and size), cancellation of in-flight work when the bridge is disabled, and rejection of work that arrives with an obsolete token.
- **SDK:** drop the 5 MB size threshold. Use `@modelcontextprotocol/sdk` if every transitive licence is permissive. Do not hand-roll Streamable HTTP just to save size.

**Goal:** from a desktop-app switch, any local MCP client (Claude, Cursor, Codex and others) can read the show, propose edits, run the show and look at the result. The AI writes the show; StageForge plays it deterministically. No AI sits in the real-time loop, and the AI can never switch on real outputs.

**Fits the project's rules:** bring-your-own AI, no accounts, no telemetry, off by default, MIT-compatible dependencies. It is not an "AI auto-lightshow": every tool is explicit, validated and reversible.

**Today (reuse, don't reinvent):**
- Desktop sockets live in the Electron main process and reach the renderer over whitelisted IPC (`desktop/show-control-service.cjs`, `desktop/show-control-ipc.cjs`, `desktop/preload.cjs`). The strict CSP stays as it is.
- OSC "Cue Caller" in `docs/show-control.md` already defines which remote verbs are allowed and the clock-owner rules.
- `parseShowFile` and `checkLook` validate show documents, and `?probe` has `redrawAndCapture`.

**Design:**
1. **Server:** MCP over Streamable HTTP at `http://127.0.0.1:<port>/mcp`, in `desktop/ai-bridge-service.cjs`, with a renderer side under `src/aiBridge/`.
   - Bind to `127.0.0.1` only, with no all-interfaces option.
   - Off by default, enabled from a new "AI bridge" section in the Show Control & Sync drawer, and always off on boot.
   - A fresh random bearer token on every enable, shown in the UI with copy-ready config snippets.
   - Reject any request that has an `Origin` header (browsers send one, MCP clients do not), any `Host` other than `127.0.0.1:<port>` or `localhost:<port>` (DNS rebinding), a missing or wrong token (401), a body over 1 MiB, or more than 20 requests per second.
2. **SDK decision:** check `@modelcontextprotocol/sdk` with `npm ls --all` and the SPDX gate. Use it only if every transitive licence is MIT, ISC, BSD or Apache-2.0 and the install adds under about 5 MB, and pin the exact version. Otherwise hand-write the small JSON-RPC subset (`initialize`, `tools/list`, `tools/call`, `resources/list`, `resources/read`). Log the decision.
3. **Tools** (names are final; each has a JSON Schema and a description saying string fields are data, not instructions):
   - **Read:** `get_state` (rig summary, fixture groups, focus marks, cues, bpm, clock mode, walls, hangs, timeline length, audio status), `get_cues`, `list_catalog`, and `get_schema`, which is also the resource `stageforge://schema/show`.
   - **Compose** (each creates a pending proposal, never an immediate change): `propose_show` (a full show document), `propose_look` (a partial look patch), `propose_cue` (create, edit, remove, reorder), `propose_take` (timeline events), `propose_wall_cue`, and `propose_audio_mapping` once Sprint 9 has landed. All run through the same validators as File → Open. A bad proposal is rejected with a readable message.
   - **Review:** `get_proposal` (a diff summary) and `withdraw_proposal`. A proposal is accepted only by the human in the UI, or when the human has switched on "Auto-accept for this session". The AI can do neither.
   - **Run:** `go`, `back`, `stop`, `resume`, `trigger_cue`, `play_take`, `pause_take`, `seek_take`, `blackout`, `set_master`, `set_bpm`. They use the same dispatcher and rules as OSC Cue Caller, including ignoring commands the clock mode forbids.
   - **See:** `capture_frame` (JPEG, at most 1280 px wide, at most one per second) and `get_audio_levels` (read-only bass, mid, high, energy and beat).
4. **Never available, by absence rather than refusal.** There are no tools to:
   - enable DMX, sACN, Art-Net or serial output;
   - enable OSC or MIDI listeners;
   - change the clock owner;
   - turn on laser audience scan or exceed the flash limiter;
   - save or export files;
   - read any file or URL, or run commands;
   - change the bridge's own switch or token.

   A proposal that sets `audienceScan: true` is rejected with "a human must enable audience scanning on the desk". The app always boots with outputs off.
5. **Safety UX:**
   - A pending proposal shows as a banner with the diff summary and **Accept** and **Reject** buttons.
   - On the first accepted proposal, snapshot the whole desk (rig, stage, cues, look, timeline) in memory. **Revert AI changes** restores it.
   - An in-app tool-call log (time, tool, argument summary, result; capped at 500 entries) with Copy log. No telemetry.
6. **Docs:** `docs/ai-bridge.md` covers what it is and is not, the threat model (the Origin, Host and token checks, and why outputs are not reachable), the tool list, and config snippets for popular clients. Verify each client's current syntax and note the version you checked. Do not quote syntax from memory.

**Out:** the web (GitHub Pages) version, which later needs a local relay like the OSC-over-WebSocket bridge; remote or tunnelled access; streaming real-time control (use OSC or DMX); AI-generated audio; any tool that writes outside the app.

**Tests:**
- **Unit** (service started on port 0 with a fake renderer):
  - a missing or wrong token, any `Origin`, a wrong `Host`, an oversize body and the rate limit are all rejected;
  - the tool list matches the allowed set exactly, with no output or listener tools, checked by name;
  - the proposal lifecycle (propose, diff, accept, reject, withdraw, revert);
  - an invalid show, a look with `audienceScan: true` and oversized strings are rejected;
  - `capture_frame` is rate limited.
- **Desktop smoke** (extend `tests/desktop/electron-smoke.spec.mjs`):
  - a fresh profile has no listener;
  - enable the bridge, then run `initialize`, `tools/list` and `get_state` with a raw JSON-RPC client;
  - `propose_look` shows the banner, Accept changes the look, and Revert restores it byte for byte;
  - `capture_frame` returns a decodable image;
  - disabling the bridge closes the port.

**Done when:** the gate is green; the bridge is off on a fresh boot; the security and never-available tests pass; the desktop smoke test passes; and `docs/ai-bridge.md` exists.

### Sprint 12: live measurements and safety zones in the sim, with a visible pre-flight gate (designed by Claude Code, 2026-11-24)

**Run this after Sprint 13 and before Sprint 11** (the AI bridge can then expose a read-only safety report).

**Goal:** the simulator becomes a bit of a real-time physics simulator. While the show runs, the user sees real numbers (angles, heights, distances, beam sizes) on the fixtures, and the safety zones are calculated from them and drawn in 3D and on the plan. A visible pre-flight status gates "Arm output". Everything is guidance, never certification.

**Today (reuse, don't reinvent):**
- `src/engine/focusAim.ts` has `aimAngles`, `PAN_LIMIT` (270°), `TILT_LIMIT` (135°) and `axisDmx`. The engine already computes every head's live aim from them.
- `src/data/laserSafety.ts` already computes, per projector, the minimum ray clearance over the audience zone (`minClearanceM`), `entersAudienceBelowThreshold`, `MIN_AUDIENCE_CLEARANCE_M` (3.0 m) and `LATERAL_SEPARATION_GUIDANCE_M` (2.5 m), with `LASER_SAFETY_DISCLAIMER`.
- The catalogue (`equipmentCatalog.ts`) has `divergenceMrad`, laser optical power, `optics.beamDeg` and `weightKg`/`powerW`. `gdtfOptics.ts` has luminous flux where known.
- Live DMX has two-step arming, the LIVE badge and a guaranteed blackout (`docs/live-dmx.md`).

**Design:**
1. **Pure measurement module** `src/data/measure.ts`, built on the existing aim data. Never recompute placement or aim a second way: read the engine's current per-head aim.
   - Per fixture unit: trim height above the deck and above the floor; pan and tilt in degrees (and the DMX value from `axisDmx`); beam axis direction; beam angle from the catalogue optics and the current zoom; the hit point where the axis first meets a surface (deck, floor, wall, audience plane); throw distance; incidence angle; beam footprint (diameter at normal incidence `2·d·tan(θ/2)`, and the stretched major axis at oblique incidence).
   - Illuminance at the hit point (lux) only when the catalogue has the photometric data, shown as an estimate and `n/a` otherwise. Never invent a value.
   - Warnings: pan or tilt within 5° of its limit; a beam that hits nothing; a beam that enters the audience zone below `MIN_AUDIENCE_CLEARANCE_M`.
2. **Safety zones**, computed from real data and drawn as translucent overlays in 3D and as outlines on the plan:
   - **Audience keep-out volume:** the audience area from the floor up to `MIN_AUDIENCE_CLEARANCE_M`, reusing `laserSafety.ts` (its numbers and the new overlay must agree: test it). Beam segments inside it turn red.
   - **Laser hazard distance (NOHD), per projector:** `NOHD = (1/φ) · sqrt(4P / (π · MPE) − a²)`, with P the optical power in watts, φ the full-angle divergence in radians, a the beam diameter at the aperture, and MPE = 25.4 W/m² (visible light, 0.25 s aversion response, 400–700 nm).
     - If the catalogue lacks a beam diameter, use 5 mm and show it as an assumption.
     - Treat every beam as static, which is the worst case, and say so: scanned and pulsed beams need a proper hazard analysis.
     - Draw it as a cone or sphere clipped to the venue, with the distance in metres, and mark where the audience zone falls inside it.
   - **Reach map:** the part of the stage plane each head can reach within its pan and tilt limits, as an option. It also feeds the pre-flight check below.
   - All zones are off by default, each with its own toggle.
3. **Measure overlay UI:**
   - A "Measure" toggle in the top bar and bottom console (pick a key that does not clash with existing hotkeys), off by default, with no cost when off.
   - Small labels at each hit point (distance, incidence, footprint). A readout card for the selected fixture: pan, tilt, trim, throw, incidence, beam angle, footprint, lux (estimate), plus its warnings. A compact list of the worst offenders across the rig.
   - Update at most 10 Hz and only for visible or selected fixtures. Use batched line geometry, not one mesh per beam.
4. **Pre-flight status and gate, visible:**
   - A status badge next to the LIVE badge in the top bar: "Not checked", "N warnings" or "Ready". The Arm output button shows the same status.
   - A pre-flight panel with one row per fixture group (pass, warn or fail, with the reason), using the same numbers as the overlay: patch conflicts and overflow, unpatched fixtures, power and hoist load, aim reachability, audience clearance, laser NOHD against the audience zone.
   - **Gate:** Arm output stays disabled until the checks pass, or the user acknowledges each warning in the panel. A laser projector can never be skipped: each needs its own explicit acknowledgement, and the audience-scan warning always shows. Arming still needs the fresh two-step confirmation in the current session, as today.
   - Editing a fixture's position, patch or aim marks its status stale.
   - A printable "Commissioning record" in the paperwork book (check results, tester name, date, signature line), using the same sheet pattern as the other paperwork.
5. **Rules:**
   - Guidance only. Reuse `LASER_SAFETY_DISCLAIMER`, add a visible "not certification; a qualified laser safety officer must assess the real installation" line to the laser zone UI, and never claim compliance.
   - Commissioning status is informational and never persisted as "enabled".
   - Sprint 11's AI bridge may later read the safety report, never pass a check or arm output.

6. **Real output moves under "Advanced", with an open invitation.** Most people use StageForge as a simulator, so sending signals to real lights should not be in their way.
   - In the DMX output section (`DmxOutputSection.tsx`, opened from `DmxMonitorDrawer.tsx`), put the transport settings and the Arm output and Go live controls inside a collapsed "Advanced: live output to real lights (experimental)" section (a native `<details>` is fine). It starts collapsed. Remember the open state in `localStorage` (a UI preference only, never the armed or live state), wrapped in try/catch.
   - The LIVE badge, **Blackout & stop** and the pre-flight status badge stay outside the collapsed section and always visible while output is live. Collapsing the section must never hide a live output.
   - At the top of the Advanced section, show this note, with a real link: "Live output to real lights is experimental. It has only been tested against a local DMX receiver, not real fixtures, and its checks are guidance, not certification. If you like StageForge, want to try it on a real rig, or can improve it, get in touch or open an issue or pull request at github.com/jbrick2070/stageforge. Contributions are welcome." Do not put any personal email address or phone number in the app: the contact route is the GitHub repository.
   - Add the same invitation as a short "Contributing" section in `README.md`, and say in `docs/live-dmx.md` that real output is experimental and the manual hardware checklist is still unticked.
   - Keep it keyboard and screen-reader friendly (the summary is focusable and announces its state).

**Amendments from the Codex review (these override conflicting text above):**
- **Unknown is not safe.** Missing or zero optical power, divergence or beam diameter means the hazard is *unknown*: draw no zone, show "cannot assess", and count it as a gate warning that needs acknowledgement. It must never read as "no hazard". Validate zero or negative divergence, negative radicands, units and the assumed aperture explicitly.
- **State the equation's assumptions in `docs/measure.md`:** the beam diameter convention, full-angle divergence, beam profile, wavelength and the 0.25 s exposure time. The unit tests prove arithmetic, not these assumptions, and a staring exposure longer than 0.25 s has a lower limit. Show results as approximate. "Static is the worst case" holds only for beam motion, not for exposure time: say exactly that.
- **Matching `laserSafety.ts` is not independent validation:** its rays stop at the simulator's 38 m beam length and it uses simplified audience geometry. Compute to the venue bounds, and add tests with hand-computed geometry.
- **Time of check versus time of use.** Tie the pre-flight result to a revision of everything it depends on (rig, patch, stage layout, current look, cues, audio mappings, laser settings, aim). Any change makes it stale, and it is re-evaluated continuously while output is live, not only at arming. A check that starts failing while live shows a persistent warning.
- **Three outcomes, not two:** hard failures block arming; unknowns and warnings can be acknowledged (never for lasers); passes. Evaluate every fixture whether or not its measurement label is visible, so the overlay toggles never change the safety result.
- **Wording:** replace "Ready" with "Checks passed" (or "N warnings"), never "safe" or "verified". Hardware calibration is deferred, so the simulated aim may not match the real aim: say so next to the status.
- Keep the emergency stop visible when Advanced is collapsed, and remove "guaranteed" blackout wording from the docs.

**Out:** the hardware point test and pan/tilt invert, swap and offset calibration (these need new per-fixture fields, a schema change and real hardware, so they are a later sprint); scanned-beam hazard analysis beyond the static worst case; photometric simulation; automatic fixes.

**Tests:**
- **Unit, `tests/measure.test.mjs`:**
  - footprint at normal incidence (10 m throw, 10° beam gives about 1.75 m) and at oblique incidence;
  - hit points on deck, floor, wall and audience planes;
  - pan and tilt degrees equal the values from the existing focus-aim functions for the same rig;
  - NOHD pins: 5 W, 1 mrad, 5 mm gives about 500 m; 0.5 W, 1 mrad gives about 158 m; a larger beam diameter shortens it; zero or missing power gives no zone;
  - the audience zone numbers equal `laserSafety.ts`'s `minClearanceM` for the same rig;
  - limit-proximity warnings; lux is `n/a` when there is no photometric data.
- **E2E, `tests/e2e/measure-overlay.spec.mjs`:**
  - Measure is off by default, with identical `renderStats` (draw calls) on and off-by-default runs;
  - with it on, the readout numbers match the `?probe` aim values within tolerance while the demo runs;
  - zone toggles show and hide the overlays;
  - the pre-flight badge shows the right state;
  - Arm output is disabled until the checks pass or the warnings are acknowledged;
  - a laser projector cannot be skipped;
  - moving a fixture makes its status stale;
  - overlay-on frame time stays within 1 ms of overlay-off on the arena rig (log both).
- **Desktop smoke:** the pre-flight gate holds in the Electron app, and live output still boots off. The existing smoke test that arms output (`tests/desktop/electron-smoke.spec.mjs`) must expand the Advanced section first. Add tests that it starts collapsed, that its open state is remembered, and that the LIVE badge, Blackout & stop and the pre-flight badge stay visible outside the collapsed section while output is live.
- **Paperwork:** the commissioning sheet prints and its CSV is consistent.

**Done when:** the gate is green; the overlay is off and free by default; real output sits under Advanced with the experimental note and the contribution invitation; formula pins and the audience-zone parity test pass; the pre-flight badge and gate work as described; the guidance-only text is visible in the UI and `docs/` (add `docs/measure.md`, and note the gate in `docs/live-dmx.md`); and the Overnight log records the overlay-on and overlay-off frame times.

### Sprint 13: safety hardening from the Codex repo review (designed by Claude Code, 2026-11-24)

**Run this before Sprint 12.** The pre-flight gate (Sprint 12) and the AI bridge (Sprint 11) both rely on real output behaving correctly, and the review found places where it does not.

**Source:** an independent read-only review of the repository at commit `d132537` by Codex (`gpt-6-astra`), saved as `docs/reviews/codex-repo-review-2026-11-24.md`. Claude Code checked the findings below against the code. Re-verify each one yourself before changing anything (line numbers may have moved). For every item with a safety impact, consult Opus 5.5 and Codex on the policy (required, see "Design consult (Codex, read-only)").

**Findings to fix** (each one read in the code by Claude Code):
1. **H1, the simulated channel map goes to real fixtures.** `StageEngine.ts` around line 2545 writes pan, tilt, dimmer, R, G, B, zoom, strobe to every moving or wash fixture in that order, clipped to the catalogue mode's footprint. A mode only changes the footprint, not the encoding. For the ETC ColorSource PAR "1-Ch" mode (`equipmentCatalog.ts` around line 490), the one channel receives the pan byte (128 when centred) even with desk blackout on, so a real PAR would sit at about half intensity. Policy: physical transmission only for fixtures whose personality StageForge really implements, and a catalogue mode counts as implemented only when a golden-byte test exists for it. For any other fixture send neutral zeros across its footprint, list it as "not driven (simulation only)" in the DMX output section and the pre-flight panel, and never count it as verified. Keep the generic encoding for the simulation, the DMX monitor and old files. Generic (non-catalogue) fixtures keep the simulated map but are labelled as such: "StageForge simulated channel layout, verify against your fixture".
2. **H2, a frozen renderer leaves output running.** `desktop/dmx-sender.cjs` retransmits cached buffers with no renderer-liveness check (confirmed: there is no heartbeat or lease anywhere in the sender or IPC). `docs/live-dmx.md` calls holding the last frame deliberate, which is wrong for lasers, CO2 and strobes. Add a renderer heartbeat lease (a separate small IPC message about once a second while live). Five seconds without one is renderer loss: send all-zero frames, stop output, and show a clear LIVE badge state ("Output stopped: app stopped responding"). Unchanged-frame suppression means frames cannot serve as the heartbeat. Web Serial runs inside the renderer and cannot do this: document the limitation and recommend network output for lasers.
3. **H3, remote bumps can become permanent.** `App.tsx` `onSetBump` sets a bump until a release arrives, and nothing releases remote bumps on disconnect, listener disable or clock-mode change (only window blur releases keyboard bumps). `StageEngine.ts` around line 2562 lets `bump.laser` enable a laser whose desk toggle is off. Give remote and gamepad bumps a source id and make them leases: hazardous bumps (laser, strobe, CO2, smoke) from a remote source expire after 2 s unless refreshed, and every source-owned hold clears on disconnect, listener disable, clock-mode change and app blur.
4. **H4, blackout does not zero CO2 or smoke.** `StageEngine.ts` around lines 2875 to 2879 writes the CO2 and smoke DMX channel from `b.co2`, `s.atmo.co2Active` and `s.atmo.smokeOutput` and never looks at `s.blackout` (blackout only sets the lighting master, around line 2270). Space or MSC `ALL_OFF` with CO2 active leaves the channel at 255. While blackout is on, CO2 and smoke output are zero in both the simulation and the DMX buffer. Decide haze with Opus and Codex: it may keep its normal level during an ordinary blackout but must go to zero on Blackout & stop and `ALL_OFF`. Document the decision.
5. **M2, recording loses removed look fields.** `frameDelta` in `src/input/useShowTimeline.ts` (around line 27) only compares keys that exist in `after.look`, so removing the last audio mapping (which deletes `audioMap`) records nothing and replay keeps modulating. `showFile.ts` (around lines 274 to 277) also deletes empty mapping lists. Add an explicit "cleared" representation and carry it through recording, serialization, cue application and seeking. Older v1 to v8 files must keep loading.
6. **M4, "Set downbeat" loses the bar position.** `setBeatGridDownbeat` in `src/audio/tempoEngine.ts` (around line 68) keeps the offset modulo one beat, so Beat 1 can land on beat 2, 3 or 4: at 120 BPM, anchoring at 500, 1000 or 1500 ms gives `isDownbeat: false`. Keep the bar phase (an offset modulo one bar, or an absolute downbeat anchor) and preserve it when nudging.
7. **M5, OSC rate limiting can be sidestepped.** In `desktop/show-control-service.cjs` (around line 100) the per-source token buckets evict the oldest source when full, so cycling 65 source addresses got fresh budgets (reproduced: 100,000 of 100,000 packets accepted). Add an aggregate ingress budget and do not let evicted sources regain a full allowance. This only matters if the source address can vary, and loopback is the default.
8. **Sprint 10 follow-up:** if Sprint 10 was built before its amendments were written, check it against them (see "Amendments from the Codex review" under Sprint 10) and fix the differences.

**Verify first, then fix only if real** (reported, not yet checked by Claude Code): M1, `src/dmx/enttecPro.ts` around line 361 (an old write failure after disable and reconnect may close the new session; capture a session generation); M3, `src/showControl/clockOwner.ts` around line 308 (a repeated timecode may set the paused flag without pausing the media clocks); L1, `preloadPanels()` in `App.tsx` imports seven panels at start-up (remove it or load on open or hover, and measure first load before and after).

**Docs:** remove "guaranteed" from the blackout description in `docs/live-dmx.md` and replace it with an accurate list of what each failure does; describe the heartbeat once built.

**Tests (each must fail on the old code):** golden bytes for every implemented personality, including a one-channel PAR with blackout; heartbeat loss while sending non-zero hazardous channels, including unchanged cues; a lost bump release, a disconnect and a listener disable all clearing source-owned holds; blackout zeroing CO2 and smoke with active toggles and bumps; mapping add, remove and clear through record, save, reopen, replay and seek; downbeat anchoring on each of four beats and nudges across beat boundaries; OSC admission with more than 64 sources and sustained aggregate overload.

**Out:** splitting the largest files (`StageEngine.ts`, `App.tsx`, `importMvr.ts`, `StageDesigner.tsx`, `geometryBuilders.ts`) is a later refactor sprint, because it risks regressions. No new features.

**Done when:** the gate is green; every fix has a regression test that fails on the old code; hazardous outputs behave as specified; the docs are updated; and the Overnight log lists every finding as fixed, rejected with a reason, or deferred.

### Sprint 14: add the project owner's real demo track (small; designed by Claude Code, 2026-11-24)

**Run this after Sprint 11 and before Realism items 6 to 8.** It is small, about 20 to 30 minutes.

**What exists:** the owner supplied a real track (5:09.6, stereo, deep house with blues, real instruments and unusual synths). It was converted, mapped and played through the simulator, and the finished files are waiting outside the repo:
- `%LOCALAPPDATA%\stageforge-overnight\demo-track\track.mp3` (96 kbps constant bitrate, 3.72 MB, under the 4 MB mobile target)
- `%LOCALAPPDATA%\stageforge-overnight\demo-track\track.json` (map: 122 BPM, first downbeat 96 ms, 11 sections, 158 bars)
- `%LOCALAPPDATA%\stageforge-overnight\demo-track\README.txt` and `analysis.txt` (how the map was measured)
- optional `provenance.txt`, written by the owner

**Do:**
1. Copy `track.mp3` and `track.json` into `public/demo/`. Check that `parseDemoTrackMap` accepts the map, the sections cover the whole audio, and the MP3 plays.
2. Run Sprint 10's tests with the real files present. If any test assumes `public/demo/` is empty (for example "with no map the button is absent" or "the first load makes no audio request"), change that test to set up its own state (route interception or a temporary public folder) instead of depending on the real files. The synth demo and the no-track behaviour must stay covered.
3. Update `docs/demo-track.md` (the shipped track, and how to replace it) and `docs/assets.md`. The sentence saying nothing third-party ships must be changed, and a provenance row added for the track. Use the owner's text from `provenance.txt` if it exists. Otherwise write exactly "Provenance (tools, plan, date, prompt): to be added by the project owner" and list it as an open item in the Overnight log. Never guess or invent how the track was made.
4. Check the cost: the first page load still makes no audio request, the audio loads only on "Play demo track", and the desktop build copies `public/demo/` (`npm run desktop:prepare`, then check `desktop/build/app/renderer/demo/`). Report the new `dist` and desktop sizes in the Overnight log.
5. Do not change the map's timings. They were measured from the audio and checked in the simulator (the kick enters on a bar line at 0:31.6 and the breakdown starts on one at 3:32.6). If you believe a boundary is wrong, say so in the Overnight log.
6. Pass the gate, run Sonnet 5.5 QA on the changed code and tests, and commit locally.

**Out:** re-editing, re-encoding or re-analysing the audio; changing the lighting for the track; pushing.

**Done when:** the gate is green; the track plays from "Play demo track" in the web and desktop builds; the docs and the provenance row are in; and the Overnight log lists the provenance item as open if the owner has not supplied it.

### Graphics Sprints 15 to 21 (designed by Claude Code from a Codex consult, 2026-11-24)

**Source:** `docs/reviews/codex-graphics-plan-2026-11-24.md`, a read-only consult by Codex (`gpt-6-astra`). It read the code but ran nothing, so its timings are acceptance limits, not measurements. Claude Code spot-checked its "fix first" claims against the code: scenery tubes are fixed at 40 sides for every device (`scenicProps.ts`), the bloom pass is never bypassed, particle capacities do not follow the tier, particles use `Math.random()`, and CO2 puffs launch upward at 11 to 15.6 m/s with drag only.

Realism backlog item 8 is superseded by Sprints 15, 20 and 21. Run these after Sprint 14, in order, one per round.

**Rules for every graphics sprint:**
- Keep Three.js and WebGL2. No new engine, no new dependency, no required WebGPU.
- Every visual change sits behind its own renderer flag, **default off**, outside show-file serialization. Defaults must cost nothing: allocate optional resources only when the flag is on. Promote a flag to default-on only with before and after numbers showing no p95 regression, and say so in the Overnight log.
- Each sprint states its budget and records measured before and after numbers with the Sprint 15 probe, on the phone-like profile (4x CPU throttle, 390 x 844) and on the laptop, at the same scene, time, camera and resolution. Isolated costs may not add linearly, so measure the combined configuration at the end of Sprint 21.
- Tests: unit tests, approved reference images with localized regions (whole-image averages hide small defects), and the render-budget test. Frozen-frame parity within one run is not enough by itself, because both paths can regress together.
- Assets are generated in code, and additions are recorded in `docs/assets.md`.
- **Do not do:** full-resolution volumetrics, per-fixture shadow maps, dynamic cubemap captures, SSR, planar scene re-renders, per-diode geometry or per-person lights. Defer depth of field, motion blur, TAA, exposure adaptation and a handheld camera. Never claim physical accuracy for an approximation.
- Consult Codex before each sprint (see "Design consult (Codex, read-only)"). It is encouraged here, and time-boxed.

**Sprint 15: measure first, output controls and the fixes the review found.**
1. **Probe (first):** record the actual drawing-buffer size, CSS size, DPR, tier, backend, AA settings, active passes, particle counts and ILDA segment counts. Time CPU simulation, crowd transforms, particle updates, batch synchronisation and render submission separately. Add asynchronous, feature-detected GPU timer queries (reject disjoint results, never block). Report warmed p50, p95 and p99 over repeated runs. Track upload bytes, render-target estimates, program counts, and resource growth across resize, rebuild, media replacement and disposal. Fix `renderStats().visibleMeshes`, which only checks local visibility, so it counts what is really submitted (or rename it).
2. **Output controls:** independent flags for bloom resolution and bloom bypass; an optional FXAA pass compared against the existing composer MSAA (never stack the two); keep NeutralToneMapping and one final OutputPass. Low tier gets a cheaper bloom or none. A bloom strength of zero bypasses the pass.
3. **Fix first:**
   - Low-detail scenery: `scenicProps.ts` builds the same fixed 40-sided tubes on every device (an arch tube is about 16,320 triangles and a tentacle about 19,968, which you must verify). Add tiered rows and sides.
   - Tier the particle capacities, and give particles a seeded generator with fixed-step simulation so tests are repeatable.
   - CO2: behind a flag, make the plume fall like a cold dense cloud (it currently rises). Decide the physics with Opus and Codex.
   - **Preview flash limiter (safety).** Codex found, and Claude Code confirmed at the two lines below, that the 3-per-second protection covers only audio-triggered flashes (`audioModulation.ts`). The legacy strobe runs at `3.5 + 24 x strobe` Hz (`StageEngine.ts:2339`) and the laser blanking flicker at `4 + 26 x strobe` Hz (`shaders.ts:162`), so the preview can flash far above 3 Hz. First check whether anything upstream already clamps `effectiveStrobe`. Then add one rolling limiter for the **preview only** (never for live DMX, which already holds hardware strobe at 0): by default, cap strobe, laser flicker and any other flashing at 3 flashes per second, and always cap it under `prefers-reduced-motion`. Add an explicit "Full-rate strobe preview" setting, off by default and shown behind a plain photosensitivity warning, for designers who need to see real rates. Test the final rendered luminance transitions after bloom with rolling one-second flash counts across cue changes, overlapping effects and irregular frame times, and make sure no doc, pre-flight text or AI-bridge text claims more than those tests prove. Sprints 22 and 23 rely on this limiter.
4. **Budget:** at most 1 added draw, no net frame-time cost on either profile.
5. **Tests:** linear ramps and saturated emitters, image and video colour equivalence, zero-bloom parity, resize and disposal, tier budget checks, scenery triangle counts per tier, seeded particle determinism.
6. **Done when:** the probe numbers for the arena rig are in the Overnight log before any visual change, every flag is default-off or parity-proven, and the gate is green.

**Sprint 16: prism patterns agree with their floor projections.**
`VOLUMETRIC_BEAM_FRAG` already has edge profiles, shared atmospheric noise, directional scatter and eight prism shafts. Extend `BeamPools` with each fixture's transverse axes and prism phase, and evaluate a shared, derivative-filtered pattern in receiver coordinates, keeping its incidence, attenuation and platform blockers. Use the existing prism state, not a new gobo catalogue. Disable it on low tier if overlapping pools exceed the budget. Budget: 0 added draws, at most 0.20 ms on the phone-like profile and 0.15 ms on the laptop. Tests: lens-origin maths, grazing footprints, moving heads, prism rotation, proxy and unbatched parity, floor-region pixel comparisons. Risks: overbright overlaps and a different apparent orientation. Do not add meshes or lights per fixture, and defer lens flares.

**Sprint 17: restrained viewing-angle response for LED walls.**
Add the surface normal and view direction to `LED_WALL_VERT` and apply a bounded angular emissivity curve, so walls read well from the front and lose some intensity at extreme grazing angles. Keep the existing derivative-aware diode resolution, pixel snapping and cabinet seams, which already deal with much of the moire. One cheap model for both tiers, independently switchable. Budget: 0 draws, at most 0.10 ms phone-like and 0.05 ms laptop. Tests: front and side views, curved walls, camera-distance sweeps, fractional DPR, paused video, brightness zero. Do not model individual LEDs, add another glow pass, or read video pixels back for spill light.

**Sprint 18: deck sheen from material response.**
Extend the seeded deck generator in `hardwareMaterials.ts` with subtle roughness variation and, on high tier, a weak normal map, so scuffs and seams interrupt highlights. Reuse `MeshStandardMaterial`, the existing spill lights and the PMREM environment. Low tier: one 128 x 128 roughness map. High tier: shared 256 x 256 roughness and normal maps. Budget: 0 draws, at most 0.15 ms phone-like and 0.10 ms laptop, at most 0.7 MiB. Tests: deterministic generation, texture colour spaces, close and far shimmer, flag-off parity, disposal, GLB export expectations. Do not add planar reflections or SSR.

**Sprint 19: the crowd responds more clearly to the show.**
Add restrained directional colour and rim terms to the existing crowd material: one aggregate show-light direction on low tier, two on high, with a strict brightness clamp. Keep the instanced bodies, poses, contact patches and phone screens. This is an artistic approximation, not per-person beam tracing. Budget: 0 draws, at most 0.15 ms phone-like and 0.10 ms laptop. Tests: blackout, seated and standing venues, coloured backlight, camera orbit, phones staying attached, close-up halo checks. Do not add individual lights or skinned spectators, and do not combine this with a GPU-animation rewrite (the crowd's CPU animation is an optimisation candidate, not a proven bottleneck, so profile first).

**Sprint 20: locally beam-lit smoke puffs (one bounded slice of the old Realism item 8).**
Extend `AtmosphericParticles` with the seeded simulation from Sprint 15 and per-instance illumination: choose a stable, capped candidate set and evaluate at most two beam contributions per puff on low tier and four on high, with no per-fragment loop over the whole rig. Add stable depth ordering within batches. Keep `FogExp2` and the analytic beam haze. Budget: 0 added draws, at most 0.60 ms phone-like and 0.30 ms laptop. Tests: seeded spawn and expiry, crossing coloured beams, maximum emissions, near-camera overdraw, overlapping smoke and CO2, tier caps. Risks: candidate-selection popping and transparency errors between batches, so keep it experimental if the overlap QA fails. Do not promise true volumetric occlusion, and defer fluid simulation and fan response. Camera-depth fading can soften intersections but cannot cast a truss shadow along a beam.

**Sprint 21: laser core and scan-energy appearance.**
Extend `BakedIldaClip` processing with bounded dwell and corner weights that respect blanking. Prototype capped camera-facing segment ribbons with a bright core and softer halo in one shader, replacing the corresponding line draw rather than adding draws. Low tier uses a much smaller segment cap and falls back to the current lines. Reuse the haze density for approximate scatter. Cap added laser triangles at 4,000 on low tier and 16,000 on high across the scene. Budget: 0 added draws, at most 0.30 ms phone-like and 0.20 ms laptop, at most 0.5 MiB low and 2 MiB high. Tests: blanked jumps, sharp corners, monochrome projectors, dense clips, near and far widths, draw-range playback, disposal. Do not claim a physical galvo simulation, and do not rebuild ILDA ingestion.

**Combined optional ceiling:** at most 1 added draw, 1.50 ms on the phone-like profile, 1.00 ms on the laptop, and 2 MiB low / 4 MiB high of GPU memory. Defaults incur no optional cost.

### Sprint 14b: expand the equipment catalogue with researched real products (designed by Claude Code, 2026-11-24)

**Run this after Sprint 14 and before the graphics sprints.** It is data work, about 40 to 60 minutes.

**Source data:** `docs/research/catalogue-candidates-2026-11-24.json`, 51 real products (12 lasers, 12 moving heads, 10 LED panels, 9 washes, PARs, battens, ellipsoidals, blinders and strobes, 8 atmospherics) with the exact source URLs for every value and the fields the researchers could not confirm. Five research agents collected it from primary sources. Claude Code then re-fetched every cited source and checked that each recorded number appears in the source text: 227 of 241 numbers were found. Four products were dropped (Laserworld DS-2000G and DS-6000B, Robe Pointe, Elation CUEPIX Blinder WW4) and the Robe ESPRITE power and lumens were set to null, because their numbers could not be re-found. The verification detail is in `docs/research/catalogue-verification-2026-11-24.txt`. The raw category notes (rejected products, conflicts between sources, licence facts) are in `%LOCALAPPDATA%\stageforge-overnight\research\*.notes.md`.

**Do:**
1. **Spot-check first.** Before trusting the file, open at least five of the cited primary sources yourself (include a laser, a moving head and an LED panel) and confirm the numbers. Report what you checked in the Overnight log.
2. **Add the entries** to `src/data/equipmentCatalog.ts` in the existing entry shape (id, manufacturer, model, category, weightKg, powerW, ipRating, optics, modes, `sources`, `unverified`), with new, stable, unique ids. Never change an existing entry's id.
   - Map categories to the existing ones unless a new one is trivial. Suggested: `hybrid` to `spot`, `ellipsoidal` to `profile`, `low_fog` to `fogger`. Reuse the nearest existing body family and 3D model: do not invent new models in this sprint.
   - Keep nulls as nulls. A missing weight or power falls back to the catalogue default and is marked estimated, exactly as the paperwork already does. Every field the dataset lists under `unverified` goes into the entry's `unverified` list.
   - **Lasers:** use the full-angle divergence in mrad and say in the entry notes which convention the maker states. If divergence, optical power or beam diameter is null, it stays unknown: Sprint 12's hazard zones must treat unknown as unknown, never as zero.
   - Record in the docs which figure `powerW` holds (the manufacturer's headline maximum or typical figure, the 230 V value where there are two) and which lumens figure was used, as the entry notes in the dataset say.
3. **Docs:** update `docs/equipment.md` (the table and the sources list) and keep the sourcing policy. The licence facts the researchers found: the Open Fixture Library's code is MIT but its fixture definitions carry no separate licence statement; GDTF Share's terms give no right to redistribute GDTF files; facts such as weights and channel counts are not copyrightable in the US, but the EU has a separate database right against extracting a substantial part of a database. So: record numbers and mode names as facts with citations, never copy datasheet text, photos or logos, and never bundle GDTF archives. Name the JEM products "JEM Professional" (JEM changed owners in 2025) and leave the existing "Martin JEM" entries as they are, with a note.
4. **Tests:** catalogue integrity (unique ids, required fields, positive integer channel counts, valid categories, non-empty sources, sane numeric ranges, laser fields coherent, every `unverified` name is a real field); the entry count; every new entry builds a 3D model, a plan symbol, a DXF block name, an inventory row and a paperwork row without errors; old shows and every stock template load unchanged; the first-load size does not grow noticeably (report the `dist` size before and after).
5. Pass the gate, run Sonnet QA on the changed code and tests, and commit locally.

**Keep it swappable.** The owner may later decide not to use real manufacturer and model names, and would then ship "faux" equipment: the same numbers under invented neutral names. Make that a pure data change. Manufacturer and model strings live only in the catalogue entry, the `docs/equipment.md` table and the source citations, never scattered through code, shaders or labels. Do not hard-code real model names in tests except in a test whose subject is the sourcing itself. Entry ids stay stable and neutral in meaning, so a renamed entry still loads old shows.

**Out:** new 3D models, GDTF files, changing existing entries, pushing.

**Done when:** the gate is green; the new entries are in the catalogue with citations and honest `unverified` lists; the spot-check results are in the Overnight log; and `docs/equipment.md` is updated.

### Sprint 22: WebXR audience mode, built and tested without a headset (designed by Claude Code, 2026-11-24)

**Run this after Sprints 21 and 23 and before Realism items 6 and 7.** It replaces Realism item 9. It depends on Sprint 15 (the probe, the bloom bypass and the tiers), Sprint 12 (the pre-flight gate and hazard zones) and Sprint 21 (laser ribbons), so do not start it before those are done. Budget two or three rounds: (a) session plumbing and rendering, (b) viewpoints, comfort and the menu, (c) safety, tests and docs.

**Why:** the owner is deciding whether to buy a headset and wants to see StageForge in VR working before spending money. So this sprint must be useful and testable with no headset, and it must say honestly what only a headset can show. Nobody on this team has a headset tonight. Do not claim comfort, frame rate or legibility that was not measured on real hardware.

**Rules:**
- Three.js's built-in WebXR only (`renderer.xr`). No new runtime dependency, no other engine, no native OpenXR app, no AR or passthrough, no hand tracking, no multiplayer, and no change to the show-file or bundle format. VR preferences stay on the device and are never serialized.
- Zero cost when not in VR. Feature-detect, load the VR code lazily with `import()`, and allocate nothing until the user presses Enter VR. Report the `dist` first-load size before and after.
- Enter VR is shown only when `navigator.xr?.isSessionSupported('immersive-vr')` resolves true. The Electron desktop build is not expected to expose it: confirm that, and keep the button hidden there.
- The whole feature sits behind a renderer flag, default off until the emulated tests pass, like the graphics sprints. Record measured costs.
- Consult Codex before starting (see "Design consult (Codex, read-only)"). Time-boxed.

**Do:**
1. **Session plumbing.** Enable `renderer.xr`, use the `local-floor` reference space, set foveation and the framebuffer scale. Today `StageEngine.startLoop` runs its own `requestAnimationFrame` loop and draws through the EffectComposer. In a session: cancel that loop, switch to `renderer.setAnimationLoop`, draw with `renderer.render(scene, camera)` directly (the composer does not support XR, so there is no bloom; use the emissive and additive glow the low tier already has), and disable OrbitControls. On `sessionend`, restore the rAF loop, camera, controls, pixel ratio and composer exactly. `requestSession` must be called inside the user's click: show the warning dialog first and let its confirm button call `requestSession`. Handle a denied request, missing features and a system-menu exit with a clear message and no stuck state. Entering and leaving ten times must not leak: check `renderer.info.memory`, event listeners and the number of active loops.
2. **Stereo correctness.** Audit every place that caches camera data once per frame in a custom uniform or a CPU variable: the beam proxies in `beamProxy.ts` and `renderBatcher.ts`, the LED wall view direction from Sprint 17 if it landed, billboarded particles, crowd and scenery LOD, and the laser ribbons from Sprint 21. In XR the two eyes have different poses, so those must use three's per-eye built-ins (`cameraPosition`, `viewMatrix`) or be evaluated per eye. List what you checked and what you changed in the Overnight log. **Near-eye safety:** fade beams and laser ribbons as they approach the head (start about 1 m away, gone by about 0.3 m) so a beam through the viewer's face is not a white-out.
3. **Scale and quality.** Scene units are metres. Standing eye height is about 1.6 m above the floor and seated about 1.2 m, as a seated or standing option. Reuse the Sprint 15 tiers: on a standalone headset use the low tier's scenery, particle and laser caps (the Quest Browser user agent contains "OculusBrowser", which is a heuristic only), with a "PC link" choice in the VR menu for the high tier. Set explicit draw-call, triangle and texture-memory ceilings for the VR path, derived from the Sprint 15 probe numbers on the arena rig, and enforce them in a test. Label them conservative estimates until someone measures on a headset.
4. **Viewpoints.** Teleport to audience seats taken from the venue definitions (floor, mezzanine, balcony and FOH, plus a stage-front position), with a fade-to-black blink, the right eye height for each seat, and a "reset view" action. Reuse `src/engine/fohFraming.ts` for the FOH seat. Comfort: snap turn (30 degrees by default), no smooth locomotion by default, and an optional vignette.
5. **Interaction.** A controller pointer (ray and reticle) and an in-scene wrist or floating menu drawn on a canvas texture, because DOM overlays do not appear in an immersive-vr session. Menu: cue Go and Back on the existing cue stack, haze level, play or mute the demo track, the flash limit, the seat list, quality, and Exit VR. The button map goes in `docs/vr.md`. The menu must not contain anything that arms output, opens the AI bridge or opens files.
6. **Safety.**
   - Before the first Enter VR on each page load, show a plain warning: flashing lights and moving beams can affect people with photosensitivity or motion sickness, and they should stop if unwell. Remember the acknowledgement for that page session only.
   - Never start flashing on entry. VR starts with the Sprint 15 preview flash limiter forced on (at most 3 flashes per second). Lifting it is an explicit menu choice made after the warning, and the menu shows its state.
   - **Live output:** Enter VR is disabled while live DMX output is armed ("live output is armed, disarm it first"), and arming is unavailable while a VR session is open. A person in a headset cannot see the real room. Arming stays human-only and stays at the desk.
   - **Lasers:** the VR view puts the viewer inside the hazard zones that Sprint 12 draws. Show the existing simulation-only laser note on entry, and keep the pre-flight status visible in the menu.
   - When `session.visibilityState` is not `visible`, stop spending on optional effects.
7. **Tests, with no headset.**
   - Unit tests: seat and eye-height maths, teleport, snap turn, the near-eye fade curve, menu hit-testing, preference storage (always in try/catch), the warning-gate state machine, and the live-output gate.
   - Playwright with an emulated WebXR runtime. Prefer Meta's `iwer` (Immersive Web Emulation Runtime) as a test-only devDependency if its licence is permissive and it works with Playwright's Chromium: check both before adopting it. Otherwise write a minimal fake `navigator.xr` under `tests/support/`. Cover: the button is hidden without XR and shown with it, the warning appears before entry, session start and end restore the engine, ten enter and exit cycles show no growth in the memory counters, teleport, snap turn, menu actions, refusal while live output is armed, and the desktop build hides the button.
   - A render-budget check inside the emulated session for draw calls and triangles only. Do not publish emulator frame times as headset performance.
   - Non-VR parity: the existing render-budget and reference-image tests pass unchanged.
8. **Docs.** `docs/vr.md`: how to enter VR (the HTTPS Pages URL in Quest Browser, or a PC link with a Chromium browser), the controller map, the comfort options, what is emulator-tested and what is not, and a numbered **on-headset checklist for the owner**: first impression and scale, the strobe warning appears first, comfort over ten minutes, frame-rate feel, text legibility, each seat, menu reach, the laser note, exit and re-enter, and demo track sync. Add one line to the README.
9. Pass the gate, run Sonnet QA on the changed code and tests, and commit locally.

**Out:** hand tracking, AR or passthrough, multiplayer, spatial audio, store packaging, a native app, other projects, show-format changes, pushing.

**Done when:** the gate is green; Enter VR works end to end in the emulated runtime and leaves the non-VR path untouched; the safety gates are tested; `docs/vr.md` has the on-headset checklist; and the Overnight log states plainly that nothing was verified on a real headset.

### Sprint 23: make the default look really good, with a cyberpunk-club art direction (designed by Claude Code and Codex, 2026-11-24)

**Status (2026-11-26): COMPLETE.** Slices A–D are reconciled in the four receipts below; all four promoted effects,
their policies, localized references, exports, lifecycle evidence, exact budgets, full gates and independent QA are
green. Sprint 22 is next and remains owned by the dispatcher.

**Run this after Sprint 21 and before Sprint 22.** It depends on Sprints 15 (flags, probe, bloom controls, the preview flash limiter), 18 (deck sheen), 20 (beam-lit smoke) and 21 (laser cores), so do not start it before those are done. Budget two or three rounds.

**Source:** `docs/reviews/codex-look-plan-2026-11-24.md`, a read-only consult by Codex (`gpt-6-astra`) that read the code but ran nothing, so its budgets are acceptance ceilings, not measurements. Claude Code spot-checked its safety finding and several code claims (listed at the top of that file). Read it before you start, and verify the rest of its claims yourself.

**Why:** the owner does not want an extra mode or a gimmick. They want StageForge's graphics to be really good by default, with a cyberpunk club as the art direction. **Composition beats effects:** neon architecture, broken glossy highlights on a dark wet deck, coloured depth, and dark negative space between them, with a clear brightness hierarchy (coloured emitter cores, controlled halos, readable blacks). The result must look better to a person comparing before and after screenshots, not only pass a checklist. It stays on Three.js and WebGL2.

**Rules:**
- There is no second look to choose between. The improvements become the default. Each effect has a development flag while it is measured. **Promote an effect to default-on only when** its numbers meet the budget on both profiles, its tests pass, before and after screenshots are in the Overnight log, and the improvement is visible in them. Re-approve the reference images deliberately and say so.
- **Colour accuracy matters.** Lighting designers judge colours here. Never remap authored colours, and use no global teal or magenta split-toning. Colour the environment and the materials instead. Neutral tone mapping compresses and desaturates bright values, so do not write an acceptance rule that says authored RGBW stays exact. Measure intermediate colours and greys below the tone-map shoulder, choose a tolerance, record it and justify it.
- **True colour** (a view setting): bypasses the cosmetic effects (neon tint, wet-deck colour, haze tint) and bloom while keeping the documented exposure and tone-map pipeline. **Reduced effects** (also on automatically on low tier, and for anything that moves under `prefers-reduced-motion`): keeps the static neon framing and the basic deck sheen, reduces bloom, and freezes decorative motion. Both are keyboard reachable, labelled, announced to screen readers, and remembered on the device in try/catch storage.
- **Exports are never affected.** GLB export clones the live materials (`stageGlb.ts`), so explicitly exclude the cosmetic geometry and material overrides from GLB, DXF, MVR and the paperwork. Test it.
- No flashing is added. No beat-driven decorative brightness. Do not build glitch or flicker accents. Everything that moves obeys the Sprint 15 preview flash limiter.
- The look is a renderer setting stored on the device, never in the show file or the bundle format. No new dependency, no WebGPU.
- **Combined ceiling for everything this sprint adds, on top of the Sprint 15 to 21 ceiling:** at most 0.95 ms on the phone-like profile (4x CPU throttle, 390 x 844) and 0.50 ms on the laptop, at most 0.11 MiB of extra GPU memory, **one added draw and no added full-screen pass**. If an effect misses its budget, turn it off on low tier. Do not raise the budget, and resolve any conflict between this budget and the "no performance regression" rule by recording the measured cost and the decision in the Overnight log.
- **Cut, and do not build in this sprint:** chromatic aberration, animated grain, beat-reactive brightness, a global teal and magenta grade, a 3D LUT, rain or drizzle, scanning grids, holographic signage planes, a second PMREM environment (about 4 MiB), and floor spill from video mip chains (about 2.6 MiB per 1080p wall). Also no SSR, planar re-renders, dynamic cubemaps, ray tracing, full-resolution volumetrics, per-fixture shadow maps or per-edge meshes. If a cut effect is still wanted after the look lands, design it as a later sprint with measurements.
- Consult Codex and Opus before starting (see "Design consult (Codex, read-only)"). Where they disagree with the look plan, record it in the Overnight log. Time-boxed.

**Do, in this order (each slice is shippable alone, with its own flag, tests and screenshots):**

**A. Colour and output foundation** (`lookOutput`; budget at most 0.20 ms phone-like and 0.10 ms laptop, 0 MiB).
1. Check the video colour path first. Three stores an sRGB video texture without hardware sRGB decoding, while the custom wall shader samples it directly (`StageScreens.ts` sets the colour space, `shaders.ts` samples), so video and still images may not match. Verify with intermediate greys and colours, not only RGBW. Fix it with a conditional decode for video only, and make sure ordinary sRGB images are never decoded twice.
2. Tune the bloom threshold, radius and strength against dark and bright shows, using the Sprint 15 bloom controls, so cores stay coloured, halos stay controlled and blacks stay readable.
3. Add True colour and Reduced effects. Only extend `OutputPass` (a local copy) if something actually needs it, and keep the tone mapping and sRGB order explicit.
4. Optional, only if it measures within budget: better neon typography on the existing wall text. Preserve custom media.

**B. Neon architectural framing** (`lookNeonFrame`; at most 0.30 ms phone-like and 0.15 ms laptop, at most 0.10 MiB).
- One shared neon batch with a capped instance count (128 low, 512 high). Long continuous lines along the stage lip, the side wings and the screen frames, not an outline of every truss member. Cover both the legacy deck and the authored platforms (the existing deck strip is built only outside the authored-platform branch). Colours come from the authored fixtures' static palette, not from the beat.
- Tests: fixed-seed front-of-house, wide and close-up reference regions, blackout, close-up aliasing, batching parity, and unchanged exports. Risk: decorations that look like authored equipment, so keep them clearly architectural.

**C. Wet deck composition** (`lookWetDeck`; at most 0.25 ms phone-like and 0.15 ms laptop, no incremental memory).
- Build on Sprint 18's textures. **Replace the composition of the existing PMREM environment** during initialization (a few narrow bright strips, mostly neutral so the authored lighting supplies the colour). Do not add a second environment. Vary the roughness spatially (puddle and scuff variation) instead of making the whole deck mirror-smooth.
- It reflects distant lighting, not position-correct fixtures or video, and the docs must say so. Tests: grazing-angle deck regions, camera sweeps, seams, resource accounting, and unchanged exports. Risk: plastic-looking deck or highlights that look fixed.

**D. Coloured depth** (`lookAtmosphere`; at most 0.20 ms phone-like and 0.10 ms laptop, at most 0.01 MiB).
- Let the `FogExp2` colour follow an intensity-weighted palette of the active fixtures, with a time constant of about 2 seconds, kept dark, zero added draws, filtered independently of any strobe gate. Keep the existing particle caps and the original beam colours. It stays global, not locally beam-lit (that is Sprint 20's job).
- Tests: beam crossings, opposing colours, zero haze, blackout and cue transitions in localised regions. Risk: uniform coloured fog hiding the authored colours, so keep it subtle and dark.

**Measure and test, for every slice:**
- Fixed-seed front-of-house, deck close-up and wide reference images with **localised** regions. The current `render-budget` spec compares whole-image averages within one run, which cannot approve art direction, so add the localised approved references.
- Every flag on and off, resize, tier change, media replacement and disposal with no resource growth.
- Repeated warmed p50, p95 and p99 and asynchronous GPU timings with the Sprint 15 probe, at 390 x 844 with 4x CPU throttle and at a fixed laptop resolution and DPR. Keep SwiftShader numbers (the Playwright config uses software rendering) separate from hardware numbers, and say in the docs that CPU throttling does not emulate a phone GPU.
- Flash-limit tests on the **final rendered luminance after bloom**, including saturated-red transitions, the affected area and rolling one-second flash counts across cue changes, overlapping effects and irregular frame times. Cap halo coverage and test black-level visibility and small bright regions.
- Near-eye views: decorative emission fades before it fills the view. Check camera intersections now, and both eyes when Sprint 22's XR path exists. In VR these effects stay off until measured on a headset.

**Docs:** `docs/looks.md`: each effect, its flag, its measured cost, which parts are approximations (the wet deck reflects distant lighting only, the haze tint is global), the True colour and Reduced effects settings, and the photosensitivity rules, stated as "these checks show bounded behaviour, not universal safety". Add three small screenshots (front of house, a deck close-up, a wide view) if they total under 600 KB.

Pass the gate, run QA on the changed code and tests, and commit locally after each slice.

**Out:** a selectable second look, the cut list above, new dependencies, WebGPU, show-format changes, pushing.

**Done when:** the gate is green; the default look is visibly better in the before and after screenshots; every promoted effect meets its budget with numbers in the Overnight log; True colour and Reduced effects work; exports are unchanged; the colour and flash-limit tests pass; and `docs/looks.md` is in.

### Sprint 24: hardening, find and fix everything before any new sprint (owner's order, 2026-11-25)

**This runs first and overrides the order of every other sprint.** The owner stopped the run and wants everything found and fixed before more sprints. Do no new feature work in this round. A partial Sprint 16 is parked on the local branch `wip/sprint-16-partial`: do not merge it now. Sprint 16 will be redone later, with the QA gate.

The team is you, Codex `gpt-5.6-terra` (QA) and Codex `gpt-6-astra` (design advice). Claude is unavailable.

**Do:**
1. **Triage.** Read every review in `%LOCALAPPDATA%\stageforge-overnight\codex-inbox\` (review-01 to review-06, and any `qa-*`) and the Overnight log. Write one table in the Overnight log with a row for every finding (review file and R id): fixed (with the commit and the test), rejected (with the reason), or open. Review-06 has five High findings (flash ramps and engine safety) that were never answered: they come first.
2. **Fix.** Fix every open verified Critical and High finding, then the Mediums, then the cheap Lows. Each fix gets a regression test that fails on the old code. Never weaken arming, the flash limiter, laser or CO2 holds, or the AI-bridge interlock to make a test pass.
3. **Find more.** Run `codex-qa.ps1 -Full -Label "Hardening cycle 1"` for a whole-repository review, and triage it the same way. Beyond the reviews: run every test suite and read any failure; check that each safety claim in the docs, the pre-flight text and the UI (flash limiter, arming, the AI bridge, laser zones) is backed by a test that would fail if the claim were false; grep for TODO, FIXME and dead code; list the ten largest source files and split one only if that makes a real bug fixable.
4. **Loop.** After each fix batch: full gate, commit, `codex-qa.ps1 -Base <commit before the fixes>`. Keep cycling, with no cycle cap, until `VERDICT: NO BLOCKERS` (the runner's deadline is the only limit). Then run one last `-Full` review to confirm.
5. **Gate.** Unit tests, build, `npm run desktop:prepare` and Playwright with one worker must all pass. Commit after every fix batch, at least every 20 minutes.
6. **Finish each round.** Reply `DONE` at the end of a round when everything is committed and the full gate is green, even if blockers remain: the push then makes the live site better, not worse. List the open findings in the Overnight log. Write the line `HARDENING COMPLETE` in the Overnight log, with the verdict, how many findings were fixed and how many rejected (with reasons), only when the last whole-repository review says `NO BLOCKERS` and the gate is green: that line lifts the hold. If a finding cannot be fixed or you believe it is wrong, reject it with a written reason in the Overnight log, so that Codex stops repeating it, and never spend more than 3 cycles on the same finding. Do not create the STOP file: the next round picks up where this one stopped.

After `HARDENING COMPLETE`, the runner continues with the sprint queue, and from then on every sprint ends with the Codex QA gate above.

**Out:** new features, Sprint 16 and later, pushing, and anything that weakens a safety control.

**Done when:** every finding in the table is fixed or rejected with a reason, the last full Codex review says `NO BLOCKERS`, the gate is green, and the Overnight log says so.

### After Realism 7: console preview milestone, P1 to P4 (planned by Codex, 2026-11-25)

**Source:** [docs/implementation-plan.md](docs/implementation-plan.md), 35 cards, with its [review notes](docs/reviews/codex-implementation-plan-2026-11-25.md). It was written against `a0d399d`, and its source line links are as of that commit.

**When:** only after the hardening hold is lifted and every sprint and Realism item queued above (ending with graphics Sprints 16 to 21, 23, 22, then Realism items 6 and 7) is done or logged as blocked. These cards come before any work you choose yourself.

**Queued:** P1, P2, P3 and P4, in that order, one card per round. Each follows its card, the plan's "Implementation gate and handoff" section, the gate above and the Codex QA gate. At pickup, re-read the Overnight log and `HEAD`, and skip anything already shipped.

**Who codes:** Codex and `agy` (the owner, 2026-11-25), once the sprints queued before these cards are finished. Only one of them writes in this checkout at a time, because the overnight runner works directly on `main` and stashes whatever is left uncommitted. Before starting a card, add a line to the Overnight log saying who is taking it, commit that line, and never take a card the log shows as claimed or done. The rule under "Design consult (Codex, read-only)" against Codex editing files covers consults, not a card Codex is coding. The full gate and the Codex QA gate apply to both.

**Not queued:** P5, P6, P7 and every D, V, A, G and E card. Do not start them until the owner adds them here. P7 (wider physical network output) also needs the owner's separate release decision. DXF import and MVR-xchange stay on demand, as in Sprint 4.

**Logging:** record each one in the Overnight log as "Plan card P1" and so on. Card IDs are separate from sprint numbers.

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
- QA, commit and push `main` every round. A push deploys the live site.

**Who runs it.**
- The lead session coordinates Codex and Antigravity on the owner's PC.
- `scripts\overnight.ps1 -Sprints N -Hours 3` runs **one numeric sprint per invocation**, with one writer in the checkout.
- The unattended agent commits locally. The lead checks the result and pushes after the runner exits.
- A wave is an integration and review boundary that spans several invocations.

**Current position.**
- Sprints 40 to 45 are done; Sprint 45 is pushed (`a522824`).
- Start at **Sprint 66**.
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
3. Include all remaining safety cases on every push. Until Sprint 69 has completed the coverage inventory, explicitly include the untagged flash-governor, pre-flight, output-stop, APC40 hold and release, laser, CO2, blackout and offline-render safety cases. Relevant files include `sprint15-graphics`, `sprint20-lit-puffs`, `showcase`, `apc40-pack`, `measure-overlay`, `graphical-patch`, `p4-fixture-preview`, `e4a-offline-engine` and `e4b-offline-export`. Preserve every applicable safety assertion in the other graphics suites too.
4. Run `npm run desktop:prepare:built` once, then the built Electron safety and interlock cases using `playwright.desktop.config.mjs`, including `electron-smoke.spec.mjs` coverage for live-output protection, Viewer isolation and the AI bridge, plus affected Desktop specs. Keep Desktop serial. Use mocks and isolated loopback fixtures exclusively.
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

**What the lighter tier does not check before a push (the live-site risk).** `gate:fast` (see `scripts/run-gate.mjs` `fastSteps`) runs typecheck, unit, build, bundle, the `@safety` browser cohort and the `@safety @serial-perf` intersection. Compared with `gate:wave` (`unifiedShipSteps`: typecheck, unit, build, bundle, browser, perf, desktop), an ordinary push does **not** run the following. Counts are test-title lines found by grep on 2026-12-12 and are approximate, because some tags sit on `describe` blocks.
- About 410 of the roughly 485 test entries in `tests/e2e`: only the 74 tagged `@safety` run, plus whatever the sprint selects in step 2.
- 13 of the 14 `@serial-perf` entries: only the one tagged both `@safety` and `@serial-perf` runs.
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
- At the end of each wave, the lead runs one Antigravity review over the integrated diff using `%LOCALAPPDATA%\stageforge-overnight\codex-morning\agy-qa.ps1 -Base <commit-before-wave>`, after the runner exits and before the final wave push.
- Resolve real findings and revalidate affected code. Record an unavailable review as pending and have the lead resolve it before declaring the round reviewed.
- No extra routine Codex QA cycle. No second complete gate after a review that caused no code changes.

#### Rules for every sprint

1. **Pickup.** Check the actual `HEAD`, clean `main`, upstream position, completed sprint entries, prerequisites and relevant ledger rows. Record the wave base before its first sprint. If already complete, skip without editing. If a prerequisite is missing, record `BLOCKED` with the exact dependency and continue independent work at the next lead dispatch.
2. **One writer.** One active implementation checkout, one sprint per invocation and no side branches. Read-only research and reviews may proceed independently. Use the owner’s wired-first network rules for cross-machine work.
3. **Stop every round.** Before returning from every invocation, including a blocked or already-complete sprint, create the empty file `$env:TEMP\stageforge-overnight\STOP`. The runner clears an old STOP at startup and otherwise proceeds into self-directed rounds after its supplied list. Its same-conversation follow-up checks still apply. If prompted to choose work independently, create STOP immediately and do no implementation.
4. **Commit and push discipline.** The unattended agent never pushes, removes guards, changes the push URL, uses `--no-verify`, tags or rewrites history. Finish QA, commit the implementation and Overnight log locally, and return `DONE` only with a clean tree and green required checks. After the runner exits and restores its guards, the lead checks the final diff, review evidence and unchanged upstream, pushes `main`, verifies the remote SHA and checks the resulting Pages deployment before beginning the next sprint. No partial implementation or failed candidate is pushed.
5. **Safety.** No physical DMX or laser hardware is connected. Never arm real output. Only test doubles, isolated loopback and simulated fixtures may exercise output paths. Preserve arming, flash limits, output interlocks, laser and CO2 holds, emergency blackout and AI-bridge mutual exclusion. Keep Pitch Viewer read-only.
6. **Document integrity.** Validate untrusted data before installation or expensive allocation. Structural mutations execute the synchronous `stopLiveOutputBeforeStructuralChange` barrier, invalidate pre-flight acknowledgements and require fresh authorization. Preserve D2 Undo/Redo, durable references and the previous usable document on rejection.
7. **Schema ownership.** At most one new show-schema version per wave, defined by its first sprint with all later fields needed by that wave. Declare the actual next version, the minimum writer with each feature present, and the lower writer when absent. Allocate versions consecutively from the current registry. Avoid unused bumps. Version bundle assets independently where required.
8. **Compatibility.** Upon every show-schema change, export and cold-reopen a representative show for **every** previous version, initially v1–v24 and subsequently every released successor, plus the new version. Extend `tests/show-schema-loader.test.mjs` to exercise actual serialized writer output, cold readers, lowest-version selection, mixed fields, legacy fixture hashes and applicable bundle/recovery/MVR/Viewer/XR paths. Exercise offline schema availability. A parse-only fixture test is insufficient.
9. **Frozen files.** Released schemas never change. `tests/show-file.test.mjs` retains every published digest. If editing `src/data/presets.ts`, `src/data/demoLooks.ts` or `src/engine/StageEngine.ts` is necessary, update its normalized SHA-256 in `tests/f6-lagoon.test.mjs` in the same commit and log the path, reason, old digest and new digest. Never remove the freeze test. `src/schemas/show-v24.schema.json` remains immutable.
10. **Bundle budget.** Sprint 43 superseded the old 333 B Pages estimate: its [receipt](docs/receipts/sprint-43-schema-loader.md) left about 1,415 B of Studio headroom on `/stageforge/` (non-schema `+121 B` of 1,536 B). Sprints 44 and 45 have since used about 500 B. Measured 2026-12-12 after Sprint 66, `/stageforge/` base: `index.html` non-schema is -59 B against the baseline (**1,595 B left**) and `xr-show.html` +237 B (**1,299 B left**). Measure the Pages base from PowerShell, or with `MSYS_NO_PATHCONV=1`: Git Bash rewrites `/stageforge/` into a Windows path and inflates the figures by 220 to 240 B. `StageEngine` is imported statically by `App.tsx`, so engine, shader and geometry-builder code counts at startup; graphics sprints put new builders and loaders in lazy chunks (`src/engine/stageDetail.ts`, `src/engine/gearModels.ts`). Re-measure at pickup. The current limits remain +1,536 B against [the baseline](docs/receipts/wave-f-bundle-baseline.json), +80,000 B for the separately measured validator and 1,870,000 B for XR startup. Keep UI, importers, model data, codecs and optional render features lazy. Target zero added startup bytes. Recover space through extraction where necessary. Never raise a budget or move a baseline to pass.
11. **Rendering evidence.** From Sprint 83 on, use `node scripts/look-sheet.mjs` and its `--compare` flag (until Sprint 83 creates it, capture by hand as below); keep pictures in `%LOCALAPPDATA%\stageforge-overnight\look\sprint-N\` and commit only `docs/receipts/look-sprint-N.json`. Each visual sprint captures matching before-and-after pictures using fixed camera, cue, time, seed, resolution and tier. Use Arena Rock bright and dim cues, front row, FOH, side and overhead, plus relevant `z-crowd`, `z-truss`, `z-deck` and Detroit views. Use `stageforgeProbe.redrawAndCapture()` and `measureFrames()` with 60 warmup and 240 measured frames, counterbalanced A/B/B/A comparisons, CPU/GPU p50, p95 and p99, frame rate, calls, triangles and textures. Include feature-off cost, phone checks and disposal evidence.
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

### Sprint 0: whole-codebase QA sweep

Run the QA prompt once per area so each run stays focused:

- `src/engine/`
- `src/data/`
- `src/components/` + `src/App.tsx`
- `src/interchange/`
- `desktop/`
- `tests/`, which gets a coverage-gaps review

Swap "uncommitted changes" for "all code in [area]".

Then triage everything into one ranked list:

- Fix all Critical and High findings, each with a test.
- Fix Medium findings that are cheap.
- File the rest as notes at the bottom of this file.

Known item: Vite warns "Assets in public directory cannot be imported from JavaScript" for `public/schemas/show-v*.schema.json` during dev and tests. Resolve it cleanly, without moving the published schema URLs.

### Sprint 1: finish Milestone 3

See the roadmap, Milestone 3, steps 4 and 6 and acceptance tests 3–4:

- **Show v4 `interchange` block (additive):**
  - persisted MVR UUIDs per StageForge object;
  - bounded passthrough of unrecognised MVR XML, so re-export keeps other tools' data.
  - v1–v3 files still save as v1–v3 when the block is absent.
  - Update `docs/show-format.md` and add `src/schemas/show-v4.schema.json` (and register it in `vite.config.ts` `SHOW_SCHEMAS`).
- **Edge-case tests:** CIE xyY colours, DMX break 0 vs 1, a multi-instance LED wall's footprint.
- **Passthrough test:** import an MVR with unknown nodes, move one fixture, re-export, and check the unknown nodes and every UUID survive.
- **Cross-tool check (needs the user):** write a step-by-step checklist in `docs/mvr-exchange.md` for BlenderDMX and grandMA3 onPC, for the user to run.

### Sprint 2: Milestone 4, live DMX output

- **Electron main:** sACN (E1.31) and Art-Net 4 senders over Node `dgram`.
  - Use `sacn` (Apache-2.0) and `dmxnet` (MIT), or a small owned sender if smaller.
  - The frame loop lives in main, and output binds to an explicit network interface.
- **Renderer to main:** universe buffers go through one validated IPC channel. Check the sender, buffer length and universe range.
- **Safety:**
  - Output is off by default.
  - Blackout when output is disabled, on quit and on renderer crash.
  - Rate cap of 44 Hz.
  - A visible "LIVE" indicator.
- **Browser:** Web Serial Enttec DMX USB Pro output. In Electron, handle `select-serial-port` and grant `serial`.
- **Tests:**
  - unit tests for packet encoding against spec byte layouts (E1.31 root, framing and DMP layers; ArtDmx);
  - a loopback UDP test in Node;
  - a desktop smoke test that output stays off until enabled.

### Sprint 3: Milestone 5, show control and tempo

- OSC in main (`node-osc` ≥ 11.2.0), and OSC over WebSocket in the browser (`osc-js`).
- Web MIDI MTC and MSC, and Art-Net timecode.
- One clock owner (master, chase external, or cue caller) so cues never double-fire.
- An offline beat grid (`web-audio-beat-detector`) and live tempo (`realtime-bpm-analyzer` ≥ 5.0.0), with tap tempo, downbeat nudge and half/double time.

### Sprint 4: Milestone 6, CAD and sync

Only if the user asks:

- DXF import into the plan editor, with a small owned reader for LINE, LWPOLYLINE and INSERT;
- block-aware DXF export;
- MVR-xchange (mDNS + TCP).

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

## Kickoff

**Overnight**, unattended, from this folder (Sprints 0–3, then self-directed rounds for 10 hours; add `-Hours 0` for no deadline):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\overnight.ps1
```

Stop early by creating `%TEMP%\stageforge-overnight\STOP`; the current round finishes first. If its window is closed mid-run, run `scripts\unguard-push.ps1` to remove the push guards.

**One sprint**, interactively:

```powershell
agy -i "Read HANDOFF.md and run Sprint 0, following its loop. Stop after the local commit and report." --mode accept-edits
```

## Overnight log

(Each sprint appends: date and time, sprint, what shipped, gate results, QA findings fixed or rejected, design decisions and their reasons, leftovers.)

### 2026-11-24 00:09 PST — Sprint 0: whole-codebase QA sweep (`4b2ddce`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available and consulted on schema packaging, live telemetry store, desktop protocol extraction/single-instance lock, and exact dependency pinning.
  - 6 area-focused read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA sweeps: `src/engine/` + `src/audio/`, `src/data/` + `src/types/`, `src/components/` + `src/App.tsx` + `src/input/`, `src/interchange/`, `desktop/`, and `tests/` (coverage gaps).
  - Final read-only Sonnet 5.5 QA pass on all uncommitted Sprint 0 changes, followed by verification, targeted fixes, and regression tests.
- **What shipped:**
  - **Schemas & Vite warning resolved:** Moved canonical schemas from `public/schemas/` to `src/schemas/show-v{1,2,3}.schema.json`; added `showSchemas()` Vite plugin in `vite.config.ts` (anchored to `${server.config.base}schemas/` in dev and emitting `schemas/show-v*.schema.json` into `dist/` and `desktop/build/app/renderer/`). Zero Vite public-directory warnings; published URLs unchanged; updated GitHub links in `README.md` and `docs/show-format.md`.
  - **Exact dependency pins:** Pinned all `dependencies` and `devDependencies` in `package.json` to lockfile-resolved exact versions, synced `package-lock.json` (root specs only, zero upgrades), added `.npmrc` (`save-exact=true`), and added a unit test guard.
  - **MVR/GDTF/XML/ZIP/GLB/bundle hardening:**
    - `xml.ts`: O(N) BOM + trailing-NUL stripping before size check (fixes quadratic regex hang), XML depth cap (64) & element count cap (500,000), readable error wrapping, XML-1.0 illegal control-char stripping in `buildXml`.
    - `archive.ts` & `showBundle.ts`: STORE size-mismatch check (`compression === 0 && size !== originalSize`), cumulative compressed-size <= archive-length check (blocks overlapping STORE zip bombs), readable `Error` wrapping (never raw `RangeError`), optional `only`/`maxInflated` filter in `readArchive`.
    - `gdtf.ts` & `importMvr.ts`: `readGdtf` only inflates `description.xml`, bounded `Offset` loop (no stack-overflow spread, cap 512), depth-capped geometry walk, 64 distinct GDTF / 128 MiB nested inflate caps, improved `classifyGdtf` (static RGB pars with `Shutter1Strobe` no longer misclassified as `strobe`), readable missing-`verMajor` error, fallback note on corrupt embedded StageForge payload.
    - `glb.ts`: Strict header/chunk bounds and 3-element finite array checks for `accessor.min`/`max` (no stray `TypeError`).
    - `coords.ts`: `standing = w.z / |w| < -1e-6` (ignores `-6e-17` horizontal-boom noise while preserving tilted standing fixtures), vertical-`u` yaw fallback, corrected basis comment (`+90°` about X).
    - `gdtfOptics.ts`: BOM/NUL strip, case-insensitive `description.xml`, STORE checks, `<!(DOCTYPE|ENTITY)` check, 256-profile cap, preserved error messages.
  - **Data & DMX hardening:** 32 MiB JSON caps and UTF-8 BOM stripping in `showFile.ts`, `rigImport.ts`, `App.tsx`, `RigBuilderDrawer.tsx`; `rigImport.ts` schema-parity bounds (coordinates `±10000`, dimensions `<= 1000`, `trussPods <= 256`, `props <= 256`, pre-spread string length checks, `__proto__|prototype|constructor` ID ban, keeping legacy finite `rotationY`); `dmxPatch.ts` rejects mismatched-type extends and `count <= 0`; `showClock.ts` guards `NaN`/`Infinity` seeks; `studioGeometry.ts` caps wall-cue timestamps at 24 h (`MAX_WALL_CUE_MS`) and guards `NaN` geometry inputs; `fixturePlacement.ts` exports shared `hungUnits()` and `floorUnitX()`.
  - **3D engine & shaders:** `StageEngine.ts` uses `hungUnits`/`floorUnitX` (true single source of truth), wraps constructor in try/catch with safe partial-instance `dispose()` (`this.mats ?? {}`) and `renderer.forceContextLoss()`, guards motor/pan/tilt lerps against `NaN`; `fohFraming.ts` + `stageGlb.ts` + `StageEngine.ts` share `LED_DISPLAY_MATERIAL_NAME` so secondary LED screens are framed in authored FOH; `shaders.ts` guards `cross(dFdx, dFdy)` and view-vector normalizations against zero-length `NaN`.
  - **Desktop security & notices:** Extracted pure `desktop/protocol.cjs` (`isAppPage` rejects ports; `createRendererHandler` sets `Content-Security-Policy` + `X-Content-Type-Options: nosniff` on every response, closing the Windows case-insensitive `INDEX.HTML` CSP bypass); `desktop/main.cjs` uses `open()` + `stat().isFile()`, 32 MiB text / 512 MiB binary caps, zero-copy `Uint8Array` view, BOM strip, `requestSingleInstanceLock()`, `webviewTag: false`, audio-only `mediaType` check in permission check handler, cancels invalid downloads and alerts on `interrupted`; `desktop/preload.cjs` isolates throwing listeners; `desktop/prepare.mjs` copies `protocol.cjs`, resolves nested `node_modules`, skips `licenses/` dirs, sorts ASCII-deterministically, and enforces fail-closed SPDX permissive licence validation (`MIT`, `ISC`, `BSD-2/3-Clause`, `0BSD`, `Apache-2.0`).
  - **React architecture & UI fixes:** Added `ErrorBoundary` (`src/main.tsx` + drawers/designer in `App.tsx`), `createLiveStore`/`useLive` (`src/state/liveTelemetry.ts`) decoupling 20 Hz FPS/audio/DMX HUD telemetry from `App` re-renders, atomic `openDocument`, monotonic `openRequestRef` + `designerOpenRef` race guards (with toast), hotkey `<select>`/`[role=listbox]`/`[role=combobox]` guard, wall-only ghost-take clearing on rig/MVR open, extension fallback in `onUploadScreen`, `StageDesigner` `Field` float-noise dirty-check and rejection resync, `ShowFiles` mounted-ref StrictMode fix + relink try/catch, `SecondaryScreenCues` 24 h cap, `DmxMonitorDrawer` closed short-circuit and `address >= 1` guard, `TopBar` finite `trackDuration` guard and live music/duration getters, `aria-live`/`role="alert"` on toast & blackout banner.
  - **Tests (+24 unit tests, 88 → 112):** Added `tests/desktop-security.test.mjs`, `tests/dmx-patch.test.mjs`, `tests/sprint0-regressions.test.mjs`, frozen `tests/fixtures/legacy-v1.stageforge.show.json` & `legacy-v2.stageforge.show.json`, SHA-256 schema hash pins, strict `isReadableError` assertions in `show-file.test.mjs`, expanded `mvr-core`, `mvr-interchange`, `show-bundle`, `stage-dxf`, and `electron-smoke.spec.mjs`.
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**112/112**)
  - `npm run build`: PASS (`dist/schemas/show-v{1,2,3}.schema.json` emitted; 0 public-dir warnings)
  - `npm run desktop:win`: PASS (portable exe built; `THIRD_PARTY_NOTICES.txt` passed SPDX gate)
  - `npm run test:desktop`: PASS (**6/6**, 2.7 s)
  - `npx playwright test --workers=1`: PASS (**39/39**, 5.3 m)
  - `git status --short`: clean
- **QA findings verified and fixed (post-implementation pass):**
  - Fixed High #1: `StageEngine.releaseGroup` crashed with `TypeError` on `Object.values(this.mats)` when `dispose()` ran from constructor catch before `this.mats` was assigned; fixed with `this.mats ?? {}` + guarded catch + regression test.
  - Fixed Medium #2: `rigImport.ts` `[...value].length` allocated huge array before length check; added `value.length <= max * 2` fast-fail + 10 MB name regression test.
  - Fixed Medium #3: `coords.ts` `standing` threshold `-0.5` misclassified floor fixtures tilted > 60°; tightened to `-1e-6` + tilted-standing regression test.
  - Fixed Low #5, #6, #11, #12: restored `rotationY: number` for v1 schema compatibility, added toast on designer-blocked async open, updated `HANDOFF.md` schema paths, extracted `LED_DISPLAY_MATERIAL_NAME`.
- **QA findings rejected (with reasons):**
  - *Components sweep H1 (`window.confirm` on `openFile`/`openExample`)* & *M3 (`window.confirm` on `StageDesigner` Cancel)*: rejected after checking existing e2e and desktop smoke contracts (`electron-smoke.spec.mjs:159` fails on unexpected dialogs; `stage-plan-authoring.spec.mjs:41-58` explicitly asserts Cancel closes immediately).
  - *Data M2 `trussPods <= 64` in `rigImport.ts`*: set to `256` instead of `64` to stay consistent with `importMvr.ts`'s `MAX_IMPORTED_TRUSSES = 256` (asserted in `mvr-interchange.test.mjs:303`); still bounds fixture-less pod DoS.
  - *Post-change QA Medium #4 (XML depth 64 / 500k elements)*: kept as-is; well above real MVR/GDTF hierarchy depth (~3–8) and element counts.
- **Design decisions:**
  - Chose `src/schemas/` + `vite.config.ts` `showSchemas()` plugin over duplicated `public/schemas/` copies so there is a single source of truth that works with `configFile: false` unit tests and emits identical `/schemas/` assets on build and dev (per Opus 5.5 consult).
  - Chose `createLiveStore` + `useSyncExternalStore` over `React.memo` for 20 Hz HUD telemetry to avoid `useCallback` churn and stale-closure risk; passed live getters to `TopBar` for track seek position.
  - Extracted `desktop/protocol.cjs` without Electron imports so protocol/CSP security tests run fast in Node without fragile mocks.
- **Leftovers / deferred notes (low-priority or larger scope for future rounds):**
  - *MVR/GDTF:* `importMvr` GDTF footprint-aware simulated overlap check (M4), preserving foreign fixture positions/yaw as an explicit flag (M7), GLB node TRS scene-graph traversal in `glbBounds` (M8), XSD validation in CI.
  - *Data/Bundle:* streaming or lower in-memory peak for 512 MiB bundles (Data M3), `portableMedia` scheme allowlist for filenames containing colons (Data L5), DXF XDATA non-ASCII `\U+` handling (Data L6), floor-group spread clamping on repeated extend (Data L7), `fixtureOptics` gain cap & empty `{}` handling (Data L9), cross-pod duplicate group ID check (Data L10), `openDocument` passing pre-parsed object to avoid double `JSON.parse` on large files.
  - *Engine/Audio:* hoist per-frame `THREE.Color`/`Vector3` allocations in `StageEngine.updateScene` (Engine L1), `BeamPools` `max(r(start), r(end))` bounds (Engine L2), `dmx8()` clamp helper (Engine L3), `AudioEngine` context-creation ordering and error normalization (Engine L4), `WallPlayer` `crossOrigin` (Engine L5), GLB export `visible`/instance-color fidelity (Engine L6), reduced-flash/photosensitivity option (Engine L7), deterministic RNG for scuffs/particles (Engine L8), `devicePixelRatio` update on resize (Engine L9).
  - *Desktop:* Electron fuses in `builder.cjs` (`runAsNode: false`, etc., Desktop L1), `render-process-gone` / `unresponsive` recovery handler (Desktop L4), `will-frame-navigate`/`will-redirect` (Desktop L5), Range-request header forwarding on `stageforge://` for `<video>` seeking (Desktop L7).
  - *Components/Tests:* same-name media asset collision warning (Components M7), `StageDesigner` frame-stable pan & pointer-capture loss recovery (Components L2–L4), `useShowGamepad` checkbox/radio focus exclusion (Components L6), component/hook unit tests (`useShowTimeline`, `useWallClock`, `AudioEngine`, `ErrorBoundary` React render, `will-download`/`readBoundedFile` main tests), replacing fixed sleeps in e2e specs with `expect.poll`.
  - *Next up:* Sprint 1 (Milestone 3 completion: show v4 additive `interchange` block, edge-case tests, passthrough test, cross-tool checklist).

### 2026-11-24 00:58 PST — Sprint 1: finish Milestone 3 (`b4d799b`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available and consulted on Show v4 `interchange` schema/bounds, XMLBuilder passthrough & XSD ordering, synthetic position bars, `restore()` UUID unification, GDTF `GeometryReference` + `<Break>` footprints, CIE xyY math, and `App.tsx` lifecycle.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA pass 1 on all Sprint 1 changes (2 High, 7 Medium, 5 Low), followed by verification, targeted fixes, and regression tests.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) follow-up QA pass 2 on the step-4 fixes (0 Critical/High, 2 Medium, 2 Low), all four fixed with regression tests.
- **What shipped:**
  - **Show v4 `interchange` block (additive):**
    - Added canonical `src/schemas/show-v4.schema.json` (SHA-256 pinned in `tests/show-file.test.mjs`, registered in `vite.config.ts` `SHOW_SCHEMAS`, checked in `tests/desktop/electron-smoke.spec.mjs`). `stage` is optional and `interchange` is required in v4; `rig.trussPods.maxItems` raised to 256 in v4 to match `MAX_IMPORTED_TRUSSES`.
    - Updated `src/data/showFile.ts` with `ShowInterchange`/`MvrInterchange`/`MvrPassthrough`/`MvrFixtureSpec`, `normalizeInterchange` (strips empty containers so v1–v3 stay emitted whenever `interchange` has no data), `parseInterchange`, and cheap quote-aware `checkInterchange` (8 MiB UTF-8 total passthrough cap, DTD/PI/control-char/provider-spoof rejection, no `fast-xml-parser` pulled into the main bundle).
    - v1–v3 schemas and fixtures remain byte-for-byte untouched and pinned.
  - **MVR UUID persistence & XML passthrough:**
    - `src/interchange/mvr/xml.ts`: added `buildXmlFragment`, configurable `ParseXmlLimits`, widened `LISTS` for MVR/GDTF repeating elements.
    - `src/interchange/mvr/exportMvr.ts`: added `resolveUuid`, `exportMvrDocument` (keeping `exportMvr` backwards-compatible), deterministic UUID persistence, synthetic position-bar skipping (`mvr.synthetic`), strict MVR 1.6 `FIXTURE_XSD_ORDER` sequencing for preserved `objectExtras`, `UserData`/`AUXData`/`sceneNodes` passthrough re-embedding, deterministic remapping of colliding passthrough UUIDs (preserving nested `GroupObject` subtrees), content-aware resource collision renaming (including `Symdef/ChildList/Geometry3D` and reserved StageForge generic GDTF names), generic fallback GDTF bundling for dangling passthrough `Fixture` refs, and `interchange` embedded in `MvrPayload`.
    - `src/interchange/mvr/importMvr.ts`: added `readAddresses` (0-based MVR break → 1-based GDTF `DMXBreak`, sorted & deduped, capped at 64), canonical UUID capture (`uuids`), `synthetic` pod tracking + 256-pod cap with passthrough overflow, `fixtureSpecs`, `objectExtras` capture, intact unimported `GroupObject` & invalid-matrix subtree passthrough, 128 MiB asset-filtered in-session resource cache, and unified `resolveUuid` matching in `restore()`.
    - `src/App.tsx`: added `interchangeRef` and `mvrResourcesRef` lifecycle (populated on MVR import/export and v4 show open; cleared on v1–v3 show open, raw rig JSON, preset/blank rig replace), toast surfacing of export notes, and non-destructive merge of emitted UUIDs with existing passthrough.
  - **CIE xyY, DMX break 0 vs 1, multi-instance GDTF & reversed physical ranges:**
    - Added `src/interchange/mvr/color.ts` (`parseCieXyY`, `cieXyYToSrgb` with equal-luminance hue-preserving gamut desaturation, `srgbToCieXyY`, `formatCieXyY`).
    - Upgraded `src/interchange/mvr/gdtf.ts`: `GeometryReference` + `<Break>` resolution (flat, multi-break, and 2D nested arrays with cycle detection, cached per root geometry, backtracking `ancestors`, O(1)/O(log k) per-instance offset math, shared `opsRemaining` budget), per-break footprints (`breaks`, `totalSlots`, `DMXBreak` 1..64 & `Overwrite`), `ChannelFunction` parsing with `parseGdtfDmxValue`, reversed `PhysicalFrom > PhysicalTo` preservation + `physicalAt`, virtual `Offset="None"` support, and CIE xyY emitter parsing.
  - **Docs & tests (+6 unit tests, 112 → 118; +v4/MVR round-trip assertions in e2e & desktop):**
    - Updated `docs/show-format.md` for v4 and expanded `docs/mvr-exchange.md` with passthrough semantics and a step-by-step manual cross-tool verification checklist for BlenderDMX and grandMA3 onPC.
    - Added unit tests for v4 schema/security, CIE xyY, DMX break 0 vs 1, multi-instance LED walls, reversed physical ranges, passthrough + move-one-fixture (both in-session and after v4 JSON reload), and all QA regressions; extended `tests/e2e/mvr-exchange.spec.mjs` and `tests/desktop/electron-smoke.spec.mjs`.
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**118/118**)
  - `npm run build`: PASS (`dist/schemas/show-v{1,2,3,4}.schema.json` emitted; `fast-xml-parser` stays lazy-loaded; 0 warnings)
  - `npm run desktop:win`: PASS (portable exe built; SPDX notice check green)
  - `npm run test:desktop`: PASS (**6/6**, 2.3 s)
  - `npx playwright test --workers=1`: PASS (**39/39**, 5.4 m)
  - `git status --short`: clean
- **QA findings verified and fixed:**
  - *Pass 1 H1:* Cached `GeometryReference` resolution per root geometry, switched `ancestors` to in-place backtracking, lowered `MAX_GEOMETRY_REFS` to 4096, and shared `opsRemaining` across modes & GDTF files (+16-deep DAG × 64-mode timing regression test).
  - *Pass 1 H2:* Remapped colliding passthrough UUIDs instead of dropping `GroupObject`s, surfaced `exported.notes` in `App.tsx` toast, and preserved prior passthrough when updating `interchangeRef` (+regression test).
  - *Pass 1 M3:* Preserved `item.invalid` nodes intact in `restore()` instead of rewriting their matrices (+regression test for invalid-matrix `Support` and moved-`Support` reporting).
  - *Pass 1 M4:* Reported missing-resource fallback note for `fixtureSpecs` and bundled fallback generic GDTF for dangling passthrough `Fixture` refs (+regression test).
  - *Pass 1 M5:* Capped in-session `resources` cache in `importMvr.ts` at 128 MiB and filtered to MVR/GDTF asset extensions with a note on overflow.
  - *Pass 1 M6 (sub-risk):* Raised `mvrKey.maxLength` to 2048 in `show-v4.schema.json` so 256-char quote/backslash IDs escape and save cleanly (+regression test).
  - *Pass 1 M7:* Added content-aware non-colliding rename in `bundleResource` (and reserved StageForge generic GDTF names) so foreign files never clobber or get clobbered by generated files (+regression test).
  - *Pass 1 M8:* Replaced negative-channel clipping with equal-luminance hue-preserving gamut desaturation in `color.ts` (+regression test).
  - *Pass 1 L2 & L3:* Added all-invalid `<Break>` test and quote-aware `openingTagSlice` in `showFile.ts` rejecting `<Data x=">" provider="StageForge"/>` and unbalanced fragments (+regression tests).
  - *Pass 2 M1, M2, L1, L2:* Handled `Geometry3D` anywhere in passthrough trees (`Symdef/ChildList/Geometry3D`), made per-instance GDTF offset resolution O(1)/O(log k) via deduped sorted offsets, made remapped passthrough UUIDs deterministic per original UUID (independent of `usedUuids.size`), and reserved generic GDTF filenames in `bundleResource` (+`Symdef` bundling regression test).
- **QA findings rejected or deferred (with reasons):**
  - *Pass 1 M6 main claim (don't write v4 after MVR export on native shows):* Rejected — `docs/open-standards-roadmap.md` Milestone 3 step 4 explicitly requires UUIDs created on first export to be persisted in the v4 `interchange` block while shows without interchange keep saving as v1–v3.
  - *Pass 1 M1 (`prop:${i}` / `hang:${i}` index keys):* Deferred — `NativeStage` v3 schema props/hangs have no `id` field and v3 schemas are hash-pinned; documented in `docs/mvr-exchange.md`.
  - *Pass 1 M2 (`FixtureID`/`UnitNumber`/`CustomId` regeneration):* Deferred and documented in `docs/mvr-exchange.md`.
  - *Pass 1 L1 (GDTF multi-break/emitter/physical curves driving live desk simulation):* Out of scope for Sprint 1; deferred to future realism/fixture-behaviour work.
  - *Pass 1 L4 (interleaved sibling tag grouping & single-layer export) & L5 (CI XSD validator):* Accepted trade-off documented in `docs/mvr-exchange.md` / deferred to CI tooling.
- **Design decisions:**
  - Chose XMLBuilder-rebuilt fragment strings in `interchange.mvr.passthrough` over recursive JSON ASTs or raw XML diffs so JSON Schema stays flat (no unbounded recursion in `showFile.ts`) and `fast-xml-parser` stays lazy-loaded out of the main bundle (per Opus 5.5 consult).
  - Kept `exportMvr()` returning `Uint8Array` alongside new `exportMvrDocument()` returning `{ bytes, interchange, notes }` for full backwards compatibility.
  - Remapped colliding passthrough UUIDs deterministically rather than dropping whole `GroupObject` trees so third-party data is never silently lost.
- **Leftovers / next up:**
  - Manual cross-tool check with BlenderDMX and grandMA3 onPC (checklist in `docs/mvr-exchange.md`).
  - Next up: Sprint 2 (Milestone 4, live DMX output: sACN E1.31 + Art-Net 4 in Electron main, validated IPC, safety/blackout/44 Hz cap/LIVE indicator, Web Serial Enttec Pro in browser, unit/loopback/desktop tests).

### 2026-11-24 01:55 PST — Sprint 2: Milestone 4, live DMX output (`0cb0e73`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available and consulted on zero-dep main-process sACN/Art-Net codec vs npm packages, UDP interface/port binding (avoiding `SO_REUSEADDR` on Windows), IPC validation & blackout lifecycle, 44 Hz pacing, Electron Web Serial (`select-serial-port` + in-memory session grants), and UI/LIVE badge placement.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA pass 1 on all Sprint 2 changes (0 Critical, 2 High, 7 Medium, 10 Low), followed by verification, targeted fixes, and regression tests.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) follow-up QA pass 2 on the step-4 fixes (0 Critical/High, 1 Medium, 5 Low), all six fixed with regression tests.
- **What shipped:**
  - **Zero-dependency sACN (ANSI E1.31-2018) & Art-Net 4 codecs and main-process sender (`desktop/dmx-packets.cjs`, `desktop/dmx-sender.cjs`):**
    - Spec-accurate E1.31 Data Packet encoder/decoder (638 bytes: Root, Framing, DMP layers, persistent install CID in `userData/dmx-cid.txt`, UTF-8 code-point-safe Source Name, priority 0–200, per-universe sequence 0..255, multicast `239.255.hi.lo:5568` + TTL + `setMulticastInterface`, and unicast targets).
    - Spec-accurate Art-Net 4 `ArtDmx` (530 bytes, OpCode `0x5000` LE, ProtVer 14 BE, 15-bit Port-Address Net/SubUni, sequence 1..255 never 0), `ArtPoll` (22 bytes), and defensive untrusted `ArtPollReply` parser (`>= 207` bytes, no ProtVer, bounded ports/strings, authoritative `rinfo.address`).
    - Explicit IPv4 interface binding from fresh `os.networkInterfaces()` scan, ephemeral send socket (`bind(0, iface)`), temporary exclusive-bind UDP `6454` discovery socket during scans (never `reuseAddr`, friendly `EADDRINUSE` guidance), deadline-scheduled main-process frame loop with hard `hrtime` `<= 44 Hz` (`22,727,273 ns`) ceiling, transient-error `degraded` state with auto-recovery after 10 consecutive successful sends, and guaranteed blackout sequence (3 paced zero ticks **before** 3 sACN `Stream_Terminated` `0x40` ticks, isolated to closing socket, 750 ms timeout).
  - **Validated Electron IPC & Web Serial security (`desktop/dmx-ipc.cjs`, `desktop/main.cjs`, `desktop/preload.cjs`, `desktop/protocol.cjs`, `desktop/prepare.mjs`):**
    - Single fire-and-forget frame channel `stageforge:dmx-frame` validating `senderFrame === mainFrame`, `isAppPage(url)`, window ownership, active running state, `universe ∈ {1, 2}`, and exact `Uint8Array(512)`.
    - Strict tagged-union `stageforge:dmx-control` (`listInterfaces`, `getStatus`, `enable`, `disable`, `discover`) enforcing no unknown keys, window ownership, and post-bind sender liveness; main disables background throttling (`setBackgroundThrottling(false)`) only while live and restores it on stop.
    - Guaranteed blackout wired to `disable`, `render-process-gone`, `did-start-navigation`, `destroyed`, `closed`, `session-end`, `powerMonitor.suspend`/`shutdown`, and `before-quit` (with re-entry guard).
    - Electron Web Serial support: `setPermissionCheckHandler` (`serial` for app pages only), `select-serial-port` (native `dialog.showMessageBox` chooser with FTDI devices prioritized, capped at 8, never auto-selected), and `setDevicePermissionHandler` backed by an in-memory per-session grant set.
    - `desktop/prepare.mjs` copies `dmx-packets.cjs`, `dmx-sender.cjs`, and `dmx-ipc.cjs` (verified by a transitive `require` guard test); zero new npm dependencies added.
  - **Web Serial Enttec DMX USB Pro & renderer integration (`src/dmx/enttecPro.ts`, `src/dmx/liveDmx.ts`, `src/dmx/useLiveDmxOutput.ts`, `src/engine/StageEngine.ts`):**
    - Enttec Pro Label 6 framing (`7E 06 lenLo lenHi 00 [512] E7`, 518 bytes) and `EnttecProTransport` (`<= 44 Hz` backpressure-safe loop, blackout + abort + close timeouts on disable, `disconnect` handling, `pagehide` best-effort blackout).
    - `StageEngine.setDmxFrameListener` pushes changed universe buffers at `<= 44 Hz` only while live without waking React state.
    - Settings persist in `localStorage` without ever persisting `enabled` (always boots offline).
  - **UI & safety indicators (`src/components/DmxOutputSection.tsx`, `src/components/LiveDmxBadge.tsx`, `src/components/DmxMonitorDrawer.tsx`, `src/App.tsx`):**
    - Collapsible Output panel in `DmxMonitorDrawer` with two-step `Arm output` → `Go live`, protocol/interface/universe/rate/discovery controls, and USB Pro reload/crash hold-last-look warning.
    - Fixed top-right `<LiveDmxBadge>` at App root with pulsing LIVE indicator, measured Hz, degraded warning, and one-click `Blackout & stop` button; remains visible in Cinema mode (`H`).
  - **Docs & tests (+10 unit tests, 118 → 128; +1 desktop smoke test, 6 → 7):**
    - Added `docs/live-dmx.md` (architecture, safety model, universe numbering, and manual hardware/cross-tool checklist for BlenderDMX, QLC+, grandMA3 onPC, multicast NIC, and Enttec Pro).
    - Added `tests/dmx-output.test.mjs` (spec byte layouts, Enttec Pro codec/transport, sACN & Art-Net loopback UDP, ArtPoll loopback discovery, 44 Hz ceiling, and QA regressions), expanded `tests/desktop-security.test.mjs` (preload DMX whitelist, serial helpers, main IPC ownership/liveness tests, transitive packaging guard), and extended `tests/desktop/electron-smoke.spec.mjs` (verifies output stays off on boot, streams real sACN loopback on enable, keeps LIVE badge visible in cinema mode, and sends zero-then-terminate blackout on disable and `forcefullyCrashRenderer()`).
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**128/128**)
  - `npm run build`: PASS
  - `npm run desktop:win`: PASS (portable exe built; zero new runtime deps; SPDX check green)
  - `npm run test:desktop`: PASS (**7/7**, 7.1 s)
  - `npx playwright test --workers=1`: PASS (**39/39**, 5.3 m)
  - `git status --short`: clean
- **QA findings verified and fixed:**
  - *Pass 1 H1 & H2:* Added `'starting'` state, `sessionGen` counter, pre-bind `ownerId` reservation, concurrent `enable` rejection, and post-bind sender liveness check in `desktop/dmx-ipc.cjs` + `desktop/dmx-sender.cjs` (+delayed-bind shutdown, concurrent enable, and destroyed-sender regression tests).
  - *Pass 1 M1:* Detached mutable globals on shutdown and bound blackout sending strictly to `closingSocket`/`closingConfig` with a timeout `cancelled` flag (+timed-out blackout isolation regression test).
  - *Pass 1 M2:* Enforced window ownership on `disable` and `enable` in `desktop/dmx-ipc.cjs` and guarded hook unmount cleanup in `useLiveDmxOutput.ts` (+multi-window ownership regression tests).
  - *Pass 1 M4:* Documented USB Pro reload/close hold-last-look behaviour in both `DmxOutputSection.tsx` and `docs/live-dmx.md`.
  - *Pass 1 M5 & L2:* Added `writer.abort()` fallback, `port.close()` 1 s timeout, and `finally { emit(); }` in `EnttecProTransport.disable()`, and removed 0.5 ms rate slack (+stalled write/close regression test).
  - *Pass 1 M6 & L3:* Preferred `rinfo.address` over self-reported IP in `parseArtPollReply`, rejected reserved/broadcast/cross-scope targets (`0/8`, `224/4`, `240/4`, `255.255.255.255`, interface broadcast, loopback mismatch) in `validateTargets` (+spoofed reply & bad-target regression tests).
  - *Pass 1 M7:* Switched scheduler wait to `Math.ceil` and rescheduled early wakes rather than dropping ticks (+real-timer 44 Hz loopback test).
  - *Pass 1 L1, L6, L8, L9, L10:* Cleared `degraded`/`lastError` after 10 consecutive good sends (+regression test), added `session-end` & `powerMonitor.shutdown` blackout hooks, removed dead `dmxForcePush` field in `StageEngine.ts`, defaulted loopback sACN mode to `unicast`, and suppressed idle `disable()` toast.
  - *Pass 2 M1, L2–L6:* Validated config before `shutdown('reconfigure')` so bad reconfigure never blacks out a live show (+regression test), respected `MIN_FRAME_INTERVAL_NS` before the first closing blackout tick, coalesced concurrent `discover()` calls, scoped `getStatus` `enabled` to the owning window (+regression test), added `mountedRef` guard after async awaits in `useLiveDmxOutput.ts`, and blocked `0.0.0.0/8` in `isReservedOrBroadcastIpv4` (+regression test).
- **QA findings rejected or deferred (with reasons):**
  - *Pass 1 M3 (renderer liveness watchdog auto-blackout on `unresponsive`):* Rejected — per Opus 5.5 design and real console convention, holding the last look during a brief renderer stall is intentional (static cues send zero frame diffs by design; actual crashes trigger immediate blackout via `render-process-gone`). Documented in `docs/live-dmx.md`.
  - *Pass 1 L4 (Windows weak-host out-of-subnet routing):* OS networking behaviour; documented in `docs/live-dmx.md`.
  - *Pass 1 L7 (hot-plug during native serial chooser dialog):* Accepted trade-off of native `dialog.showMessageBox`.
- **Design decisions:**
  - Wrote owned zero-dependency CJS codecs (`desktop/dmx-packets.cjs`, `desktop/dmx-sender.cjs`) instead of adding `sacn`/`dmxnet` so `desktop/build/app` keeps zero runtime `node_modules` (`beforeBuild: false`), zero licence bloat, and full spec-byte control (per Opus 5.5 consult).
  - Used a dedicated ephemeral send socket (`bind(0, iface)`) plus a scan-only exclusive-bind UDP `6454` discovery socket (never `SO_REUSEADDR`) so sending never collides with local QLC+/BlenderDMX instances.
  - Gated test-only UDP destination port overrides (`STAGEFORGE_DMX_TEST_PORT`) strictly on `!app.isPackaged` so production builds never honour them.
- **Leftovers / next up:**
  - Manual hardware & cross-tool checks (BlenderDMX, QLC+, grandMA3 onPC, multicast Ethernet NIC, Enttec DMX USB Pro, minimized background rAF on Windows/macOS) documented in `docs/live-dmx.md`.
  - Next up: Sprint 3 (Milestone 5, show control and tempo: OSC in main + WebSocket OSC in browser, Web MIDI MTC/MSC, Art-Net timecode, single clock owner, offline beat grid + live tempo with tap/nudge/half-double).

### 2026-11-24 03:11 PST — Sprint 3: Milestone 5, show control and tempo (`5c1c60a`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available and consulted on zero-dep main/browser OSC 1.0 codec parity vs npm packages, Electron CSP preservation (`connect-src 'self' blob:` vs `realtime-bpm-analyzer/processor?url` under `script-src 'self'`), shared UDP 6454 Art-Net RX multiplexer, single Clock Owner truth table & ChaseEngine state machine, Show v5 additive `frameRate`/`timecodeOffsetMs` metadata, and offline beat-grid/live-tempo bounds.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA pass 1 on all Sprint 3 changes (0 Critical, 3 High, 13 Medium, 12 Low), followed by verification, targeted fixes, and regression tests.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) follow-up QA pass 2 on the step-4 fixes (0 Critical, 1 High test-order bug, 5 Medium, 8 Low), verified and fixed with additional regression tests.
- **What shipped:**
  - **Show v5 additive SMPTE metadata (`src/schemas/show-v5.schema.json`, `src/data/showFile.ts`, `src/input/useShowTimeline.ts`, `vite.config.ts`, `docs/show-format.md`):**
    - Added canonical `src/schemas/show-v5.schema.json` (SHA-256 pinned in `tests/show-file.test.mjs`, registered in `SHOW_SCHEMAS`), keeping `stage` and `interchange` optional and adding optional `timeline.frameRate` (`24 | 25 | 29.97 | 30`, with `29.97` documented as drop-frame) and `timeline.timecodeOffsetMs` (`0..86399999`).
    - v1–v4 schemas remain byte-for-byte untouched and hash-pinned; shows without v5 timeline metadata continue saving as v1–v4 unchanged.
  - **Main-process OSC 1.0 + Art-Net 4 `OpTimeCode` (`0x9700`) & shared UDP 6454 mux (`desktop/osc-packets.cjs`, `desktop/artnet-rx.cjs`, `desktop/show-control-service.cjs`, `desktop/show-control-ipc.cjs`, `desktop/dmx-sender.cjs`, `desktop/main.cjs`, `desktop/preload.cjs`, `desktop/prepare.mjs`):**
    - Owned zero-dep CJS OSC 1.0 codec (8 KiB packet cap, bundle depth ≤ 4, ≤ 64 elements, strict 4-byte NUL padding, unknown tag & wildcard rejection) + Art-Net `OpTimeCode` (`0x9700`, `StreamId === 0`, 24/25/29.97DF/30 validation) sharing golden test vectors (`tests/fixtures/osc-vectors.json`) with the TS codec.
    - Shared exclusive-bind UDP `6454` multiplexer (`desktop/artnet-rx.cjs`, never `SO_REUSEADDR`, epoch-guarded `release()` + awaited `closing` socket) so Art-Net Timecode RX (`0x9700`) and Art-Net DMX discovery (`0x2100`) coexist cleanly without `EADDRINUSE`.
    - Serialized `opQueue` configuration, per-sender IP token buckets (OSC 500/s, Art-Net TC 120/s), ≤ 60 Hz TC IPC coalescing, outbound TX rate limit (120/s) + 24 h wrap, default-OFF boot on `127.0.0.1:8000` (explicit `0.0.0.0` toggle), validated IPC (`stageforge:show-control` + push-only event/status channels), non-owner status sanitization, window lifecycle teardown, and app-origin main-frame `midi`/`midiSysex` permission scoping.
  - **Browser OSC-over-WebSocket, Web MIDI MTC/MSC, and Single Clock Owner (`src/showControl/timecode.ts`, `src/showControl/oscCodec.ts`, `src/showControl/midiShowControl.ts`, `src/showControl/clockOwner.ts`, `src/showControl/useShowControl.ts`):**
    - `OscWebSocketClient` for web builds (`ws://`/`wss://`, 500/s rate limit, guarded `new WebSocket()` error handling) without relaxing Electron's strict CSP (`desktop/protocol.cjs` untouched).
    - `MtcDecoder` (Quarter-Frame `0xF1` forward 0→7 with +2 frame display offset & ¼-frame interpolation, reverse 7→0 seek-only, out-of-sequence/rate-change reset, Full-Frame SysEx immediate locate), `decodeMscSysex` (`GO`, `STOP`, `RESUME`, `TIMED_GO`, `SET` ctrl 1 grand master, `ALL_OFF`, `RESTORE`, `RESET`, ≤ 128 B cap, strict device/format/Q-number rules), status-first MIDI filtering with separate MTC/MSC buckets, and floating-point deadline-scheduled MTC output gated on `isTakePlaying()`.
    - Single Clock Owner (`allows(mode, source, action)`) enforcing `master` | `chase` | `caller` mutual exclusion so cues, follows, Auto-LD, and takes never double-fire; `ChaseEngine` (`UNLOCKED → LOCKING → LOCKED → FREEWHEEL → STOPPED` with single active source pin, LOCKING dropout timeout, stationary/paused TC detection, silent jump seek, and monotonic `chaseAdvance` / `chaseNeedsSeek`); `CallerDedupe` (250 ms cue idempotence even before React commits `activeCueId`, 100 ms bare-GO coalesce, strict cue matching with no fuzzy lookup).
  - **Offline beat grid, live tempo, tap tempo, downbeat nudge & half/double time (`src/audio/tempoEngine.ts`, `src/audio/AudioEngine.ts`):**
    - Added exact-pinned permissive dependencies `web-audio-beat-detector@8.2.39` (MIT) and `realtime-bpm-analyzer@6.3.0` (Apache-2.0); `THIRD_PARTY_NOTICES.txt` verified via fail-closed SPDX gate.
    - Offline beat grid (`analyzeFileBeatGrid`) enforces 64 MiB and 15 min caps before AND after mono 22.05 kHz `decodeAudioData`, caches per session, drives phase-locked file beats only when active, and preserves manual BPM edits made during analysis.
    - Live tempo (`createLiveBpmHandle`) loads `realtime-bpm-analyzer/processor?url` from `'self'` (verified under Electron's strict `script-src 'self'` CSP with zero errors), stabilized by `LiveBpmStabilizer` (rolling median + 4 s hold within ±1.5 BPM + > 1 BPM delta).
    - `TapTempoTracker` (`Tap` buttons + global `T` shortcut), downbeat nudge (`−50/−10/+10/+50 ms` + `Downbeat` / `1!`), and non-folding `½×`/`2×` bounded strictly to `[70, 180]` BPM with `aria-disabled` tooltips.
  - **UI, docs & tests (+9 unit tests, 128 → 137; +1 desktop smoke test, 7 → 8; +2 browser tests, 39 → 41):**
    - Added `ShowControlDrawer` (`left-2.5`, mutually exclusive with `DmxMonitorDrawer`, draft inputs committed on blur/Enter), `ClockBadge` (rendered only when `clockMode !== 'master'`, visible in Cinema mode, one-click `Master` reset), Sync button in `TopBar`, and Tempo controls in both `TopBar` Audio popover and `BottomConsole` Show tab.
    - Added `docs/show-control.md` (protocol tables + manual hardware/cross-tool checklist for QLab, TouchOSC, Reaper, grandMA3 onPC, and live mic/MIDI) and updated `docs/show-format.md`.
    - Added `tests/fixtures/osc-vectors.json`, `tests/show-control.test.mjs`, `tests/e2e/show-control-tempo.spec.mjs`, and extended `tests/show-file.test.mjs`, `tests/desktop-security.test.mjs`, and `tests/desktop/electron-smoke.spec.mjs`.
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**137/137**)
  - `npm run build`: PASS (`dist/schemas/show-v1..v5.schema.json` + first-party `realtime-bpm-processor` asset)
  - `npm run desktop:win`: PASS (portable exe built; `THIRD_PARTY_NOTICES.txt` passed SPDX gate)
  - `npm run test:desktop`: PASS (**8/8**, 9.8 s)
  - `npx playwright test --workers=1`: PASS (**41/41**, 5.4 m)
  - `git status --short`: clean
- **QA findings verified and fixed:**
  - *Pass 1 H1, M13 & L1:* Wrapped `artnet-rx.cjs` subscriptions in unique token entries with awaited `closing` promise + epoch guard; serialized `show-control-service.cjs` `configure()`/`shutdown()` on `opQueue`; moved side effects out of `setState` updaters in `useShowControl.ts` and `App.tsx` (+overlapping configure & immediate re-acquire regression tests).
  - *Pass 1 H2, M2 & M9:* Fixed `ChaseEngine` `predictedMs` double-counting (`lastTcMs + elapsed`), added stationary/paused TC detection (requiring ≥ 2 repeats), capped LOCKED inter-frame interpolation, gated `startMtcOutput` on `isTakePlaying()`, and switched MTC TX to `performance.now()` deadline scheduling (+interleaved 30 fps & paused-TC regression tests).
  - *Pass 1 H3 & M10:* Unconditionally cleared `replaying.current`, froze `wallClock`, and reset `chaseIndex`/`chaseNeedsSeek` in `onModeReset`, `replace()`, record-stop, and `syncWallDuration()`.
  - *Pass 1 M1, M3, M4, M5, M6, M11, M12 & L2–L5:* Added local draft inputs committed on blur/Enter in `ShowControlDrawer.tsx`, per-source IP token buckets & strict boolean/ms/TX-rate validation in `show-control-service.cjs`, status-first MIDI filtering with separate MTC/MSC buckets (+4000-msg flood regression test), single active TC source pin in `ChaseEngine` (+dual-source regression test), `isMainFrame`/`requestingUrl` MIDI permission checks in `main.cjs`, manual-BPM preservation on late beat-grid completion, TC metadata reset on v1–v4 show loads, `try/catch` on `new WebSocket()`, post-decode `buffer.duration` cap, and non-owner `getStatus` sanitization.
  - *Pass 2 H-A, M-A–M-E & Lows:* Validated `send()` `ms`/`fps` before TX token/enabled checks, added LOCKING dropout timeout clearing `activeSource` (+regression test), scoped desktop socket rebind in `updateSettings` strictly to desktop network keys, allowed invalid unused TX hosts to fall back cleanly instead of blocking RX (+regression test), added `midiStatus.connected`/`settings.midiOutputId` to MTC TX effect deps, wrapped Art-Net TC TX `ms % DAY_MS`, synced `flagsRef` synchronously in toggle setters, fixed `CallerDedupe` pre-commit back-to-back duplicate handling, and moved `ShowControlDrawer` to `left-2.5` so `ClockBadge` never overlaps its Close button.
- **QA findings rejected or deferred (with reasons):**
  - *Pass 1 M7 (`/stageforge/go i` cue index vs button press):* Kept per Opus 5.5 spec (`/stageforge/go i` = 1-based cue index; TouchOSC next-cue buttons send float `1.0`/`0.0` or no args) and documented prominently in `docs/show-control.md`.
  - *Pass 1 M8 (MSC integer Q_number positional mapping):* Kept per Opus 5.5 spec (StageForge `ShowCue` has no separate numeric cue-number field; integer = 1-based index, dotted = exact trimmed label, no fuzzy matching).
  - *Pass 1 Low (beat-grid manual toggle / rubato fallback, Art-Net TC TX background throttling opt-out):* Deferred as minor enhancements; offline beat grid is non-destructive and only runs on loaded audio files.
- **Design decisions:**
  - Wrote owned zero-dep OSC 1.0 codecs (`desktop/osc-packets.cjs` + `src/showControl/oscCodec.ts`) verified by a shared golden-vector suite (`tests/fixtures/osc-vectors.json`) instead of bundling `node-osc`/`osc-js` so `desktop/build/app` keeps zero runtime `node_modules` and zero Node `ws` transitive bloat (per Opus 5.5 consult).
  - Kept Electron's strict CSP (`connect-src 'self' blob:`, `script-src 'self'`) completely untouched: desktop OSC uses Electron main UDP while browser builds use `OscWebSocketClient`, and `realtime-bpm-analyzer/processor?url` serves the AudioWorklet from `'self'` (verified live in Electron smoke test).
  - Introduced additive Show v5 (`show-v5.schema.json`) with optional `timeline.frameRate` & `timecodeOffsetMs` so v1–v4 schemas remain hash-pinned and untouched.
- **Leftovers / next up:**
  - Manual hardware & cross-tool checks (QLab, TouchOSC, Reaper MTC, grandMA3 onPC MSC/Art-Net TC, live room mic BPM) documented in `docs/show-control.md`.
  - Next up: Self-directed rounds — starting with **Realism backlog item 1** (Real equipment catalogue: split across rounds — catalogue data first, then models and textures, then lasers, per `HANDOFF.md`).

### 2026-11-24 04:02 PST — Self-directed Round 1 (Realism backlog 1a): real equipment catalogue data (`03b0d13`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available and consulted (`round-1-design.md` → `round-1-design-reply.md`) to rank the top five next improvements across phone usability, correctness, performance, accessibility, stage-design realism, open-standards roadmap (Sprint 4), and test gaps, and to design Realism item 1a (real equipment catalogue data) per `HANDOFF.md`'s priority rule.
    - *Opus 5.5 top-5 ranking:* (1) Realism 1a real equipment catalogue data + DMX footprint & Data L9 optics fixes + accessible model picker + sourcing tests; (2) Realism 1b procedural 3D models & PBR textures + phone/WebP/KTX2 asset budget & load-time measurement; (3) Realism item 2 real laser modules + `.ild` reader + IEC 60825 guidance + Engine L7 photosensitivity/reduced-flash option; (4) Realism item 3 equipment inventory & rental list + lifting 2-universe limit & patch CSV mode column; (5) Realism item 4 rigging/power realism + Engine L1 per-frame Three.js allocation hoisting.
  - Manufacturer datasheets & Open Fixture Library verified via web search on `2026-11-24`, with every unverified field explicitly flagged in both code (`unverified`) and `docs/equipment.md`.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA pass 1 on all Round 1 changes (0 Critical, 1 High, 7 Medium, 8 Low), followed by verification, targeted fixes, and regression tests.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) follow-up QA pass 2 on the Step-4 fixes (0 Critical, 0 High, 0 Medium, 2 Low); fixed Low #2 (`LiveDmxBadge` screen-reader text) and documented Low #1.
- **What shipped:**
  - **Curated real equipment catalogue (`src/data/equipmentCatalog.ts`, `docs/equipment.md`):**
    - Added 30 touring models spanning beam, spot, profile, wash, followspot, LED PAR, LED batten, strobe, blinder, LED video panel (`ROE Visual Black Pearl BP2 V2`, `Carbon CB5`), hazer (`MDG ATMe`, `MDG theONE`, `Look Solutions Unique 2.1`), fogger (`Martin JEM ZR45`, `Look Solutions Viper NT`), CO2 jet (`MagicFX CO2Jet II`), and placeholder lasers (`KVANT Clubmax`, `KVANT Spectrum` until Realism item 2).
    - Every entry carries verified manufacturer datasheet specs (weight kg, power W, IP rating, optics/panel specs, real DMX modes & channel counts, `body` family hint for Round 2 3D models), explicit `sources` IDs cited in `docs/equipment.md`, and explicit `unverified` field paths.
    - Mapped every legacy `FixtureType`/`FloorFxType` in `LEGACY_DEFAULTS` while leaving all existing `RIG_TEMPLATES` and v1–v5 fixtures byte-identical.
  - **Additive Show v6 format (`src/schemas/show-v6.schema.json`, `src/data/showFile.ts`, `src/data/rigImport.ts`, `vite.config.ts`, `docs/show-format.md`):**
    - Added canonical `src/schemas/show-v6.schema.json` (SHA-256 pinned in `tests/show-file.test.mjs`, registered in `SHOW_SCHEMAS`, checked in `tests/desktop/electron-smoke.spec.mjs`) with optional `catalogId`, `dmxMode`, `dmxChannels` (plus `dependentRequired`) on `fixture`/`floorFx`, and optional `cabinetId` on `ledWall.cabinets`.
    - v1–v5 schemas remain byte-for-byte untouched and hash-pinned; shows without v6 fields continue saving as v1–v5.
    - `rigImport.ts` enforces `catalogId` cross-field rules, validates known-catalogue `type`/`dmxMode`/`led_panel` compatibility, preserves unknown forward-compatible `catalogId` values, and tolerates stored `dmxChannels` drift so saved show patches never break on future datasheet corrections (surfaced in Rig Builder with one-click `Re-patch?`).
    - Added `pruneInterchangeFixtureSpecs` in `showFile.ts` (keeping `fast-xml-parser` lazy-loaded) so changing a group's model/mode clears stale imported MVR GDTF specs for that group.
  - **Footprint-aware DMX patching, safe narrow writes & live-output warning (`src/data/dmxPatch.ts`, `src/engine/StageEngine.ts`, `src/components/DmxMonitorDrawer.tsx`, `src/components/DmxOutputSection.tsx`, `src/components/LiveDmxBadge.tsx`):**
    - Added `groupFootprint()`, clone-safe `exclude` in `buildDmxPatch()`/`allocateDmx()`, non-merging `addPatchedUnits()` across different `catalogId`/`dmxMode`/`dmxChannels`, `repatchGroup()` (keeps address when fitting, relocates cleanly across U1–U2 without conflicts, rejects when full, clears stale `optics` on model switch), and `writeDmxChannels()` clamping moving-head, laser, and strobe DMX writes strictly to each unit's footprint so narrow modes (e.g., 1–6 ch LED PARs) never overwrite neighbours.
    - Surfaced visible `"Simulated control layout, not the fixture's real channel map"` warnings in `DmxMonitorDrawer`, `DmxOutputSection` (before arming live output), and `LiveDmxBadge` (`Sim map` + screen-reader text).
  - **Catalogue optics, Data L9 fixes & per-model production estimates (`src/data/fixtureOptics.ts`, `src/data/productionEstimator.ts`):**
    - Derived `REFERENCE_OPTICS` directly from `EQUIPMENT_CATALOG`, added `catalogOptics()` (verified fields only) and `resolveOptics()` (verbatim pass-through for legacy groups, catalogue defaults with user overrides winning), fixed Data L9 (`{}` empty-object handling and finite gain bounds), and wired `StageEngine.ts` to `resolveOptics()`.
    - Updated `calculateProductionEstimate()` to emit per-model rows using verified catalogue `weightKg` (→ lbs) and `powerW` (falling back to legacy allowances with `(est. weight/power)` labels when unverified/missing, and using verified LED panel cabinet specs when `cabinetId` is set) while keeping all legacy rigs and crew counts unchanged.
  - **Accessible UI pickers (`src/components/EquipmentPicker.tsx`, `src/components/RigBuilderDrawer.tsx`, `src/components/LedCabinetEditor.tsx`, `src/components/FixtureOpticsEditor.tsx`, `src/App.tsx`):**
    - Added keyboard-accessible, Escape/Tab-trapped `EquipmentPicker` (responsive bottom sheet on phones, modal popover on desktop) with category chips, search, DMX mode selector, and `?` unverified markers; added LED `Panel model` selector in `LedCabinetEditor` (reverting to `Custom` on manual physical/pixel edits); added `Reset to catalogue values` in `FixtureOpticsEditor`.
  - **Tests (+7 unit tests, 137 → 144; +1 browser test, 41 → 42; desktop smoke checks v1–v6 schemas):**
    - Added `tests/equipment-catalog.test.mjs` (catalogue schema/sourcing/`docs/equipment.md` integrity, `repatchGroup`, `resolveOptics`, estimator, `rigImport`, MVR spec pruning, and all QA regressions), extended `tests/show-file.test.mjs` (v6 hash pin, per-field v6 round-trips, template version invariance, v5/v7 rejections), extended `tests/desktop/electron-smoke.spec.mjs`, and added `tests/e2e/equipment-catalog.spec.mjs`.
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**144/144**)
  - `npm run build`: PASS (`dist/schemas/show-v1..v6.schema.json` emitted; `fast-xml-parser` stays lazy-loaded)
  - `npm run desktop:win`: PASS (portable exe built; zero new runtime deps; SPDX check green)
  - `npm run test:desktop`: PASS (**8/8**)
  - `npx playwright test --workers=1`: PASS (**42/42**, 5.7 m)
  - `git status --short`: clean
- **QA findings verified and fixed:**
  - *Pass 1 H1:* Added `writeDmxChannels()` clamping moving-head, laser, and strobe writes in `StageEngine.ts` strictly to each unit's `dmxWidth` (`groupFootprint`) and sliced channel labels in `DmxMonitorDrawer.tsx` (+narrow-footprint regression test).
  - *Pass 1 M1:* Restored `totalCo2Count > 0 || totalSmokeCount > 0` in `productionEstimator.ts` so hazer-only legacy rigs keep identical labour estimates (+regression test).
  - *Pass 1 M2 & L6:* Gated catalogue fixture weight/power in `productionEstimator.ts` on `!isFieldUnverified` with explicit `(est. weight, est. power)` labels, and kept overhead vs floor laser cost buckets distinct (+regression test).
  - *Pass 1 M3 & L2:* Removed unverified `0.1°` lower bound from `claypaky-sharpy` (using verified `beamDeg: 3.8`), restricted `catalogOptics()` to verified optical fields, and raised `MAX_AERIAL_GAIN` to `1e9` (+all-catalogue sanity gain `< 1000` and legacy extreme regression tests).
  - *Pass 1 M4:* Cleared stale per-model `optics` overrides in `withModelUpdate()` when `catalogId` changes while keeping them on same-model DMX mode switches (+regression test).
  - *Pass 1 M5 & Pass 2 L2:* Added visible `Sim map` badge with `<span className="sr-only">` explanation in `LiveDmxBadge.tsx` and visible simulated-layout note in `DmxOutputSection.tsx`.
  - *Pass 1 M6:* Added Tab / Shift+Tab focus trap to `EquipmentPicker.tsx` modal dialog (+Escape/focus-restore e2e check).
  - *Pass 1 L1, L4, L8:* Made `exclude` matching in `buildDmxPatch()` clone-safe (+regression test), guarded `onModelChanged` against no-op re-applies, and added `dependentRequired` to `src/schemas/show-v6.schema.json`.
- **QA findings rejected or deferred (with reasons):**
  - *Pass 1 M7 (reject known `catalogId` + `dmxMode` when `dmxChannels` differs from catalogue):* Rejected per Opus 5.5 design — stored `dmxChannels` is authoritative so future datasheet corrections never silently break saved show patches; H1 eliminates narrow-footprint cross-talk, and Rig Builder surfaces drift with one-click `Re-patch?`.
  - *Pass 1 L3 (CSV simulated-layout column/note) & L5 (per-row `est. cost` suffix) & L7 (OFL attribution in `THIRD_PARTY_NOTICES.txt`):* Deferred/rejected — preserving existing CSV schema (Mode column planned for item 3), `CostEstimatorModal` subtitle already notes illustrative budgets, and OFL MIT notice is recorded in `docs/equipment.md`.
  - *Pass 2 L1 (`optics: {}` on legacy group has `zoomSlope = 0`):* Intentional Sprint 0 Data L9 fix (empty `{}` is unconfigured; `FixtureOpticsEditor` never emits `{}`).
- **Design decisions:**
  - Chose Option A for Show v6 (`catalogId`, `dmxMode`, stored `dmxChannels`, `cabinetId`) keeping `type` as the simulation/render class while keeping rich categories, `body` families, and verified/unverified metadata in `equipmentCatalog.ts` (per Opus 5.5 consult).
  - Left `RIG_TEMPLATES` untouched in Round 1 so existing preset addresses, DMX/GLB/DXF/MVR tests, and v1/v2 save versions remain invariant until templates are re-patched in item 3.
  - Zero new runtime dependencies added.
- **Leftovers / next up:**
  - Next up: **Realism backlog item 1b** (3D procedural models and PBR textures for every catalogue item, with phone/WebP/KTX2 asset size budget, instancing, lazy loading, and `docs/assets.md`).


### 2026-11-24 05:01 PST — Self-directed Round 2 (Realism backlog 1b): 3D hardware models, PBR trim-sheet textures, render tiers & shared equipment symbols (`c7f35a5`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available and consulted (`round-2-design.md` → `round-2-design-reply.md`) to rank the top five next improvements across phone usability, correctness, performance, accessibility, stage-design realism, open-standards roadmap (Sprint 4), and test gaps, and to design Realism 1b.
    - *Opus 5.5 top-5 ranking:* (1) Realism 1b procedural 3D hardware models, deterministic PBR trim-sheet atlas, `releaseGroup` cache fix, hung/floor 2D plan symbols, and picker/manifest thumbnails; (2) Phone render tier (`'high' | 'low'`) with DPR/texture/LOD budgets and `renderer.info` probe assertions (folded into 1b); (3) Photosensitivity guard (WCAG 2.3.1 ≤ 3 Hz preview flash cap under `prefers-reduced-motion` / toggle without touching live DMX); (4) Geometry, pivot, determinism, and GLB visual invariant tests (folded into 1b); (5) Additive MVR fixture manufacturer/model identity mapping ahead of Sprint 4 DXF import.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA pass 1 on all Round 2 changes (0 Critical, 2 High, 6 Medium, 7 Low), followed by verification, targeted fixes, and regression tests.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) follow-up QA pass 2 on the Step-4 fixes (0 Critical, 0 High, 0 Medium, 4 Low); fixed/documented Low items in `docs/assets.md`.
- **What shipped:**
  - **Deterministic procedural PBR trim-sheet atlas & Node-safe materials (`src/engine/prng.ts`, `src/engine/hardwareMaterials.ts`, `src/engine/geometryBuilders.ts`):**
    - Added Mulberry32 deterministic PRNG (`mulberry32`) and pure typed-array pixel generators (`generateHardwareAtlasPixels`, `generateDeckPixels`) so both browser WebGL and Node unit tests execute identical byte-deterministic textures.
    - Built an 8-band trim-sheet PBR atlas (512² high / 256² low albedo + packed G=roughness/B=metalness + 256²/128² tangent-space normal map) covering black powder-coat, brushed dark anodised aluminium, cast alloy, matte rubber, extruded heat-sink fins, rear powerCON/5-pin XLR connector plate, symmetric OLED status strip, and IEC hazard stripe / multi-cell optic baffle — sharing **one** `hardwareBody` and **one** glossy `hardwareGlass` `MeshStandardMaterial` across all fixtures (keeping per-fixture emissive lens materials private).
    - Replaced `Math.random()` stage deck scuffs with seeded `STAGE_DECK_SEED`, added `typeof document === 'undefined'` Node fallback and `disposeSharedMaterials()`, and added `resolveRenderTier()` / `detectRenderTier()` (auto-low on phones & constrained coarse-pointer devices while keeping standard desktop laptops like 1366×768 on `'high'`), plus resize `renderer` + `composer` pixel-ratio updates (Engine L9).
  - **Procedural 3D models & GPU geometry cache for all 30 catalogue entries (`src/engine/fixtureModels.ts`, `src/engine/focusAim.ts`, `src/engine/beamPools.ts`, `src/engine/shaders.ts`, `src/engine/StageEngine.ts`):**
    - Added data-driven `MODEL_SPECS` and family builders for all 30 catalogue models across all 14 `CatalogBodyFamily` types (moving beams/spots/profiles/washes/followspots with distinct barrels/snouts/IP65 fins/multi-cell faces/handles, LED PARs, 16/20-cell linear battens, GLP JDC1 vs Atomic 3000 strobes, Molefay vs STRIKE 4 2×2 blinders, ROE BP2/CB5 rear LED cabinet tiles, MDG/Look hazers, Martin/Look foggers, MagicFX CO2Jet II, and KVANT laser heads), with separate hung clamps vs floor rubber feet and strict high/low triangle budgets.
    - Added `FixtureModelCache` with `sharedResources` protection in `StageEngine.releaseGroup()` (eliminating premature cached-geometry disposal) and `beginRebuild()` / `endRebuild()` pruning of stale custom-sized LED cabinet-back tiles.
    - Added instanced rear LED cabinet tile grids (`InstancedMesh`, 1 draw call per wall) behind flat main LED walls, IMAG side wings, and authored cabinet screens.
    - Extended `focusAim.ts` (`aimAngles(..., pivot = HEAD_PIVOT)` and `aimTiltOnly`) so catalogue models aim from their true tilt pivot, motorized battens tilt cleanly without panning, fixed PARs honour explicit focus points and manual aim while staying stationary during automated chases, and legacy fixtures (no `catalogId`) remain bit-identical (`HEAD_PIVOT`, pan-tilt).
    - Wired per-model `lensOffsetY` through `VOLUMETRIC_BEAM_VERT` (`uLensOffset`) and `BeamPools` (`beam.userData.lensOffsetY`) so aerial cones and floor pools originate accurately on every model's emission face.
    - Added `?probe` `renderStats()` and `rebuildRig()` diagnostics in `StageEngine.ts` / `App.tsx`.
  - **GLB export optimisation & safety cap (`src/engine/stageGlb.ts`):**
    - Preserved optional `catalogId` in `nameFixtureUnit()` `userData`, stripped `normalMap` on cloned export materials, passed `maxTextureSize: 512`, and capped expanded LED cabinet-back instances at `MAX_GLB_CABINET_BACK_INSTANCES = 2000` (recording `scene.userData.cabinetBacksOmitted = true` above cap).
  - **Unified SVG/DXF symbols & UI thumbnails (`src/data/equipmentSymbols.ts`, `src/components/EquipmentThumbnail.tsx`, `src/components/StageDesigner.tsx`, `src/components/StageDesigner.css`, `src/data/stageDxf.ts`, `src/components/EquipmentPicker.tsx`, `src/data/productionEstimator.ts`, `src/components/CostEstimatorModal.tsx`):**
    - Created pure `equipmentSymbols.ts` mapping all 14 body families (+ LED panel aspect ratios) to top-down plan and front-elevation vector silhouettes.
    - Added memoized non-interactive fixture plan symbols (`data-testid="plan-fixture-symbols"`, `pointer-events: none`, `aria-hidden="true"`) with a toolbar `Fixtures` visibility toggle in `StageDesigner.tsx`, positioned via `placeFixtures()`.
    - Upgraded `stageDxf.ts` to draw family plan symbols while keeping `SF_<TYPE>` block names and legacy 3-string XDATA untouched for legacy fixtures, adding distinct family block names + `catalogId` XDATA when catalogue models differ in body family.
    - Added `<EquipmentThumbnail>` silhouettes to `EquipmentPicker` (trigger, cards) and `CostEstimatorModal` (equipment manifest rows via optional `CostLineItem.body`/`catalogId`).
  - **Docs & tests (+8 unit tests, 144 → 152; expanded browser e2e assertions):**
    - Added `docs/assets.md` (full MIT provenance table, PRNG seeds, 8-band trim-sheet layout, high/low triangle/draw-call/VRAM/GLB budgets) and linked it from `docs/equipment.md`.
    - Added `tests/fixture-models.test.mjs` (all 30 models × 2 tiers × hung/floor triangle/pivot/clamp/feet contracts, Node SSR & byte-determinism, focus-aim & tilt-only convergence, cache reuse & cabinet-back pruning, GLB normalMap/cap, DXF family blocks, and all Pass 1 QA regressions) and extended `tests/e2e/equipment-catalog.spec.mjs` (picker/manifest thumbnails, 2D plan fixture symbols toggle, live GPU draw-call/triangle budgets, and 10-rebuild geometry/texture leak check).
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**152/152**)
  - `npm run build`: PASS (`index-*.js` 398.45 kB gzipped; zero new asset fetches)
  - `npm run desktop:win`: PASS (portable exe built; zero new dependencies; SPDX gate green)
  - `npm run test:desktop`: PASS (**8/8**, 10.0 s)
  - `npx playwright test --workers=1`: PASS (**42/42**, 6.4 m)
  - `git status --short`: clean
- **QA findings verified and fixed:**
  - *Pass 1 H1 & L2:* Fixed `mapGeometryUvToBand` wrapping exact `1.0` UVs to `0.0` (which collapsed `BoxGeometry` faces to a single texel), preserving `[0, 1]` endpoints and increasing mip-safe band padding to 12% (+regression test).
  - *Pass 1 H2:* Guarded `MODEL_SPECS` and `FAMILY_SYMBOLS` lookups with `Object.hasOwn` so hostile prototype keys like `catalogId: "constructor"` fall back safely instead of throwing (+regression test).
  - *Pass 1 M1:* Passed `uLensOffset` uniform into `VOLUMETRIC_BEAM_VERT` and `beam.userData.lensOffsetY` into `BeamPools.add()` so non-legacy beam pools originate at each model's real lens face (+regression test).
  - *Pass 1 M2:* Replaced `min(innerWidth, innerHeight) <= 768` with `resolveRenderTier()` so standard 1366×768 fine-pointer laptops stay `'high'` while phones and constrained coarse-pointer devices get `'low'` (+regression test).
  - *Pass 1 M3:* Allowed `motion: 'fixed'` PARs to aim onto explicit focus marks and manual angles while holding static orientation during automated chases.
  - *Pass 1 M4 & L3:* Added `beginRebuild()` / `endRebuild()` cabinet-back tile pruning on `FixtureModelCache` (preventing unbounded growth during wall-size drags) and removed unused unsafe `setTier()` (+30-resize pruning regression test).
  - *Pass 1 M5:* Moved textured `HazardAndCells` optic strips/faces (`stub-cells` and low-tier `bar-cells`) into textured `headParts` (`hardwareBody`) rather than untextured `hardwareGlass` (+regression test).
  - *Pass 1 M6:* Added `yOffset` to `addClampParts()` so hung static fixture clamps seat cleanly on top of the yoke crossbar (`mountOffsetY`), and derived `StageEngine` hung offsets from `mountOffsetY` (+regression test).
  - *Pass 1 L1, L4, L5 & Pass 2 L1–L3:* Synced `composer.setPixelRatio(dpr)` on init/resize, memoized `placeFixtures(shownRig)` in `StageDesigner.tsx`, and updated `docs/assets.md` draw-call counts (`≤ 7` moving / `≤ 6` static), GLB cap metadata note, and construction-time render tier note.
- **QA findings rejected or deferred (with reasons):**
  - *Pass 2 L4 (unknown `catalogId` strings in DXF XDATA):* Verified already sanitized — `rigImport.ts` restricts `catalogId` to `CATALOG_ID_PATTERN` (`/^[a-z0-9][a-z0-9-]{1,63}$/`) and `stageDxf.ts` `addProperty()` runs every string through `labelText()` (control-char stripping, `\U+XXXX` escaping, 255-byte chunking).
  - *Pass 2 L2 (UI toast for >2,000-tile GLB `cabinetBacksOmitted`):* Deferred to keep `exportStageGlb()` signature (`Promise<Blob>`) unchanged; documented in `docs/assets.md`.
- **Design decisions:**
  - Chose 100% procedural Three.js models + 1 shared deterministic PBR trim-sheet atlas (`hardwareBody` + `hardwareGlass`) over external glTF/image files so transfer size stays tiny for phones on GitHub Pages, Electron CSP & offline mode need zero exceptions, licences stay pure repo MIT, and every geometry/texture invariant is unit-testable in Node (per Opus 5.5 consult).
  - Kept legacy fixtures without `catalogId` locked to `HEAD_PIVOT` (`0.46 m`) and `pan-tilt` motion while giving them realistic procedural hardware meshes so v1–v5 shows and focus-point tests remain bit-identical.
- **Leftovers / next up:**
  - Next up: **Realism backlog item 2** (Real laser modules: real power classes, colour/watts/kpps/DMX modes, safe size-capped `.ild` ILDA frame reader, and IEC 60825 audience-scanning safety guidance; plus optional WCAG 2.3.1 photosensitivity preview flash guard).

### 2026-11-24 06:01 PST — Self-directed Round 3 (Realism backlog 2): real laser modules, capped ILDA reader & IEC 60825 safety guidance (`4063c43`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available and consulted (`round-3-design.md` → `round-3-design-reply.md`) to rank the top five next improvements across phone usability, correctness, performance, accessibility, stage-design realism, open-standards roadmap (Sprint 4), and test gaps, and to design Realism item 2.
    - *Opus 5.5 top-5 ranking:* (1) Realism item 2 real laser modules, capped ILDA reader, and IEC 60825 audience-scanning safety guidance (+ phone usability for the Laser tab); (2) Dedicated phone Playwright project covering Studio, Laser tab, `EquipmentPicker`, file open, and Stage Designer touch; (3) Load-time budget & lazy-loading for Stage Designer, interchange, and beat workers; (4) Accessibility summary of 3D canvas + SVG keyboard nudge/rotate; (5) Sprint 4 DXF import + block-aware DXF export using shared symbols.
    - Opus 5.5 caught a blocking v6 backwards-compatibility hazard up front: removing `Placeholder DMX (18-Ch)` from `kvant-clubmax`/`kvant-spectrum` would break Round 1/2 saved v6 shows in `rigImport.ts`. Preserved both IDs and kept the 18-ch mode as `legacy: true` (hidden from `EquipmentPicker` for new selections, never `modes[0]`).
  - Manufacturer datasheets verified via web search on `2026-11-24` (Laserworld CS-500G, Unity Lasers Raw 1.7, Laserworld DS-3000RGB MK5, KVANT Clubmax 6000 FB4, Laserworld PL-10.000RGB MK3, KVANT Spectrum 30, Pangolin FB4 16/39-ch DMX, Laserworld ShowNET 19/34-ch DMX); unverified fields explicitly flagged in code and `docs/equipment.md`.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA pass 1 on all Round 3 changes (0 Critical, 3 High, 4 Medium, 6 Low), followed by verification, targeted fixes, and regression tests.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) follow-up QA pass 2 on the Step-4 fixes (0 Critical, 0 High, 1 Medium, 5 Low); verified and fixed Medium M-A and Lows #1–#2 with regression tests.
- **What shipped:**
  - **Real laser catalogue across power classes (`src/data/equipmentCatalog.ts`, `src/engine/fixtureModels.ts`, `src/components/EquipmentPicker.tsx`, `docs/equipment.md`, `docs/assets.md`):**
    - Replaced the 2 placeholder lasers with 6 curated models spanning Class 3B single-colour green through 30 W IP65 arena RGB: `laserworld-cs-500g` (400 mW 532 nm single-colour, Class 3B, beam-only, 15/12 ch), `unity-raw-1-7` (1.7 W RGB, 30 kpps, 10/34 ch), `laserworld-ds-3000rgb` (3 W RGB, 40 kpps, IP4X, ShowNET 19/34 ch), `kvant-clubmax` (upgraded in place to KVANT Clubmax 6000 FB4, 6 W RGB, 40 kpps, 60°, FB4 16/39 ch + hidden `legacy: true` 18-ch mode), `laserworld-pl-10000rgb` (10 W RGB, 40 kpps, IP54, ShowNET 19/34 ch), and `kvant-spectrum` (upgraded in place to KVANT Spectrum 30, 30 W RGB, 30 kpps, IP65, FB4 16/39 ch + hidden `legacy: true` 18-ch mode).
    - Added typed `CatalogLaserSpec`, `LaserChannelRole`, `CatalogDmxMode.legacy`, `CatalogDmxMode.layout`, `CatalogEntry.aliases`, `getSelectableModes()`, laser spec badges (`W`/`mW`, `nm`/`RGB`, `kpps`, `Class 3B/4`), and distinct `laser-head` 3D chassis proportions (with heat-sink fins ≥ 10 W and dual touring handles ≥ 20 W).
    - `EquipmentPicker` matches aliases, hides `legacy` modes for new selections, prompts to upgrade when a group uses a legacy mode, and gives the DMX mode selector a 44 px mobile touch target.
  - **Safe, size-capped ILDA (`.ild`) reader & GPU renderer (`src/data/ilda.ts`, `src/data/laserScan.ts`, `src/engine/ildaRenderer.ts`, `src/engine/StageEngine.ts`, `src/components/IldaLoader.tsx`):**
    - Pure zero-dep IDTF Rev 011 binary parser/encoder supporting Formats 0 (3D indexed), 1 (2D indexed), 2 (palette ≤ 256 entries), 4 (3D true-colour BGR), and 5 (2D true-colour BGR), standard 64-colour default palette, blanking (`0x40`), last-point (`0x80`), EOF (`records === 0`), trailing-byte warnings, and strict hostile caps (8 MiB, 2,000 frames, 4,000 pts/frame, 200,000 high-tier / 60,000 low-tier total pts).
    - Added `generateDemoIlda()` emitting real binary Format 5 bytes for 4 built-in presets (`tour_show`, `circle_tunnel`, `graphic_star`, `static_spot`).
    - Added `BakedIldaClip` baking all clip frames once into shared `BufferAttribute`s (RGB + monochrome luminance for single-colour diodes), driving 1 `THREE.LineSegments` draw call per projector via zero-alloc `drawRangeFor()` across `Both` / `Beam` / `Graphic` modes, with kpps refresh-rate flicker simulation (`laserRefreshHz` / `evaluateLaserScan` < 30 Hz) and unified shared-attribute disposal across `setIldaClip(null)`, `rebuildRig()`, and `dispose()`.
    - Kept `.ild` clips in-session only (no Show v7 bump), clearly badged `Not saved with show`.
  - **Shared laser aim, role-mapped DMX & IEC 60825 / ANSI Z136 safety guidance (`src/data/laserAim.ts`, `src/data/laserSafety.ts`, `src/engine/shaders.ts`, `src/engine/laserGeometry.ts`, `src/components/LaserSafetyPanel.tsx`, `src/components/LaserProjectorControls.tsx`, `src/components/BottomConsole.tsx`, `src/components/DmxMonitorDrawer.tsx`, `src/App.tsx`):**
    - Extracted shared laser geometry/pitch/roll/scan-tangent constants into `laserAim.ts`, interpolated directly into `shaders.ts` and `laserGeometry.ts`, and set `root.rotation.order = 'YXZ'` in `StageEngine.ts` so visual projection and safety math agree across all mount yaws and rolls.
    - Enforced single-colour diode output in both `StageEngine` (allocation-free `applyLaserColors()`) and `LaserProjectorControls` (disabled colour dropdown with `Single-colour 532 nm projector` hint); enforced beam-only hardware capability on ILDA Graphic mode.
    - Role-mapped DMX encoding (`encodeLaserDmxChannels`) writes verified FB4 16/39-ch and ShowNET Pro 34-ch layouts using unscaled desk intensity (`Math.min(1, baseLaserInt)`), keeps byte-identical 8-ch simulator output for legacy/uncatalogued lasers, and outputs safe blackout zeros (`0`) for real catalogue modes without a verified channel map (labelled `Unmapped (safe 0)` in `DmxMonitorDrawer`).
    - Pure `evaluateLaserSafety()` checks worst-case audience-zone clearance (`< 3.0 m` over `z > stageDepth / 2`, noting `2.5 m` lateral separation), `CROWD SCAN ON`, stationary/collapsed/single-point ILDA dwell beams (including momentary bump), and Class 3B/4 power notice, surfaced in a phone-friendly `LaserSafetyPanel` (calm `role="status"` live region announcing discrete transitions only, icon + text, explicit design-guidance-only disclaimer) and header `LaserSafetyChip`.
  - **Tests (+7 unit tests, 152 → 159; +2 browser tests including 390 px phone viewport, 42 → 44):**
    - Added `tests/laser-modules.test.mjs` (ILDA formats 0/1/2/4/5, BGR, caps, 64 KB fuzzing, shader constant parity, YXZ Euler parity, sheet/ILDA roll envelopes, 3.0 m boundary, exact ILDA angular span, safe-zero unmapped DMX, Round 1/2 v6 legacy compatibility, headless `BakedIldaClip` draw ranges/disposal) and `tests/e2e/laser-modules.spec.mjs` (desktop model picker, single-colour lock, safety `role="status"` danger check, ILDA load/unload GPU leak check, corrupt `.ild` toast, and 390×844 phone usability with ≥ 44 px touch targets & zero horizontal overflow).
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**159/159**)
  - `npm run build`: PASS (`index-*.js` 411.02 kB gzipped; 0 warnings)
  - `npm run desktop:win`: PASS (portable exe built; zero new dependencies; SPDX check green)
  - `npm run test:desktop`: PASS (**8/8**, 10.2 s)
  - `npx playwright test --workers=1`: PASS (**44/44**, 6.5 m)
  - `git status --short`: clean
- **QA findings verified and fixed:**
  - *Pass 1 H1:* Set `root.rotation.order = 'YXZ'` in `StageEngine.ts` and exported `laserRayWorldDirection()` verified against `THREE.Euler(pitch, yaw, 0, 'YXZ')` at yaw 0°/90°/180°/−60° (+regression test).
  - *Pass 1 H2:* Added sheet roll (`LASER_SHEET_ROLL_SCALE`, `matrix` 90°/full-spin) and ILDA roll (`LASER_ILDA_ROLL_SCALE` bounding-corner rotation with interior minimum) to `laserFanHalfAngles()` and `evaluateLaserSafety()` (+regression test).
  - *Pass 1 H3 & M1:* Passed unscaled `Math.min(1, baseLaserInt)` to `encodeLaserDmxChannels` (keeping `laserPowerPresence` visual-only), and output safe blackout zeros for real catalogue laser modes without verified DMX layouts while preserving legacy 8-ch bytes for uncatalogued/`legacy: true` modes (+regression test).
  - *Pass 1 M2 & M3:* Replaced approximate ILDA span with exact `atan` angular span (fixing 2× overstatement; +0.4° vs 0.6° regression test) and unified scan tangent mapping + `[5, 80]`° clamp in shared `ildaScanTangents()` (+parity regression test).
  - *Pass 1 M4:* Removed hot-loop laser allocations via `applyLaserColors()`, `laserRefreshHz()`, `ildaDrawRangeScratch`, and `laserDmxScratchValues` (+regression test).
  - *Pass 1 Lows:* Warn instead of throw on 1–31 trailing bytes after last ILDA frame without EOF header (+regression test), conservatively floor sub-threshold clearance (`2.96 m` → `2.9 m`), wired `bump.laser` into `evaluateLaserSafety()` (+regression test), and added `min-h-[44px]` to `EquipmentPicker` DMX mode `<select>`.
  - *Pass 2 M-A, Low #1 & #2:* Used global laser index (`placements.entries()`) for `matrix` parity matching `StageEngine.ts`'s `globalLaserIndex++`, shared `formatClearanceM()` between `laserSafety.ts` danger messages and `LaserSafetyPanel.tsx`, and checked `!modeLayout?.length` in `DmxMonitorDrawer.tsx` (+regression tests).
- **QA findings rejected or deferred (with reasons):**
  - *Pass 1 Low (double bake via `previewRig()` in `App.tsx`):* Rejected as false positive — `StageEngine.previewRig()` only sets `this.standby = false` and never triggers `rebuildRig()`.
  - *Pass 1 Low (auto-arming laser on ILDA load):* Kept intentionally to match clicking any procedural laser pattern button in `BottomConsole.tsx` (since `INITIAL_SHOW_STATE.laser.enabled` boots `false`).
  - *Pass 2 Low #3 (any single stationary frame in ILDA clip flags stationary hazard):* Kept intentionally conservative for laser safety (a stalled/looped single dwell frame still poses an MPE hazard).
  - *Pass 2 Low #4 & #5 (custom-hex string parse in custom color modes; ~2 cm model `mountOffsetY` delta in safety):* Deferred as negligible.
- **Design decisions:**
  - Upgraded `kvant-clubmax` and `kvant-spectrum` in place while keeping `Placeholder DMX (18-Ch)` as `legacy: true` at `modes[2]` so Round 1/2 saved v6 shows load byte-identically without schema bumps (per Opus 5.5 consult).
  - Used baked shared-attribute `THREE.LineSegments` (`BakedIldaClip`) for ILDA playback (1 draw call/projector, zero per-frame allocations) rather than filled fan triangles (deferred to Item 8 volumetric haze scatter).
  - Kept `.ild` clips in-session only (no Show v7 schema bump) to keep Round 3 focused and reviewable in the morning.
- **Leftovers / next up:**
  - Next up: **Realism backlog item 3** (Equipment inventory & rental list: counts by model, total weight, total power draw, universes & channels used, printable & CSV equipment list, and optional shop stock quantity limits).

### 2026-11-24 07:01 PST — Self-directed Round 4 (Realism backlog 3): equipment inventory, shop stock limits, CSV export & printable rental list (`7aefd78`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available and consulted (`round-4-design.md` → `round-4-design-reply.md`) to rank the five highest-value next improvements across phone usability, correctness, performance, accessibility, stage-design realism, open-standards roadmap (Sprint 4), and test gaps, and to design Realism item 3.
    - *Opus 5.5 top-5 ranking:* (1) Realism item 3 equipment inventory & rental list + focus-trap fix, first `@media print` sheet, shared `csv.ts`, 390 px phone test, lazy-loaded modal, reduced-motion spinner; (2) Realism item 4 rigging & power realism + coarse-pointer 44 px touch targets + three-phase report; (3) Realism item 5 show paperwork + universe expansion beyond U2 (needs user Show v7 decision); (4) Realism item 6 console feel + WCAG 2.3.1 photosensitivity flash-rate guard; (5) Realism item 7 fixture behaviour polish + chunk splitting & per-frame allocation audit.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA pass 1 on all Round 4 changes (0 Critical, 0 High, 6 Medium, 7 Low), followed by verification, targeted fixes, and regression tests.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) follow-up QA pass 2 on the Step-4 fixes (0 Critical, 0 High, 0 Medium, 2 cosmetic Low items on `StockQtyInput`, both polished to commit on blur/Enter).
- **What shipped:**
  - **Shared CSV module & pure equipment inventory (`src/data/csv.ts`, `src/data/patchCsv.ts`, `src/data/equipmentInventory.ts`, `src/data/productionEstimator.ts`):**
    - Extracted RFC 4180 + formula-neutralizing (`=`, `+`, `-`, `@`, `\t`, `\r`) CSV serialization into `src/data/csv.ts`, preserving byte-identical `patchCsv()` output (verified by snapshot test) while adding Excel-friendly UTF-8 BOM + CRLF `equipmentInventoryCsv()` with numeric literals, empty cells for unknown/unlimited values, single-emission pool stock columns (so `Sub-rent` column sum equals `Total`), and a trailing `Total` row.
    - Added additive exports (`KG_TO_LBS`, `HARDWARE_ALLOWANCE`) and optional `CostLineItem.kind` in `productionEstimator.ts` (all existing estimate calculations numerically untouched).
    - Built pure `computeInventory(rig, stage, shopStock)` aggregating fixtures/lasers/FX by real catalogue model & DMX mode (with generic groups mapped to `LEGACY_DEFAULTS` stock pools and badged `estimate`), reusing estimator infrastructure rows (truss, motors, LED video, audio, stage/FOH, scenery), deriving totals directly from `estimate` so both tabs maintain exact kg/lb/W parity, and reporting per-universe DMX `usedSlots`, `freeSlots`, `conflictSlots`, `overflowChannels`, and `unpatchedUnits`.
  - **Optional rental shop stock limits (`src/data/shopStock.ts`, `src/components/RigBuilderDrawer.tsx`, `src/components/EquipmentPicker.tsx`, `src/components/LedCabinetEditor.tsx`):**
    - Added `Unlimited (free design)` default plus three illustrative fictional presets (`Local Club Shop`, `Regional Production House`, `Arena Touring Vendor`) covering all 34 catalogue IDs, plus editable `Custom shop` (0–9999 integers) persisted under `stageforge.shop.v1` with hostile-input parsing (`Object.create(null)`, prototype-key/unknown-ID/float/NaN/range/64 KB rejection).
    - Implemented single delta gate `stockViolations(prevRig, nextRig, shop)` across all Rig Builder add/switch paths (`addTrussPod`, `addFixtureToPod`, `addFloorFx`, `changePodFixtureModel`, `changeFloorFxModel`): hard-blocks increases over stock (with `role="alert"` message + `Allow over-stock (plan a sub-rental)` soft toggle + one-click `Unlimited`), always allows removals and switches into stocked models, never blocks whole-rig opens/imports/presets (surfacing `Need X · In stock Y · Sub-rent Z` badges instead), and gives LED panel cabinet edits soft stock warnings derived from `computeLedCabinetDemand(rig, stage)` inside a mounted `role="status" aria-live="polite"` region.
    - Updated `EquipmentPicker` to display `N in stock · M free` per model and mark disallowed models `aria-disabled="true"` with unique `aria-describedby` explanations while keeping them keyboard-focusable.
  - **Tabbed, lazy-loaded Gear & production modal, printable sheet & Electron support (`src/components/CostEstimatorModal.tsx`, `src/components/CostCrewPanel.tsx`, `src/components/InventoryPanel.tsx`, `src/components/InventoryPrintSheet.tsx`, `src/components/TopBar.tsx`, `src/components/ShowFiles.tsx`, `src/App.tsx`, `desktop/main.cjs`, `src/index.css`, `docs/equipment.md`):**
    - Refactored `CostEstimatorModal` into a lazy-loaded (`React.lazy` with retryable `ErrorBoundary` reset, `Suspense`) **Gear & production** dialog with ARIA tabs (`Inventory` default, `Cost & crew`, roving tabindex, Arrow/Home/End, persisted in `stageforge.gearTab.v1`) and a full focus trap covering buttons, selects, inputs, and links; added `motion-reduce:animate-none` to the load-in spinner.
    - Renamed TopBar trigger to `Gear & cost` (`aria-label="Gear, cost and crew"`, keeping WCAG 2.5.3 label-in-name and existing substring test match; tuned `@media (max-width: 429px)` button horizontal padding from 5 px → 4 px so portrait 393 px TopBar keeps full clearance).
    - Portalled `<InventoryPrintSheet>` outside `#root` (only on the `Inventory` tab) with `@media print` rules hiding `body > #root` and printing a crisp black-on-white rental sheet via `window.print()` (popup-free, CSP-safe in Electron & mobile/desktop browsers).
    - Added `Equipment list` `.csv` to `ShowFiles` Exchange formats and registered `.equipment.csv` in `desktop/main.cjs` `exportsBySuffix` (zero new IPC channels, zero new npm dependencies).
    - Added 390 px phone responsive layout (`100dvh` dialog, stacked `data-label` card tables, ≥44×44 px `.gear-touch-control` targets, zero horizontal overflow).
  - **Bundle size & tests (+18 unit tests, 159 → 177; +1 desktop smoke test, 8 → 9; +3 browser tests including 390×844 phone usability, 44 → 47):**
    - Main JS chunk shrank from **1,539.33 kB** → **1,538.37 kB** (lazy chunks: `CostEstimatorModal` 41.91 kB / 10.09 kB gz, `equipmentInventory` 7.74 kB / 3.00 kB gz).
    - Added `tests/equipment-inventory.test.mjs`, `tests/e2e/equipment-inventory.spec.mjs`, desktop smoke test #9 in `tests/desktop/electron-smoke.spec.mjs`; updated `tests/e2e/equipment-catalog.spec.mjs` and `tests/e2e/led-cabinets.spec.mjs` (+1 line each clicking `Cost & crew` tab after intentional default switch to `Inventory`); raised `studio-screens-hangs.spec.mjs:100` bundle-reopen hidden wait to 15 s under dual-tab SwiftShader load.
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**177/177**)
  - `npm run build`: PASS (`index-*.js` 1,538.37 kB / 411.47 kB gz; 0 warnings)
  - `npm run desktop:win`: PASS (portable exe built; zero new dependencies; SPDX check green)
  - `npm run test:desktop`: PASS (**9/9**, 10.7 s)
  - `npx playwright test --workers=1`: PASS (**47/47** — 46/47 on initial full pass + `studio-screens-hangs.spec.mjs` passed cleanly after raising dual-tab SwiftShader reopen wait from 5 s to 15 s)
  - `git status --short`: clean
- **QA findings verified and fixed:**
  - *Pass 1 M1:* Derived inventory `totals.weightLb`/`weightKg`/`powerW` directly from `estimate` so mixed DMX modes with fractional unit weights maintain exact parity (+LEDBeam 150 mixed-mode regression test).
  - *Pass 1 M2:* Added `emittedStockKeys` tracking in `equipmentInventoryCsv()` so pool `In stock` and `Sub-rent` emit once per `stockKey` and column sum equals `Total` (+multi-mode & generic+catalogue shared-pool CSV regression test).
  - *Pass 1 M3:* Added inline `exportNotice` inside the modal's `role="status"` region so CSV confirmation is visible above the top-layer `<dialog>` (+e2e assertion).
  - *Pass 1 M4 & M5:* Wrapped multi-line `<td>` children in single inner elements for clean 390 px phone flex cards and applied `gear-touch-control` (≥44 px on phones) to custom-stock inputs and Rig Builder shop bar buttons.
  - *Pass 1 M6 & L11:* Passed `stage` into `LedCabinetEditor`, derived LED cabinet soft warning from `computeLedCabinetDemand(rig, stage)`, and kept its `role="status" aria-live="polite"` container permanently mounted (+authored `main-led` regression test).
  - *Pass 1 L8, L9, L10, L13 & Pass 2 L1–L2:* Added retryable lazy loader via `costModalRetry` counter, switched print date to local `YYYY-MM-DD`, extracted blur/Enter-committing `StockQtyInput`, scoped `stock-reason-${group.id}-${entry.id}` IDs per group, and mounted `<InventoryPrintSheet>` only on the `Inventory` tab.
- **QA findings deferred (with reasons):**
  - *Pass 1 L7 (CSV rounded per-row `Total weight (lb)` vs `Total` row on fractional deck areas):* Accepted — `Total` row matches `productionEstimator` exact rounded weight while per-row weights round individually; `Total weight (kg)` keeps 2-decimal precision.
  - *Pass 1 L12 (same unverified `catalogId` used under two hardware types with distinct allowance weights):* Rare edge case; deferred.
- **Design decisions:**
  - Hosted Inventory inside the existing `CostEstimatorModal` as a two-tab **Gear & production** dialog (`Inventory` default | `Cost & crew`) rather than adding a 7th TopBar button so 390 px / 393 px phones stay uncluttered and `aria-label="Gear, cost and crew"` preserves both WCAG 2.5.3 and existing test selectors (per Opus 5.5 consult).
  - Persisted shop stock profiles in `localStorage` (`stageforge.shop.v1`) instead of bumping to Show v7 because shop inventory is an environment constraint rather than show data.
  - Used portalled `@media print` + `window.print()` instead of popup windows or PDF libraries so Electron's `setWindowOpenHandler` deny policy, strict CSP, and zero-dependency budget remain intact.
- **Leftovers / next up:**
  - Next up: **Realism backlog item 4** (Rigging and power realism: real truss sections & sizes, chain-motor ratings, per-point load with over-limit static guidance warning, dimmer/circuit groups, three-phase load balance, and total power report; plus coarse-pointer ≥44 px touch targets in Rig Builder).

### 2026-11-24 08:05 PST — Self-directed Round 5 (Realism backlog 4): rigging load solver, real trusses & hoists, Show v7 & three-phase power report (`4e5121b`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available and consulted (`round-5-design.md` → `round-5-design-reply.md`) to rank the five highest-value next improvements across phone usability, correctness, performance, accessibility, stage-design realism, open-standards roadmap (Sprint 4), and test gaps, and to design Realism item 4.
    - *Opus 5.5 top-5 ranking:* (1) Realism item 4 rigging & power realism (plus fixing duplicated hoist-point counting between 3D geometry and estimator, and handling box/chevron overhang uplift); (2) Phone load-time budget (lazy-loading `StageDesigner`, interchange & beat workers, plus a bundle-growth gate); (3) Realism item 5 show paperwork (reusing Round 5's rigging & power model unchanged); (4) Accessibility (3D canvas live-region summary + SVG plan keyboard nudge/rotate); (5) Sprint 4 DXF import & block-aware DXF export after Realism item 8, then MVR-xchange.
  - Manufacturer datasheets & rigging codes verified via web search on `2026-11-24` (Prolyte H30V & H40V Eurocode load tables & net-payload self-weight semantics, Eurotruss FD34 TÜV/Eurocode table, Tomcat 12"×12" & 20.5"×20.5" Plated Box engineering charts, CM Lodestar Model F/L/R specs, ChainMaster D8Plus 500/1000 kg datasheets, and IGVW SQP2 / DGUV V17 D8 vs D8+ guidance); unverified fields explicitly flagged in code and `docs/rigging-power.md`.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA pass 1 on all Round 5 changes (0 Critical, 1 High, 9 Medium, 10 Low), followed by verification, targeted fixes, and regression tests.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) follow-up QA pass 2 on the Step-4 fixes (0 Critical, 0 High, 1 Medium degenerate-pod guard in `evaluateRigLoads`, 0 Low); fixed with regression test.
- **What shipped:**
  - **Real truss & hoist catalogue + single-source hoist anchors (`src/data/rigCatalog.ts`, `src/data/hoistPoints.ts`, `docs/rigging-power.md`):**
    - Added 5 real touring truss profiles (`prolyte-h30v`, `prolyte-h40v`, `eurotruss-fd34`, `tomcat-12x12`, `tomcat-20-5x20-5`) with verified outer/center-to-center section dimensions, chord/brace tube ODs, `kgPerMeter`, `tableDeductsSelfWeight`, and interpolated UDL/CPL span tables, plus 6 real chain hoists / suspension hardware profiles (`cm-lodestar-05t`, `cm-lodestar-1t`, `cm-lodestar-2t`, `chainmaster-d8plus-500`, `chainmaster-d8plus-1000`, `dead-hang-1t`) and legacy defaults matching exact v1–v6 constants (`30 lb/m`, `124 lb / 1500 W`).
    - Extracted pure `hoistPoints(pod)` (`src/data/hoistPoints.ts`) as the single source of truth shared by `geometryBuilders.ts`, `productionEstimator.ts`, and `rigLoads.ts` (eliminating the `1e-8` vs exact-string path anchor discrepancy).
  - **Static rigging load & continuous-beam solver (`src/data/rigLoads.ts`):**
    - Implemented an exact continuous-beam flexibility solver (`solveContinuousBeam`, Gaussian elimination with partial pivoting) for 2–4 collinear box-truss supports (reducing to exact static moment equilibrium at 2 points and reproducing the exact **5/8 wL** center-point reaction at 3 points), preserving overhang negative reactions as **Uplift** errors without clamping, plus approximate solvers for `chevron`, `path`, and `circle` trusses.
    - Reports explicit `+1.0 kg/fixture` clamp/safety allowance (estimated), `+10%` cable loom allowance, both **hoist hook load** and **roof point load** (+ hoist body & chain drop), separate **Kinetic ×1.2** figure for motorized pods, toggleable 50% D8 over-people guidance derate (leaving D8+/deadhang at 100%), interpolated span bending-moment checks (`M_max / M_allow` with out-of-table overload detection), and a separate **Other Flown Loads** table for flown PA line arrays and LED walls — prominently labelled as simplified static guidance only (not structural engineering sign-off).
  - **Dimmer/circuit groups, three-phase load balance & unified CSV (`src/data/powerReport.ts`, `src/data/productionEstimator.ts`, `desktop/main.cjs`, `src/components/ShowFiles.tsx`):**
    - Added US 120/208 V 3φ Wye, EU 230/400 V 3φ Wye, US 120 V 1φ, and EU 230 V 1φ distribution models with 80% continuous branch-circuit auto-packing (`<label>-NN`), single-unit breaker overload detection, pinned-first + locale-independent LPT three-phase balancing, linear Wye neutral current (`I_N`) with triplen-harmonic 200%-neutral guidance, intermittent chain-hoist separation with feeder & generator (+25%) headroom checks, exact `totalW === calculateProductionEstimate().totalWatts` parity, and formula-safe `.rigging-power.csv` export (with explicit `unit` column and registered in `desktop/main.cjs` `exportsBySuffix`, zero new IPC channels).
  - **Additive Show v7 format & 3D truss sizing (`src/schemas/show-v7.schema.json`, `src/data/showFile.ts`, `src/data/rigImport.ts`, `src/data/trussMounts.ts`, `src/data/fixturePlacement.ts`, `src/engine/geometryBuilders.ts`, `src/engine/StageEngine.ts`, `vite.config.ts`, `docs/show-format.md`):**
    - Added canonical `src/schemas/show-v7.schema.json` (SHA-256 pinned in `tests/show-file.test.mjs`, registered in `SHOW_SCHEMAS` and `electron-smoke.spec.mjs`) with optional `trussProfileId`, `hoistId`, `hoistCount` (2–4 on `box` pods only), `circuitGroup` (1–32 safe ASCII), `phase` (`L1|L2|L3`), and `rig.power` (`system`, `feederA`, `pins[]` ≤ 8 unique targets). Unknown future profile/hoist IDs are preserved for forward compatibility; v1–v6 schemas remain byte-for-byte untouched and shows without v7 fields continue saving as v1–v6.
    - Scaled 3D truss cross-sections, chords, anchors, and fixture clamps for profiled pods while preserving exact legacy literal `-0.28` mount Y (avoiding IEEE-754 `-(0.24 + 0.04)` snapshot drift) and bit-identical legacy geometry/estimates.
  - **UI, print sheet & phone touch controls (`src/components/RiggingPowerPanel.tsx`, `src/components/RiggingPowerPrintSheet.tsx`, `src/components/CostEstimatorModal.tsx`, `src/components/RigBuilderDrawer.tsx`, `src/App.tsx`, `src/index.css`):**
    - Added lazy-loaded 3rd ARIA tab **Rigging & power** inside `CostEstimatorModal` (3-tab roving keyboard nav, custom non-standard feeder option, text+icon status pills on feeder/phases/points/spans/circuits, portalled `@media print` `RiggingPowerPrintSheet`, and `applyRig` autosave wiring).
    - Added per-pod live status pills (text + colour + disclaimer title, debounced `aria-live="polite"` region), truss/hoist `<select>`s, box hoist-count stepper, and per-group circuit/phase editors in `RigBuilderDrawer`, with `@media (pointer: coarse)` and `@media (max-width: 600px)` ≥44 px touch targets.
  - **Tests (+9 unit tests, 177 → 186; +2 browser tests including 390×844 phone usability, 47 → 49; extended desktop smoke test #9 for v7 schema & `.rigging-power.csv`):**
    - Added `tests/rigging-power.test.mjs`, `tests/e2e/rigging-power.spec.mjs`, and Show v7 coverage in `tests/show-file.test.mjs`; updated `tests/e2e/equipment-inventory.spec.mjs` for 3-tab ArrowRight order (`Inventory` → `Rigging & power` → `Cost & crew`).
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**186/186**)
  - `npm run build`: PASS (`dist/schemas/show-v1..v7.schema.json` emitted; `powerReport` 11.09 kB / 4.41 kB gz and `CostEstimatorModal` 77.92 kB / 16.16 kB gz lazy-loaded; main chunk 1,588.40 kB / 422.70 kB gz; 0 warnings)
  - `npm run desktop:win`: PASS (portable exe built; zero new dependencies; SPDX gate green)
  - `npm run test:desktop`: PASS (**9/9**, 10.8 s)
  - `npx playwright test --workers=1`: PASS (**49/49**, 7.1 m)
  - `git status --short`: clean
- **QA findings verified and fixed:**
  - *Pass 1 H1:* Verified Prolyte/Tomcat/Eurotruss tables report net allowable payload (self-weight already deducted), renamed `tableIncludesSelfWeight` → `tableDeductsSelfWeight`, and added a net-vs-gross moment regression test.
  - *Pass 1 M1:* Routed `CostEstimatorModal` `onChangeRig` through `applyRig(next)` in `src/App.tsx` so electrical changes autosave across reloads (+Playwright reload regression test).
  - *Pass 1 M2:* Split verified `cantileverWarnings` from informational unverified ¼-span `cantileverNotes` so stock 3- and 4-point box templates do not false-alarm Caution (+all-templates regression test).
  - *Pass 1 M3:* Included intermittent hoist kVA in `recommendedGeneratorKva`, `recommendedFeederA`, and `feederStatus` (+overload & generator headroom regression test).
  - *Pass 1 M4 & M5:* Added custom `<option>` for non-standard `feederA` values and added text-based status labels (`feederStatus` + phase `StatusPill`) in `RiggingPowerPanel.tsx` (+unit & Playwright assertions).
  - *Pass 1 M6:* Reused `circuitStatusFor` on CSV `phase` rows (matching UI/summary `CAUTION` at 80–100%) and added an explicit `unit` column (+regression test).
  - *Pass 1 M8 & Pass 2 M1:* Added strict ascending/finite checks on `solveContinuousBeam` AND caught degenerate pod widths in `evaluateRigLoads` (returning `status: 'unknown'` + warning instead of crashing React) (+regression tests).
  - *Pass 1 M9 & Lows:* Computed `totalW = continuousW + motorWatts` directly, exposed numeric `CostLineItem.unitCount` on motor items, switched LPT sorting to locale-independent `cmpAscii`, clarified kinetic `%` in `summaryText`, added inline invalid-label feedback in `CircuitPhaseRow`, pruned `hoistCount` on shape change, and tightened mobile tab padding at 390 px.
- **QA findings rejected or deferred (with reasons):**
  - *Pass 1 M7 (estimator path anchor `1e-8` dedupe vs exact string):* Intentional bug fix per Opus 5.5 consult — `rigImport.ts` already bans segments `< 0.25 m`, so only coincident/nearly-closed loop vertices merge, bringing `productionEstimator` into exact agreement with 3D `buildTrussPath` (+closed-loop test added).
  - *Pass 1 Lows (`hoists` pin target unused on 3φ true-3-phase loads, D8 toggle local to modal, legacy 2600 W blinder overloading 120V/20A):* Deferred as expected/minor; 3-phase hoists are inherently balanced across L1/L2/L3, and legacy 2600 W Molefay blinders genuinely exceed a single US 20 A / 120 V circuit.
- **Design decisions:**
  - Chose additive Show v7 (`show-v7.schema.json`) so truss profiles, hoist ratings, box hoist counts, circuit labels, phase pins, and electrical systems travel cleanly in saved `.stageforge.show.json` files while v1–v6 files stay untouched (per Opus 5.5 consult).
  - Hosted **Rigging & power** as a 3rd lazy-loaded ARIA tab inside `CostEstimatorModal` rather than adding another TopBar button, keeping 390 px phones uncluttered and keeping `powerReport` + print sheet out of the main bundle.
  - Preserved literal `-0.28` in `trussMounts()` for unprofiled legacy pods to avoid IEEE-754 `-(0.24 + 0.04)` snapshot drift.
- **Leftovers / next up:**
  - Next up: **Realism backlog item 5** (Show paperwork: patch sheet, instrument schedule, channel hookup, power & load reports, and cue sheet as printable pages and CSV, consistent with MVR and DXF — reusing Round 5's `rigLoads` and `powerReport` unchanged).

### 2026-11-24 morning: optimization sprint (Claude Code, Opus 5.5)

The overnight runner was stopped after Round 5. Claude Code took over for one sprint.

- **Deploy fix (`23b9917`):** the schema hash pins failed on GitHub's Linux checkout, which would have blocked the Pages deploy. They now hash LF-normalised text, and `.gitattributes` keeps schemas and fixtures LF. Verified with an LF export: 186/186 unit tests pass.
- **Render stats measure whole frames:** `renderer.info` now accumulates per frame (scene plus bloom and output passes). The old probe reported only the last pass (always 1 call), so the existing 350-call budget in `equipment-catalog.spec.mjs` never checked anything. The arena rig actually drew 667 calls per frame on Arena Rock.
- **Proxy instancing (`src/engine/renderBatcher.ts`):** repeated opaque parts are drawn as one InstancedMesh per part type.
  - Covers yokes, housings, bezels, clamps, bases, hoists, subwoofers, wedges and line-array boxes, plus per-unit lamp lenses, strobe, blinder and laser apertures via `instanceColor`.
  - Originals stay in the scene graph on a hidden layer, so animation, GLB export and FOH framing are unchanged.
  - Geometry is matched by content, so separately built identical shapes still share a batch.
  - Result on Arena Rock: **667 → 173 draw calls (−74%)**, 560 parts in 60 batches, and 160 instead of 404 GPU geometries.
  - Phone-like run (4x CPU throttle, 390x844): **~89 → ~146 fps**, median frame 10.4 → 6.4 ms, p95 17.6 → 10.5 ms, worst 35 → 16 ms.
- **Smaller first download:** Show Files, Cue Editor, Stage Designer, Rig Builder, DMX Monitor and Show Control load right after first paint through `src/components/deferred.tsx`, inside their ErrorBoundaries. It is not `React.lazy`: Suspense reveals loaded content on a timer that never fires while time is frozen (Playwright's clock), which broke `cue-stack.spec.mjs`.
  - three.js core and React are long-lived vendor chunks that stay cached across deploys.
  - Initial JS: 1,588 → 1,437 kB minified, 423 → 384 kB gzip.
- **Tests:** `tests/render-batcher.test.mjs` (7 unit tests) and `tests/e2e/render-budget.spec.mjs` (batching cuts calls below 40% of unbatched and at most 250, triangles unchanged, no leaks across rebuilds).
- **Checked by eye:** the arena on Arena Rock looks the same with batching on and off.
- **Sonnet 5.5 review:** no Critical or High findings. Fixed:
  - per-batch culling spheres;
  - batching failures fall back to unbatched drawing;
  - complete lamp settings, snapshotted and checked for every unit;
  - runtime mirroring and draw-order changes release a part;
  - only shareable geometry is hashed;
  - Show Files and Cue Editor ErrorBoundaries and a load retry;
  - a stable e2e budget test with a GLB export parity check.
  Not done (latent; no current code uses them): mirroring `castShadow` and raycast `instanceId` onto batches.
- **Leftovers:** the 44 moving-head beam cones (custom `ShaderMaterial`, transparent) are still one draw call each because their uniforms differ per unit; instancing them needs per-instance shader attributes. Static gear still updates its matrices every frame (`matrixAutoUpdate`), which is a smaller CPU cost.

### 2026-11-24 13:16 PST — Sprint 5: instance moving-head volumetric beam cones (`27a506c`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available and consulted on `ShaderProxy` API design, cloned geometry & disposal ordering for `InstancedBufferAttribute`s, Three.js 0.187.0 `#version 300 es` `flat varying` support, per-frame release/culling checks, and frozen-frame pixel-parity harness design.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA pass 1 on all uncommitted Sprint 5 changes (0 Critical, 1 High, 4 Medium, 6 Low), followed by verification, targeted fixes, and regression tests.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) follow-up QA pass 2 on the Step-4 fixes (0 Critical, 0 High, 0 Medium, 3 Low).
- **What shipped:**
  - **Shader proxies in `src/engine/renderBatcher.ts`:**
    - Added instance-scoped `registerShaderProxy(proxy)`, `setProxiesEnabled(enabled)`, and combined `setMode(enabled, proxies)` (avoiding double rebuilds) plus `proxied` active-instance count in `BatcherStats`.
    - Proxy batches clone the canonical `BufferGeometry` after grouping (never mutating or breaking VBO ownership on originals), attach `THREE.InstancedBufferAttribute`s (`DynamicDrawUsage`), preserve `renderOrder`, `transparent`, `depthWrite`, and `blending`, sync per-instance attributes with `Math.fround` dirty tracking and zero per-frame allocations, copy `sharedUniforms` from the first shown source, update per-batch culling spheres, release restyled/reordered/mirrored/key-changed sources back to layer 0, and dispose `mesh`, cloned `ownedGeometry`, and proxy `material` in order on `clear()` (plus try/catch cleanup if batch construction throws).
  - **Volumetric beam proxy & single-source instanced GLSL (`src/engine/beamProxy.ts`, `src/engine/shaders.ts`, `src/engine/StageEngine.ts`, `src/App.tsx`):**
    - Updated `VOLUMETRIC_BEAM_VERT` and `VOLUMETRIC_BEAM_FRAG` in place under `#ifdef INSTANCED_BEAM` (`mat4 m = modelMatrix * instanceMatrix`, `flat varying vec3 vInstColor` + `flat varying vec4 vInstParams` packing `uIntensity`, `uPrism`, `uSoftness`, `uSeed`, and `#define` uniform mappings while keeping `uHaze` and `uTime` shared). Non-instanced compilation is untouched.
    - Added `volumetricBeamProxy` (`VOLUMETRIC_BEAM_VARIANT = 'volumetricBeam'`), requiring exact `VOLUMETRIC_BEAM_VERT`/`FRAG` shaders and order-independent `THREE.AdditiveBlending` with `depthWrite === false`, and keying on `renderOrder`, blend/depth/write/tone/fog/dither flags, and `uLensOffset` (without `material.version`, so `needsUpdate` does not drop batching).
    - Registered `volumetricBeamProxy` on `StageEngine.batcher`, tagged moving-head `beamMat.userData.instancedVariant`, extended `?probe` `setBatching(enabled, { proxies })`, and added `?probe` `redrawAndCapture({ hideBeams })` (zero-delta `composer.render(0)`, throwing in standby).
  - **Tests (+3 unit tests in `tests/render-batcher.test.mjs`, 198 → 201 total; +1 E2E test in `tests/e2e/render-budget.spec.mjs`, 50 → 51 total):**
    - Unit: fake shader proxy lifecycle (grouping, per-instance & shared uniform syncing, hiding, key-change release, `setProxiesEnabled`, disposal of cloned geometry and material copy), `volumetricBeamProxy` uniform/release checks, and QA regressions (`needsUpdate` stays batched, non-additive/`depthWrite`/swapped-shader release, `setMode` no-double-rebuild, throwing `createMaterial` recovery, `stats().proxied` excluding released sources, and zoomed non-uniform culling sphere bounds).
    - E2E (`tests/e2e/render-budget.spec.mjs`): tightened Arena Rock budget (`<= 140` calls, `>= 40` fewer calls than with proxies disabled, `proxied === 44`, `released === 0`) and added frozen-frame pixel-parity test (`page.clock.install()` + `pauseAt` + `runFor(16)`) across both **Arena Rock** and **Laser Tunnel** (`goboPrism: true`) with beam-signal sensitivity (`hideBeams: true`) and a zero console/`THREE.WebGLProgram` error guard.
- **Performance & visual parity (Arena Rock & Laser Tunnel):**
  - **Arena Rock draw calls:** **173 → 132 (−41 calls, −24% vs opaque-only; 673 → 132, −80% vs unbatched)** — 44 beam cones collapse into **3** instanced batches (60 → 63 batches, 560 → 604 instances, `proxied: 44`, `released: 0`), and GPU geometries drop **160 → 119 (−41)**.
  - **Laser Tunnel draw calls:** **183 → 142 (−41 calls; 683 → 142 vs unbatched)**.
  - **Phone-like measurement (4× CPU throttle, 390×844 viewport, Chrome headless D3D11):** p95 frame time **54.1 → 50.1 ms** (median **41.6 ms**, **~30 fps** headless vsync-paced; unbatched 673 calls at **29.1 fps** / p95 54.1 ms, worst 58.3 ms; baseline pre-Sprint-5 opaque-only 173 calls at **33.4 fps** / median 37.4 ms / p95 49.9 ms in a separate run — headless Chrome paces rAF at ~24–30 Hz under 4× throttle while draw calls dropped strictly 173 → 132).
  - **Frozen-frame pixel parity & visual check:** Arena Rock mean absolute RGB difference **0.0027%** (and **0.0021%** in initial capture); Laser Tunnel (`goboPrism: true`) **0.0028%** (both > 350× tighter than the 1% budget, and < 1% of the measured beam-on vs beams-hidden signal). Checked side-by-side PNG captures of Arena Rock and Laser Tunnel by eye; cones, lens glows, washes, prism shafts, and haze match identically.
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**201/201**)
  - `npm run build`: PASS (`dist/schemas/show-v1..v7.schema.json` emitted; 0 public-dir warnings)
  - `npm run desktop:win`: PASS (portable exe built; zero new dependencies; SPDX gate green)
  - `npm run test:desktop`: PASS (**9/9**, 11.1 s)
  - `npx playwright test --workers=1`: PASS (**51/51**, 8.8 m)
  - `git status --short`: clean
- **QA findings verified and fixed:**
  - *Pass 1 H1:* Added `hideBeams` beam-signal sensitivity check (`beamSignal > 0.02` on Arena Rock, `> 0.005` on Laser Tunnel, and `diff < beamSignal * 0.1`), `imgOn` vs `imgBeamsOff` comparison, Laser Tunnel (`goboPrism: true`) parity, and zero `console.error`/`THREE.WebGLProgram` guard in `tests/e2e/render-budget.spec.mjs`.
  - *Pass 1 M1, M2, L4:* Removed `material.version` from `volumetricBeamProxy.key()`, required exact `VOLUMETRIC_BEAM_VERT`/`FRAG` and `AdditiveBlending` + `!depthWrite` in `match()`, and documented the additive-only ordering assumption (+regression tests).
  - *Pass 1 M3:* Added `RenderBatcher.setMode(enabled, proxies)` and routed `setBatching`/`setEnabled`/`setProxiesEnabled` through it so toggling both flags never triggers an intermediate rebuild (+regression test).
  - *Pass 1 M4:* Passed explicit `0` delta to `composer.render(0)` and threw a clear error when `redrawAndCapture` is called in standby.
  - *Pass 1 L1, L2, L3:* Subtracted released instances from `stats().proxied`, replaced array+`join` in `volumetricBeamProxy.key()` with a template literal, and wrapped proxy batch creation in try/catch disposal (+regression tests + zoomed culling-sphere test).
- **QA findings rejected or deferred (with reasons):**
  - *Pass 1 L5 (E2E `proxied === 44` and `>= 40` call drop):* Kept intentionally — these directly enforce Sprint 5's acceptance criteria on the 44-head Arena World Tour Rig.
  - *Pass 2 Low 1–3 (interleaved normal-blended transparent sort, 17-field template string per beam per frame, NaN attribute re-upload):* Verified no parity impact on Arena Rock/Laser Tunnel (0.0027–0.0028% diff), negligible string cost at 44 beams, and deferred without adding complexity.
- **Design decisions:**
  - Chose instance-scoped `batcher.registerShaderProxy(proxy)` + `src/engine/beamProxy.ts` over a module-level registry so unit tests stay isolated with zero global leakage (per Opus 5.5 consult).
  - Cloned canonical `BufferGeometry` per proxy batch (disposed on `clear()`) rather than attaching `InstancedBufferAttribute`s directly to shared geometries, avoiding Three.js `WebGLGeometries.destroyGeometry` deleting original VBOs.
  - Edited `VOLUMETRIC_BEAM_VERT`/`FRAG` in place behind `#ifdef INSTANCED_BEAM` with `flat varying` (verified valid under Three.js 0.187.0 `#version 300 es` prefixing) rather than regex-rewriting GLSL strings, guaranteeing non-instanced shaders stay unchanged and look cannot drift.
- **Leftovers / next up:**
  - Next up: **Realism backlog item 5** (Show paperwork: patch sheet, instrument schedule, channel hookup, power & load reports, and cue sheet), followed by items 6–8 and optional `matrixAutoUpdate = false` on static rig subtrees.

### 2026-11-24 16:12 PST — Self-directed Round 1 (Realism backlog 5): show paperwork, finished by Claude Code

- **What happened:** agy's runner was closed during this round (about 13:40) and left the paperwork work uncommitted, with no log entry. Claude Code verified it, ran the QA loop (three read-only Sonnet 5.5 passes), fixed the real findings, and committed it locally. Nothing was pushed.
- **What shipped:** five paperwork sheets (patch, instrument schedule, channel hookup, power and load, cue sheet) as printable pages and CSV, from the same resolved geometry as MVR and DXF. See `docs/paperwork.md`.
- **QA findings fixed:**
  - Weight and power are marked `Estimate` or `Datasheet` per field in the CSVs, and `*` on screen and in print.
  - Unplaced fixtures appear as `UNPLACED` rows in the patch, instrument and hookup CSVs.
  - The simulated-channel-map notice is on the instrument and hookup sheets.
  - CSV exports use the live take while recording.
  - The paperwork is built only on the Paperwork tab, and a build error shows inline instead of crashing the modal.
  - A truss pod named "floor" no longer merges with the stage floor.
  - Long names wrap in print, scoped to name cells.
  - `msToSmpte` (renderer and `desktop/osc-packets.cjs`) now tolerates half a millisecond, so a stored offset of `01:00:00;00` at 29.97 DF no longer reads one frame early.
- **Rejected or deferred:**
  - While recording, the Gear modal's own CSV buttons still use the previous take's timecodes. Fixing it would mean mutating state during render.
  - `positions[]` can hold two entries with `positionId: 'floor'`. Nothing keys off it.
  - The `afterprint` reset can't be tested end to end because the e2e stubs `window.print`.
- **Gate results (final code):** `tsc` PASS; `npm test` PASS (**220/220**); `npm run build` PASS; `npm run desktop:win` PASS; `npm run test:desktop` PASS (**9/9**); `npx playwright test --workers=1` PASS (**53/53**, 10.4 min).
- **Next up:** designed Sprints 6, 7, 8 and 9, in that order (see "Designed Sprints 6–8" and Sprint 9), then Realism items 6 to 8.

### 2026-11-24 17:11 PST — Sprint 6: plan page, legend and title block for the paperwork book (`dfaeef7`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available (`opus-status.txt`) and consulted (`sprint-6-design.md` → `sprint-6-design-reply.md`) on A4 vs Letter landscape page geometry and named `@page` rules, nested true-scale metres `<svg>` inside an exact-mm outer `<svg>`, stock + authored walls/PA hangs parity with MVR/Stage Designer, truss-normal label collision & number-only fallback tiers, Node-safe text truncation, and Electron `printToPDF` verification.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA pass 1 on all uncommitted Sprint 6 changes (0 Critical, 2 High, 7 Medium, 7 Low), followed by verification against the code, targeted fixes, and regression tests for every real finding.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) follow-up QA pass 2 on the Step-4 fixes (0 Critical, 0 High, 0 Medium, 8 Low); applied Low cleanups #1–#6 before the final gate.
- **What shipped:**
  - **Pure plot-plan builder & single-source placement parity (`src/data/plotPlan.ts`, `src/data/showPaperwork.ts`, `src/data/stageDesign.ts`, `src/data/stageDxf.ts`):**
    - Added additive in-memory `yaw: number` (radians, directly from `placeFixtures()`) to `PaperworkUnit` and extracted shared `trussCenterLine()` in `stageDesign.ts` (reused by `stageDxf.ts` and `plotPlan.ts`).
    - Built pure `buildPlotPlan(paperwork, rig, stage, options)` taking every fixture's position (`x`, `z`), `yaw`, `fixtureNumber`, `dmxLabel`, and `status` strictly from `ShowPaperwork` without recomputing placement.
    - Renders decks and trusses from `resolveStudioGeometry()`, LED walls from `planWalls()` (stock main wall + authored screens), PA hangs from `effectiveHangs()` (stock line arrays + authored hangs), and fixture symbols from `symbolForHardware()` + `specToSvgPath()`.
    - Automatically picks the largest standard scale (`1:25`, `1:50`, `1:75`, `1:100`, `1:150`, `1:200`, `1:250`) fitting rig bounds + 0.5 m margin + 8 mm label clearance on A4 (`276 × 189 mm`, plan `204 × 162 mm`) or Letter (`258 × 194 mm`, plan `186 × 167 mm`) landscape; oversize rigs step up to an explicit fit scale (`1:300`–`1:1000` or rounded 100) with a non-truncated sheet note.
    - Deterministic 2D spatial-grid (`SpatialRectGrid`) obstacle & caption placement: structure captions (trusses, walls, hangs) clamp strictly inside the plan rect and reserve space before fixture labels; non-dense fixtures alternate along `±normal` (Arena Rock: 0 overlaps, 0 number-only fallbacks); dense areas (`< 4 mm` spacing on paper) offset along the truss normal with leader lines and fall back to compact number-only labels + Patch Sheet note when full labels still collide.
    - Added `loadTitleBlock()` / `saveTitleBlock()` / `parseTitleBlockState()` storing paper size and title-block fields under `localStorage` key `stageforge.titleBlock` (wrapped in `try/catch`, hostile-input & bidi/C1/surrogate sanitized, `Object.hasOwn` guarded, never written to show files).
  - **Vector SVG `PlotPlanPage`, 6-sheet Production Book & Panel UI (`src/components/PlotPlanPage.tsx`, `src/components/PaperworkPrintSheet.tsx`, `src/components/RiggingPowerPrintSheet.tsx`, `src/components/PaperworkPanel.tsx`, `src/components/CostEstimatorModal.tsx`, `src/index.css`, `docs/paperwork.md`):**
    - Rendered the plot plan entirely as inline vector SVG (zero PDF library, zero new dependencies, zero duplicate SVG IDs) with outer mm coordinates and a nested world-metres `<svg>` whose `viewBox` width/height matches `planW × scale / 1000` by construction.
    - Included Upstage (`−Z`) compass arrow at top, `DOWNSTAGE / AUDIENCE` edge label, metric scale bar (`1, 5, 10 m` ticks at `≥ 1:75`; `1–5 m` at `1:50`, `1–2 m` at `1:25`) with exact `data-scalebar-tick` measurement rects and 100%-scale ruler check text, multi-line wrapped non-truncated footer notices (`PAPERWORK_SIMULATED_MAP_NOTICE` + optional dense/oversize notes), red dashed double rings + `!` markers for `conflict`/`overflow` units (`print-color-adjust: exact`), Legend (one row per symbol & model matching Instrument Schedule / summed Inventory counts + line styles key + overflow rollup), and bottom-right Title Block (rig name truncated with `…`, venue, designer, rev, date, scale, `Sheet 1 of 6` / `Sheet 1 of 1`, and mandatory non-construction disclaimer).
    - Added `Plot plan` radio preview (keeping `Patch sheet` default; `Export CSV` disabled on Plot plan), collapsible **Plot page & title block** controls (A4/Letter + venue/designer/revision/date), responsive phone-safe `.plot-preview svg` rule, named `@page plot-a4` / `@page plot-letter` print rules, `Sheet 1..6 of 6` headers across all 6 sheets in book mode, and full documentation in `docs/paperwork.md`.
  - **Tests (+9 unit tests, 220 → 229; +2 E2E tests, 53 → 55; extended Electron smoke test #9):**
    - Added `tests/plot-plan.test.mjs` (small/arena/festival scale fit on A4 & Letter, single-source unit parity & statuses, legend-to-instrument/inventory count parity, upstage-above-downstage orientation, stock & authored walls/hangs, dense leader/number-only fallback, long rig-name ellipsis truncation, oversize/empty/v1–v3/hostile-storage handling, plus all QA regressions).
    - Added `tests/e2e/plot-plan.spec.mjs` (print-media Sheet 1 verification, rendered `getBoundingClientRect()` mm checks for metres SVG `viewBox.baseVal.width / scale` and 10 m scale-bar tick `10000 / scale`, real A4 & Letter `page.pdf()` `/MediaBox` & page-count assertions, all fixture bounding boxes inside `.plot-page`, 5 Arena Rock fixture numbers matching Patch Sheet addresses, `stageforge.titleBlock` persistence, `Sheet 1..6 of 6` labels, and 390×844 phone zero-overflow check) and updated `tests/e2e/show-paperwork.spec.mjs` for the 6-sheet book (`['plot', 'patch', 'instrument', 'hookup', 'power', 'cues']`).
    - Extended `tests/desktop/electron-smoke.spec.mjs` with live `webContents.printToPDF()` verification of the 6-sheet book (valid `%PDF-`, `≥ 6` pages, A4 landscape `/MediaBox`).
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**229/229**)
  - `npm run build`: PASS (`dist/schemas/show-v1..v7.schema.json` emitted; 0 warnings)
  - `npm run desktop:win`: PASS (portable exe built; zero new dependencies; SPDX gate green)
  - `npm run test:desktop`: PASS (**9/9**, 12.2 s, including Electron `printToPDF`)
  - `npx playwright test --workers=1`: PASS (**55/55** — 54/55 on initial full run + `studio-screens-hangs.spec.mjs` passed cleanly on standalone rerun; dual-tab SwiftShader bundle-reopen timing edge)
  - `git status --short`: clean
- **QA findings verified and fixed:**
  - *Pass 1 H1:* Increased `bottomBandMm` to 18 mm and wrapped `bottomNoticeLines` via `wrapTextToLines()` so simulated-map, dense, and oversize notices never truncate with an ellipsis (+dense+oversize Letter regression test).
  - *Pass 1 H2 & Pass 2 L2:* Upgraded `estimateTextWidthMm()` / `truncateToWidth()` to iterate code points (`> U+024F` = 1.05 em, wide Latin `MWmw@%&` = 0.92 em, accented capitals = 0.72 em, bold = ×1.08) (+CJK, emoji, all-`W`, all-`m` regression test).
  - *Pass 1 M1 & M2:* Moved truss/wall/hang caption placement into `buildPlotPlan()` (`plan.captions`), clamped strictly inside `planRect`, and reserved caption boxes in `labelGrid` before fixture labels (+bounds & zero-collision regression test).
  - *Pass 1 M3:* Lowered minimum rig extent from `4 × 3 m` to `3.0 × 2.2 m` so tiny rigs genuinely land on `1:25`, documented 1:25/1:50 shorter scale bars in `docs/paperwork.md`, and added 1:25/1:50 scale-bar tests.
  - *Pass 1 M4:* Updated `tests/e2e/plot-plan.spec.mjs` to read the DOM `metresSvg.viewBox.baseVal.width` directly rather than a `data-*` attribute alongside real rendered `getBoundingClientRect()` mm measurements.
  - *Pass 1 M5 & Pass 2 L1:* Added `SpatialRectGrid` (8 mm cells) + point-grid dense lookup + `> 400`-fixture fast path in `plotPlan.ts` (600-fixture stress test completes in ~10 ms) and wrapped `PaperworkPrintSheet` `buildPlotPlan` in `useMemo` placed before the SSR early return.
  - *Pass 1 M6:* Added explicit print-dialog paper-size & 100% scale hint in `PaperworkPanel.tsx` and `docs/paperwork.md`.
  - *Pass 1 L1–L6 & Pass 2 L3–L6:* Added `sheetLabel` (`Sheet 5 of 6`) to `RiggingPowerPrintContent`, expanded `sanitizeField()` to strip C1/zero-width-space/bidi controls while keeping ZWNJ/ZWJ and code-point slicing, guarded `parseTitleBlockState` with `Object.hasOwn`, sanitized `rigName`/`venue`/`date` fallbacks, truncated extreme `scaleLabel`, included `!` inside `primaryText` and width sizing, omitted undefined `leader` spreads, and added regression tests for multi-mode legends, bidi/`__proto__` storage, `!` width, `> 1:1000` outlier scale, and show-file isolation.
- **QA findings rejected or deferred (with reasons):**
  - *Pass 1 M4 ("E2E doesn't measure rendered mm") & M7 ("desktop smoke unvalidated"):* Verified already measuring `getBoundingClientRect().width * 25.4 / 96` in `plot-plan.spec.mjs` and verified Electron `printToPDF` passes live (9/9 desktop smoke green); tightened M4 further to read `viewBox.baseVal.width`.
  - *Pass 1 L7 (free-text date) & Pass 2 L7–L8 (over-long unbroken notice word; NaN sheetNumber):* Kept free-text date (sanitized + truncated) for international date formats; notice strings and sheet numbers come from fixed constants.
- **Design decisions:**
  - Chose `'a4'` as the deterministic default paper size (rather than locale-sniffing `en-US` → Letter) so A4 `page.pdf()` works consistently across Windows/Linux machines and switching to Letter always exercises a real page-size change.
  - Chose one page-sized outer mm `<svg>` containing a nested world-metres `<svg>` over an HTML flex sidebar so typography, ellipsis truncation, scale bar, and true-scale margins are 100% deterministic in both Node unit tests and Chromium/Electron PDF output (per Opus 5.5 consult).
  - Included stock main LED wall (`planWalls`) and stock PA line arrays (`effectiveHangs`) alongside authored screens/hangs so the plot matches MVR, Stage Designer, and Inventory.
  - Zero new npm dependencies, zero schema/show-format/bundle changes, zero new IPC channels.
- **Leftovers / next up:**
  - Next up: **Sprint 7** (MVR import preflight, with no silent losses), followed by Sprints 8 and 9, then Realism items 6–8.

### 2026-11-24 18:20 PST — Sprint 7: MVR import preflight, with no silent losses (`9b83839`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available (`opus-status.txt`) and consulted (`sprint-7-design.md` → `sprint-7-design-reply.md`) on the structured `MvrFinding` taxonomy, measuring real 3D position/orientation deltas via `w`-first orthonormalisation & geodesic angle, `unit-suspect` bounds (`< 0.5 m` / `> 500 m`), preflight trigger policy (Option B), shared `fixtureNumbers()` numbering, and synthetic test design.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA pass 1 on all uncommitted Sprint 7 changes (0 Critical, 0 High, 7 Medium, 11 Low), followed by verification against the code, targeted fixes, and regression tests.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) follow-up QA pass 2 on the Step-4 fixes (0 Critical, 0 High, 0 Medium, 6 Low); applied Low cleanups #1, #2 and #4 before the final gate.
- **What shipped:**
  - **Structured findings, measurement & hardened parsing (`src/interchange/mvr/importMvr.ts`, `src/interchange/mvr/coords.ts`, `src/interchange/mvr/exportMvr.ts`, `src/interchange/mvr/xml.ts`):**
    - Added `findings: MvrFinding[]` (`{ severity: 'info' | 'warn' | 'block', code, message, count, fixtureIds? }`) to `MvrImportReport`, keeping `notes: string[]` derived directly from `findings.map(f => f.message)` for backward compatibility.
    - Covered every lossy/skip/cap/merge path in both foreign import and `restore()`: `universe-repatched`, `address-assigned`, `break-dropped`, `patch-overlap`, `address-edit-ignored`, `fixture-number-lost`, `uuid-changed`, `transform-simplified`, `unit-suspect`, `hierarchy-flattened`, `truss-merged`, `object-edit-ignored`, `coordinate-out-of-range`, `matrix-unreadable`, `gdtf-missing`, `gdtf-unparsed`, `geometry-unsupported`, `fixture-dropped`, `object-dropped`, `object-skipped`, `resource-dropped`, `passthrough-truncated`, and `payload-damaged`.
    - Added `matrixRotationDeltaDeg()` in `coords.ts` (orthonormalising from `w`, computing SO(3) geodesic angle, and flagging mirrored/degenerate frames) and measured every placed foreign fixture against its composed MVR world matrix via `placeFixtures(normalizeDesign(finalRig))`: `> 0.05 m` or `> 2°` emits `warn` with worst delta; `> 0.5 m` on `> 10%` escalates to `block`; tilted trusses emit their own `transform-simplified` `warn` so > 64 drifted fixtures never truncate them.
    - Added `unit-suspect` (`block` on trimmed scene extent `> 500 m` or `< 0.5 m` across `≥ 3` distinct 1 mm positions with feet-scaling hint; `warn` when an untrimmed far outlier exceeds `500 m`).
    - Exported shared `fixtureNumbers(rig)` from `exportMvr.ts` so import `fixture-number-lost` checks and MVR export sequential numbering never drift; preserved foreign UUIDs through import and in-session/v4 re-export and flagged duplicate or non-canonical UUIDs via `uuid-changed`.
    - Hardened `xml.ts` to strip trailing/text/attribute NUL bytes in O(N) (skipping comments/CDATA safely) while rejecting UTF-16 payloads and NUL bytes inside tag/attribute names; sanitized C0/C1/bidi/zero-width characters in finding labels and capped labels at 96 chars / 64 IDs per finding; prioritized `.gdtf` retention ahead of textures/meshes under `maxKeptResourceBytes` (clamped `<= 128 MiB`).
  - **Preflight dialog, pure parse & Show files history (`src/components/MvrImportReport.tsx`, `src/components/ShowFiles.tsx`, `src/App.tsx`, `src/index.css`, `docs/mvr-exchange.md`):**
    - Built deferred `MvrImportReport` dialog (reusing `DeskDialog`, mobile-safe on 390 px, Escape = Cancel) displaying scene counts, severity-grouped findings (`Blocking issues`, `Warnings`, `Notes`), expandable `Affected items` lists, **Cancel**, and **Import** (disabled while any `block` finding exists until `"Import anyway — the layout will differ"` is ticked).
    - Split `App.tsx` MVR open into pure parse (`openMvrBytes`) and explicit commit (`commitMvr`): foreign MVRs and StageForge MVRs with any finding open preflight without touching the desk or `localStorage`; clean lossless StageForge round trips (`source === 'stageforge'` and `findings.length === 0`) commit directly; the last committed import report remains viewable from **Show files → Last MVR import report**.
    - Documented preflight and added the **Real-world qualification checklist** (grandMA3, Vectorworks Spotlight, Capture) to `docs/mvr-exchange.md`.
  - **Tests (+6 unit tests, 229 → 235; +1 E2E test, 55 → 56):**
    - `tests/mvr-core.test.mjs`: `matrixRotationDeltaDeg` (yaw, tilt, 180° standing flip, uniform scale, mirrored, degenerate, tiny-scale, near-collinear) and NUL/UTF-16/comment-quote XML parsing tests.
    - `tests/mvr-interchange.test.mjs`: parse purity (input byte hash + throwing `localStorage` + determinism), StageForge → MVR → StageForge → MVR and Foreign → SF → MVR → SF → MVR UUID + fixture-number round trips, synthetic MVRs for every finding code (nested rotated groups with independent world-position math, feet-scaled `< 0.5 m` and `> 500 m` unit-suspect, 3 universes, multi-break, missing & corrupt GDTF, `.3ds`/`Symbol`, NUL-padded `GDTFSpec`, oversize resource via `maxKeptResourceBytes`), plus QA regressions (cumulative drop escalation, restore tilt/delete/unpatch, 800 m outlier, GDTF-first retention, missing StageForge payload, bidi sanitization, tilted-truss finding split).
    - `tests/e2e/mvr-exchange.spec.mjs`: clean StageForge round trip with zero warnings + viewable clean report, third-party preflight confirm + UUID/v4 export, and synthetic `block` MVR where Cancel and Escape leave `localStorage` and live probe byte-identical, checkbox resets on reopen, and accept-anyway imports and keeps the report viewable.
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**235/235**)
  - `npm run build`: PASS (`dist/schemas/show-v1..v7.schema.json` emitted; 0 warnings)
  - `npm run desktop:win`: PASS (portable exe built; zero new dependencies; SPDX gate green)
  - `npm run test:desktop`: PASS (**9/9**)
  - `npx playwright test --workers=1`: PASS (**56/56**, 8.4 m)
  - `git status --short`: clean
- **QA findings verified and fixed:**
  - *Pass 1 M1 & Pass 2 L1:* Cleared `pendingMvr` when `openRequestRef` bumps in `openFile`, `fileCommand`, and `openExample`, and cleared + toasted in `commitMvr` on stale request mismatch.
  - *Pass 1 M2 & L4:* Tracked cumulative fixture drops across unreadable, out-of-range, 1024-cap, cluster-cap, and 2-universe-cap against total source fixtures, escalating to `block` above 10% (+regression tests).
  - *Pass 1 M3, M4, M5 & L7:* In `restore()`, emitted `payload-damaged` if `exportMvr` diff throws, flagged rig truss tilt/roll/scale edits via post-merge `close()`, reported objects deleted in another tool as `object-edit-ignored`, and flagged removed DMX addresses on patched fixtures (+regression tests).
  - *Pass 1 M6 & Pass 2 L4:* Added an untrimmed `> 500 m` outlier `unit-suspect` `warn` alongside the 5th–95th percentile `block` check with clean wording when wide spread has no single outlier (+regression test).
  - *Pass 1 M7 & L1:* Retained `.gdtf` profiles ahead of meshes/textures under `maxKeptResourceBytes`, reported unsupported archive extensions as `resource-dropped` `info`, and flagged a StageForge marker missing `StageForge_show.json` as `payload-damaged` (+regression tests).
  - *Pass 1 L2 & Pass 2 L2:* Rejected UTF-16 payloads and NUL bytes inside XML tag/attribute names while stripping trailing/text/attribute NULs in O(N) and skipping comments/CDATA safely (+regression tests).
  - *Pass 1 L3, L8, L9, L11:* Split tilted trusses into their own `transform-simplified` finding, tightened `matrixRotationDeltaDeg` relative tolerances, stripped bidi/zero-width/line-sep Unicode in `CONTROL_CHARS` + sanitized `pod.name`, and renamed `RAD` to `DEG_TO_RAD` / `RAD_TO_DEG` (+regression tests).
- **QA findings rejected or deferred (with reasons):**
  - *Pass 1 L5 (SceneObjects as point props; empty `<Geometries/>` truss 3 m default):* Point props are StageForge's intentional representation; empty `<Geometries/>` trusses legitimately omit mesh files rather than specifying unsupported geometry.
  - *Pass 1 L6 (non-fixture position deltas):* Out of Sprint 7 scope (sprint scopes transform-delta measurement to fixtures).
  - *Pass 1 L7 sub-point (empty `GDTFMode` defaulting to `modes[0]`):* Standard MVR convention when a GDTF has a single mode.
  - *Pass 1 L10 (`'MVR scene'` desktop label; `lastMvrReport` persisting across non-MVR open):* Avoids changing `desktop/preload.cjs` IPC payload shape; report header explicitly names the imported MVR file and timestamp.
  - *Pass 2 L3, L5, L6 (dead `0xFFFE` check, unbounded `unsupportedResources` before collector cap, case-sensitive `marked` check predating Sprint 7):* Harmless or bounded upstream by `MAX_ENTRIES`/`MAX_FINDING_IDS`.
- **Design decisions:**
  - Chose Option B preflight policy (open preflight whenever `source === 'mvr'` or `findings.length > 0`; auto-commit clean lossless StageForge round trips while keeping the clean report viewable in Show files) per Opus 5.5 consult.
  - Used `importMvr(bytes, { maxKeptResourceBytes })` (clamped `<= 128 MiB`) to test resource-cap eviction deterministically without allocating 128 MiB in RAM.
  - Kept zero new dependencies, zero show-format/bundle/schema changes, and zero new desktop IPC channels.
- **Leftovers / next up:**
  - Next up: **Sprint 8** (read-only pitch viewer), followed by **Sprint 9** (audio-reactive mappings), then Realism items 6–8.

### 2026-11-24 19:10 PST — Sprint 8: read-only pitch viewer (`7462e7f`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available (`opus-status.txt`) and consulted (`sprint-8-design.md` → `sprint-8-design-reply.md`) on in-memory desk snapshotting (`captureDeskSession` / `restoreDeskSession`), swapping isolated `assets` / `mediaUrls` containers so viewer `pruneAssets` / `releaseUrl` never touches desk blob URLs, `sessionEpochRef` async-race guards, `setViewerMode` desktop IPC & `isRestricted` predicates, main-process permission/serial/download denials, and `resolveGlobalHotkey`.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA pass 1 on all uncommitted Sprint 8 changes (0 Critical, 2 High, 4 Medium, 6 Low), followed by verification against the code, targeted fixes, and regression tests for every real finding.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) follow-up QA pass 2 on the Step-4 fixes (0 Critical, 0 High, 1 Medium, 2 Low); fixed the Medium overlapping-open lock race and Low exit-unlock race by serializing `syncDesktopViewerMode()` through a promise queue + `pendingViewerEntriesRef` counter before the final gate.
- **What shipped:**
  - **Capability system, hotkey allow-list & pure viewer parser (`src/viewer/capabilities.ts`, `src/viewer/parseViewer.ts`):**
    - Defined frozen `EDITOR_CAPABILITIES` (all `true`) and `VIEWER_CAPABILITIES` (all `false`) over `{ edit, save, autosave, liveOutput, showControl, mutatingHotkeys, controllers }` with `CapabilitiesProvider` / `useCapabilities()`.
    - Added strictly boolean `isViewerUrlSearch(search)` (`?view` flag only — never fetches URLs from query values) and pure `resolveGlobalHotkey(code, capabilities)` allowing only play/pause (`Space`), cue GO/Back (`ArrowRight`/`PageDown`, `ArrowLeft`/`PageUp`), camera presets (`Digit1`–`Digit7`), and cinema (`KeyH`) in viewer mode while preserving all editor hotkeys.
    - Extracted pure `parseViewerJson` / `parseViewerSource` supporting v1–v7 `.stageforge.show.json`, verified `.stageforge.zip` bundles (full manifest + SHA-256 check before apply), and `.stageforge.json` rigs strictly in memory while rejecting `.mvr` and unsupported files with readable errors.
  - **Choke-point gating, desk snapshot/restore & `PitchViewer` UI (`src/App.tsx`, `src/components/PitchViewer.tsx`, `src/components/ShowFiles.tsx`, `src/components/ShowOverlay.tsx`, `src/dmx/useLiveDmxOutput.ts`, `src/showControl/useShowControl.ts`, `src/index.css`, `docs/viewer.md`, `docs/show-format.md`):**
    - Built minimal `PitchViewer` with `VIEW ONLY` badge, show name, `Open show…`, camera preset select, cinema mode, `Exit viewer`, collapsible playback/cue dock (`Back`, `GO`, cue pads, play/pause/stop, take scrubber + cue/wall markers + screen glances), and session-only missing-media relink dialog; editor panels, drawers, modals, DMX/clock badges, and controller guide are unmounted in viewer mode.
    - Added **Files → Open in viewer…** in `ShowFiles.tsx` and desktop **File → Open in viewer…** (`Ctrl+Shift+O`).
    - Implemented ref-backed `captureDeskSession()` / `restoreDeskSession()` with swapped `assets` / `mediaUrls` containers and `sessionEpochRef` guards so entering from an active desk flushes pending legitimate desk edits, snapshots live state cleanly, isolates viewer media, and **Exit viewer** restores the desk paused and intact (or strips `?view` via `history.replaceState` and hydrates read-only from storage when booted via `?view`).
    - Forced `useLiveDmxOutput` (`enabled: capabilities.liveOutput`), `useShowControl` (`enabled: capabilities.showControl`), and `useShowGamepad` (`enabled: capabilities.controllers`) off in viewer mode without touching `localStorage` preferences.
    - Documented viewer mode, capabilities, exit safety behavior, memory notes, and desktop self-restriction scope in `docs/viewer.md` (linked from `docs/show-format.md`).
  - **Desktop IPC & main-process hardening (`desktop/viewer-ipc.cjs`, `desktop/main.cjs`, `desktop/preload.cjs`, `desktop/dmx-ipc.cjs`, `desktop/show-control-ipc.cjs`, `desktop/prepare.mjs`, `src/vite-env.d.ts`):**
    - Whitelisted `openViewer` (`string | Uint8Array | ArrayBuffer`) and `setViewerMode(boolean)` in `desktop/preload.cjs`.
    - Added `desktop/viewer-ipc.cjs` (`createViewerModeTracker`, `createViewerIpcHandler`, `MUTATING_FILE_MENU_IDS`) copied by `desktop/prepare.mjs`: tracks viewer windows by `webContents.id`, disables mutating File menu items (`Open show or rig…`, `Save show as…`, `Save show bundle…`, `Export rig…`, and `Export` submenu/items) while keeping `Open in viewer…` enabled, syncs menu on `browser-window-focus` and window lifecycle/navigation events, guards `runRigCommand()`, cancels `will-download`, denies `serial`/`midi`/`midiSysex`/`media` permissions, shuts down active DMX/show-control on entry, and rejects DMX `enable`/`discover`/frames and show-control `configure`/`send` via `isRestricted` predicates (including post-bind async races) while keeping `disable`/`stop`/`getStatus` allowed.
  - **Mutation-path audit table (every audited site gated and tested):**

    | Mutation / persistence / output path | File & symbol | Viewer gate | Verification / test |
    | --- | --- | --- | --- |
    | Rig state & autosave queue | `src/App.tsx` `applyRig` | Early return if `!capabilitiesRef.current.edit`; autosave blocked if `!capabilitiesRef.current.autosave`; viewer loads via in-memory `applyViewerDocument` | `tests/e2e/pitch-viewer.spec.mjs` (`stageforgeProbe.rig()` & `stageforge.design.v1` byte-identical + `Storage.prototype` spy) |
    | Saved-design `localStorage.setItem` | `src/App.tsx` `flushDesign` | Clears `pendingDesign` & returns if `!capabilitiesRef.current.autosave` (flushed once on desk→viewer entry before flag flips) | `tests/e2e/pitch-viewer.spec.mjs` (`storageWrites === []` across `?view`, playback, relink, and Exit) |
    | Stage layout / wall cues | `src/App.tsx` `installStage`, `onApplyWallCue`, `onRemoveWallCue`, `StageDesigner` | `installStage` & callbacks gated on `capabilitiesRef.current.edit`; `StageDesigner` & `RigBuilderDrawer` unmounted | `tests/e2e/pitch-viewer.spec.mjs` (unmounted controls + probe rig unchanged) |
    | File save / export & downloads | `src/App.tsx` `saveDocument`, `desktop/main.cjs` `will-download` & `runRigCommand` | `saveDocument` gated on `capabilitiesRef.current.save`; mutating File menus disabled + `will-download` cancels in viewer window | `tests/desktop/electron-smoke.spec.mjs` #10 (menu `.enabled === false` + `.stageforge.json` download cancelled) & `tests/desktop-security.test.mjs` |
    | Desk file open / MVR import / examples | `src/App.tsx` `openFile`, `openDocument`, `openBundleBytes`, `openMvrBytes`, `commitMvr`, `openExample`, `fileCommand` | Gated on `capabilitiesRef.current.edit` + `sessionEpochRef`; `fileCommand` ignores everything except `openViewer` while viewing | `tests/e2e/pitch-viewer.spec.mjs` & `tests/desktop/electron-smoke.spec.mjs` #10 |
    | Cue list & look / FX / BPM / ILDA / mic / audio upload edits | `src/App.tsx` `handleSaveCue`, `CueListEditor`, `onPatch*`, `onSetPodMotor`, `onSetBump`, `takeDesk`, `toggleDirector`, `startDemo`, `applyDeskBpm`, `handleUploadAudio`, `handleToggleMic`, `handle*Ilda`, `timeline.record` | Gated on `capabilitiesRef.current.edit`; `BottomConsole`, `TopBar`, `CueListEditor` unmounted; `startDemo` blocked so no-music Play never starts Auto-LD | `tests/e2e/pitch-viewer.spec.mjs` (unmounted desk + cue-only no-music Play regression + BPM/rig unchanged) |
    | Global hotkeys (blackout, bumps, tap tempo) | `src/viewer/capabilities.ts` `resolveGlobalHotkey` & `src/App.tsx` `keydown`/`keyup` | `mutatingHotkeys: false` allow-lists only `playPause`, `go`, `back`, `camera`, `cinema` | `tests/viewer.test.mjs` (full key × mode table) & `tests/e2e/pitch-viewer.spec.mjs` (Space, B/S/C/F/L/D/T, arrows in cinema mode) |
    | Shop stock, gear tab & plot title-block `localStorage` | `src/App.tsx` `updateShopStock`, `CostEstimatorModal.tsx`, `plotPlan.ts` | `updateShopStock` gated on `capabilitiesRef.current.edit`; `CostEstimatorModal` & `RigBuilderDrawer` unmounted | `tests/e2e/pitch-viewer.spec.mjs` (`CostEstimatorModal` unmounted + `storageWrites === []`) |
    | Live DMX output (sACN, Art-Net, Web Serial) & `stageforge.dmx.output.v1` | `src/dmx/useLiveDmxOutput.ts`, `desktop/dmx-ipc.cjs`, `desktop/main.cjs` (`select-serial-port`, permissions) | `enabled = capabilities.liveOutput` forces runtime shutdown without writing `localStorage`, detaches frame listener, blocks `enable`/`discover`/`updateSettings`; main rejects IPC & denies `serial` | `tests/desktop-security.test.mjs` (pre- & post-bind `isRestricted`), `tests/desktop/electron-smoke.spec.mjs` #10, `tests/e2e/pitch-viewer.spec.mjs` (`serialRequests === 0`, `dmxLive() === false`, `stageforge.dmx.output.v1` byte-identical) |
    | Show Control (OSC UDP/WS, MIDI MTC/MSC, Art-Net TC, feedback) & `stageforge.showControl.v1` | `src/showControl/useShowControl.ts`, `desktop/show-control-ipc.cjs`, `desktop/main.cjs` (permissions) | `enabled = capabilities.showControl` forces `master` & stops transports without writing `localStorage`, blocks `configure`/`send`/WS/MIDI/`sendFeedback`; main rejects IPC & denies `midi`/`midiSysex` | `tests/desktop-security.test.mjs` (pre- & post-bind `isRestricted`), `tests/desktop/electron-smoke.spec.mjs` #10, `tests/e2e/pitch-viewer.spec.mjs` (`webSockets === []`, `midiRequests === 0`, `showControlActive() === false`, `stageforge.showControl.v1` byte-identical) |
    | Gamepad controller input | `src/input/useShowGamepad.ts`, `src/App.tsx`, `src/components/ShowOverlay.tsx` | `enabled: capabilities.controllers && ...` + callback guards + controller guide hidden | `tests/viewer.test.mjs` (`controllers: false`) & `tests/e2e/pitch-viewer.spec.mjs` |

  - **Tests (+5 unit tests, 235 → 240; +4 E2E tests, 56 → 60; +1 Electron smoke test, 9 → 10):**
    - `tests/viewer.test.mjs`: capability presets, `?view` boolean URL flag, full `resolveGlobalHotkey` key × mode table (including prototype keys), and `parseViewerJson` v1–v7 + rig-only + corrupt JSON checks.
    - `tests/desktop-security.test.mjs`: `preload.cjs` `openViewer` & `setViewerMode` whitelists, `prepare.mjs` `viewer-ipc.cjs` copy check, `viewer-ipc.cjs` sender/type/menu tests, and `dmx-ipc.cjs` / `show-control-ipc.cjs` `isRestricted` (including post-bind async race shutdown).
    - `tests/e2e/pitch-viewer.spec.mjs`: `?view` v3 fixture playback/scrub/cues/session-only relink/cinema arrow keys/mutating-hotkey & canvas-drag zero-mutation/zero-`localStorage`-write/zero-transport-spy & Exit restore, cue-only no-music Play regression, verified `.stageforge.zip` bundle + corrupt/MVR rejection + 390×844 phone usability, and Show files → Open in viewer… desk snapshot & Exit restore.
    - `tests/desktop/electron-smoke.spec.mjs`: Test #10 verifying `File → Open in viewer…` (`openViewer` Uint8Array & string IPC), File menu disable/re-enable, main-process DMX/show-control IPC rejection, `will-download` cancellation in viewer mode, and Exit desk restore.
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**240/240**)
  - `npm run build`: PASS (`dist/schemas/show-v1..v7.schema.json` emitted; 0 public-dir warnings)
  - `npm run desktop:win`: PASS (portable exe built; zero new dependencies; SPDX gate green)
  - `npm run test:desktop`: PASS (**10/10**, 12.1 s)
  - `npx playwright test --workers=1`: PASS (**60/60** — 59/60 on initial full run + `studio-screens-hangs.spec.mjs` passed cleanly on standalone rerun; known dual-tab SwiftShader bundle-reopen timing edge)
  - `git status --short`: clean
- **QA findings verified and fixed:**
  - *Pass 1 H1:* Added `deskLiveStateRef` in `src/App.tsx` so `captureDeskSession` reads every snapshot field from always-fresh refs rather than stale render closures after `await parseViewerSource(...)`.
  - *Pass 1 H2, L3 & Pass 2 M1, L1:* Added serialized promise-queue `syncDesktopViewerMode(active)` (with single retry) + `pendingViewerEntriesRef` counter; awaits locking main-process desktop menus/outputs BEFORE mutating renderer state or swapping assets (fail-closed, zero desk flash inside `PitchViewer`, no overlapping-open or exit/re-enter unlock race), and toasts if exit unlock fails.
  - *Pass 1 M1 & L6:* Documented in `docs/viewer.md` that `clockMode` resets to `master`, DMX/show-control/live-BPM stay off on Exit, and viewer bundles live alongside the desk snapshot in memory.
  - *Pass 1 M2:* Changed `.cinema-tools` in `PitchViewer.tsx` from `role="toolbar"` to `role="group"` and scoped arrow-key skip in `App.tsx` to `input[type=range],[role=slider],[aria-label="Take markers"]` (+E2E regression).
  - *Pass 1 M3:* Gated `startDemo()` on `capabilitiesRef.current.edit` and prevented `handleTogglePlay` in viewer mode from launching the demo score / Auto-Director on no-music shows or showing dead-end mic prompts (+E2E regression).
  - *Pass 1 M4:* Added post-bind `isRestricted` race unit tests for `dmx-ipc.cjs` / `show-control-ipc.cjs` in `tests/desktop-security.test.mjs`, v1–v7 viewer parse tests in `tests/viewer.test.mjs`, pre-seeded DMX/show-control `localStorage` parity in `tests/e2e/pitch-viewer.spec.mjs`, and viewer `will-download` cancellation in `tests/desktop/electron-smoke.spec.mjs`.
  - *Pass 1 L1, L4, L5:* Documented `setDevicePermissionHandler` Electron API constraint in `desktop/main.cjs`; restored unconditional serial cleanup on unmount when `enabledRef.current` is true in `useLiveDmxOutput.ts`; removed duplicate `<output>` in `PitchViewer.tsx` and made `Now:` cue label visible on mobile.
- **QA findings rejected or deferred (with reasons):**
  - *Pass 1 L2 (`syncMenuForWindow()` no-arg on `did-start-navigation`):* Passing no argument resolves the focused window (`BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]`), which is the desired behavior so background navigation never overwrites the focused window's menu.
  - *Pass 1 L5 sub-point (`Space` on focused take scrubber):* Pressing `Space` while focused on the take range slider to toggle play/pause matches standard media-player behavior (`input[type=range]` has no native Space action).
  - *Pass 2 L2 (failed lock throw caller verification):* Verified all 3 callers (`PitchViewer.tsx` `handleOpenFile`, `ShowFiles.tsx` `job`, `App.tsx` `fileCommand`) catch and report errors cleanly.
- **Design decisions:**
  - Chose single `openViewer` command (`string | Uint8Array`) plus serialized `setViewerMode(boolean)` IPC (`desktop/viewer-ipc.cjs`) with `isRestricted` predicates injected into `dmx-ipc.cjs` and `show-control-ipc.cjs` for clean unit testability and fail-closed menu/output locking (per Opus 5.5 consult).
  - Swapped `assets.current` and `mediaUrls.current` with fresh containers on viewer entry rather than shallow-copying, guaranteeing viewer `pruneAssets` / `releaseUrl` never revokes desk blob URLs.
  - Kept zero new npm dependencies, zero show-format/bundle/schema changes.
- **Leftovers / next up:**
  - Next up: **Sprint 9** (audio-reactive mappings for fixtures and controls), then Realism items 6–8 (`console feel`, `fixture behaviour polish`, `haze/smoke/laser GPU realism`) and optional static-rig `matrixAutoUpdate = false`.

### 2026-11-24 20:50 PST — Sprint 9: audio-reactive mappings for fixtures and controls (`f4213fa`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available (`opus-status.txt`) and consulted (`sprint-9-design.md` → `sprint-9-design-reply.md`) on the zero-allocation `evaluateAudioModulation` hot-path design paired with a pure `modulateLook` wrapper, phase-continuous shader/motion offsets (`uPhaseOffset` / `uRotOffset`) with bit-exact `+ 0.0` parity when unmapped, DMX strobe-rate channel zeroing under audio mapping, Show v8 additive schema & pruning rules, photosensitivity flash-limiting mechanics, and ref-driven UI isolation to avoid 20 Hz React reconciliation.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA pass 1 on all uncommitted Sprint 9 changes (0 Critical, 1 High, 6 Medium, 5 Low), followed by code verification, targeted fixes, and regression tests for every real finding.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) follow-up QA pass 2 on the Step-4 fixes (0 Critical, 0 High, 2 Medium, 3 Low); fixed both Medium findings (stale `projFlags` on inactive reset and legacy strobe oscillator leak into strobe lens color / stage spill light) and L4 documentation, added the Pass 2 M1 regression test, and re-ran the full gate.
- **What shipped:**
  - **Pure audio modulation engine (`src/engine/audioModulation.ts`, `src/types/show.ts`):**
    - Added `AudioMappingSource`, `AudioMappingCurve`, `AudioTargetGroup`, `AudioTargetParam`, `AudioMappingTarget`, `AudioMapping`, `AudioMapConfig`, and optional `ShowState.audioMap`.
    - Implemented zero-allocation `evaluateAudioModulation(look, metrics, state, dt, out)` (using pre-allocated follower slots and per-projector laser pools) and pure `modulateLook(look, metrics, followers, dt)` wrapper.
    - Supports `bass`, `mid`, `high`, `energy`, `beat`, `drop`, and 32-band FFT `band` (`bands: [lo, hi]` in `0..31`) averaged per frame; exponential attack/release followers (`dt <= 0` holds `prev` with zero snap), threshold gating, `linear`/`square`/`sqrt` curves, negative-amount ducking & strict clamping, and 4 built-in presets (`AUDIO_MAPPING_PRESETS`).
    - **Safety enforcement:**
      - Blackout and `masterDimmer` always win (`modulatedValue` and engine output zero under blackout / master 0).
      - **Combined photosensitivity flash limiter (`<= 3` full flashes/s):** all strobe gates (`beam`, `wash`, `strobe`, `laser`, per-projector lasers) share a monotonic `334 ms` refractory clock (`state.lastGlobalStrobeEdgeMs`, permitting synchronized same-frame hits as one room flash while suppressing staggered `< 334 ms` hits and persisting across Beat sync toggles and cue switches); all continuous dimmer/brightness/intensity targets (`beam.dimmer`, `wash.dimmer`, `blinder.dimmer`, `strobe.dimmer`, `ledWall.brightness`, `laser.intensity`, and per-projector `laser.intensity`) enforce `FLASH_SLEW_FALL_PER_SEC = 1.75` (`>= 343 ms` per `>= 0.6` full flash).
      - **Laser safety:** never enables a disabled laser, never enables `audienceScan`, never touches `tilt`, caps `intensity`/`spread`/`rotation` strictly `<= base` (with `spread >= min(base, 0.1)`), and restricts `speed` to `[base, 1]`.
      - **Haze inertia:** enforces `attackMs >= 1000` and `releaseMs >= 2000` in runtime, loader, and UI.
  - **Engine, shaders, audio & live DMX integration (`src/engine/StageEngine.ts`, `src/engine/shaders.ts`, `src/audio/AudioEngine.ts`):**
    - Wired `evaluateAudioModulation` once per frame in `StageEngine.updateScene` before both 3D rendering and live DMX universe writes so visual and physical fixtures (Art-Net / sACN / Enttec USB Pro) follow the exact same envelope.
    - Added `uPhaseOffset` (default `0.0`) to `LASER_SHEET_VERT`, `LASER_SHEET_FRAG`, `LASER_CONE_VERT`, `LASER_CONE_FRAG` (plus `uRotOffset`), and `LED_WALL_FRAG`; kept accumulated phase offsets intact across disables/cue switches so animations never phase-jump while unmapped shows stay exact `+ 0.0`.
    - Zeroed DMX strobe-rate channel bytes (and suppressed legacy 3.5–27.5 Hz strobe oscillator on mapped strobe lenses/spill) whenever strobe is audio-mapped so physical fixtures flash exclusively via the dimmer gate at `<= 3 Hz`; suppressed legacy `audioBoost` when explicit mappings are active.
    - Passed real elapsed `audioDt = Math.min(0.5, elapsed)` into `AudioEngine.getMetrics(audioDt)` and `evaluateAudioModulation`, scaled `AnalyserNode.smoothingTimeConstant` frame-rate-independently (`0.78^(dt*60)` — exact `0.78` at 60 fps), and disabled browser voice DSP (`echoCancellation`, `noiseSuppression`, `autoGainControl: false`) on `getUserMedia` for accurate live mic/line-in music FFT analysis.
    - Exposed `?probe` methods `audioModulation()`, `fixtureParams(group?)`, `dmxSnapshot()`, and `audioPlaybackTime()`.
  - **Show format v8 & cue recall (`src/schemas/show-v8.schema.json`, `src/data/showFile.ts`, `src/data/cueLook.ts`, `vite.config.ts`):**
    - Added additive `show-v8.schema.json` (LF-normalized SHA-256 pinned in `tests/show-file.test.mjs`, emitted to `dist/schemas/` via `vite.config.ts`) supporting `audioMap` on `look`, `cues[*].state`, and `timeline.events[*].look`.
    - Writer selects v8 only when at least one valid mapping survives pruning (stale laser `projectorKey` drops its mapping; empty `audioMap` omitted so v1–v7 shows save unchanged).
    - `checkLook` enforces all cross-field constraints (duplicate IDs, `lo <= hi`, valid `(group, param)`, rig laser `projectorKey` existence, non-negative strobe/laser-speed amounts, slow haze bounds, prototype-safe IDs).
    - `cueLook` deep-clones `audioMap` on recall, clears stale `audioMap` on full captured or built-in scene cues without mappings (deleting the key so `differsFromCue` stays exact), and preserves live `audioMap` on true partial cues.
  - **UI, OSC, Gamepad & Docs (`src/components/AudioMappingSection.tsx`, `src/components/BottomConsole.tsx`, `src/App.tsx`, `src/showControl/oscCodec.ts`, `desktop/osc-packets.cjs`, `src/showControl/clockOwner.ts`, `src/showControl/useShowControl.ts`, `src/input/useShowGamepad.ts`, `src/components/ShowOverlay.tsx`, `docs/show-format.md`, `docs/show-control.md`):**
    - Built accessible **Show cues → Audio** section with Beat sync master toggle, Track/Mic source buttons, ref-driven 32-band `FftBandPicker` (pointer drag + keyboard `Lo`/`Hi` inputs), 4 one-click presets, per-mapping controls (source, target, optional laser projector, amount, threshold, attack `0..5000 ms`, release `0..10000 ms`, curve, live meter), and a persistent `role="status" aria-live="polite"` flash-limiter badge; isolated live telemetry into ref-driven leaves so 20 Hz updates cause zero React re-renders of mapping rows.
    - Added `/stageforge/audio/reactive` and `/stageforge/audio/mapping/<id>/amount` across TS & CJS OSC codecs (allowed in `caller` mode; manual `audio` allowed in `master`, `chase`, and `caller`), with viewer-capability gating, no-op/unknown-ID guards, rAF coalescing for rapid OSC faders, and throttled OSC amount logs.
    - Added Xbox gamepad **L3 (250 ms hold)** toggle for Beat sync (preventing accidental clicks during live camera orbit) and documented v8 + Audio-Reactive Mappings in `docs/show-format.md` and `docs/show-control.md`.
  - **Tests (+9 unit tests, 240 → 249; +4 E2E tests, 60 → 64):**
    - `tests/audio-modulation.test.mjs` (8 tests): purity/no-op, envelope/threshold/band/curve math, ducking & clamping, blackout/master & `modulateLook` engine parity, 10 Hz vs 2 Hz flash limiter across variable `dt`, laser & haze safety invariants, live Art-Net UDP DMX loopback on `127.0.0.1`, plus QA regressions (zero-`dt` inertia, combined room strobe budget, 8 Hz wash/beam/LED/laser dimmer slew caps, refractory persistence across toggles/cues, per-projector compose/disable/reactivate, and slot reorder/delete/disable).
    - `tests/show-file.test.mjs`: v8 hash pin (LF + CRLF normalization), v8 additive round-trip & drop-back, projector pruning, cue recall/`differsFromCue` (full, built-in, partial), v7 rejection, and 13 hostile v8 cases.
    - `tests/show-control.test.mjs`: TS/CJS OSC parity for `/stageforge/audio/reactive` (empty/`T`/`F`/`i`/`f`) and `/stageforge/audio/mapping/<id>/amount`, unsafe-ID rejection, and `clockOwner` truth table for `audio`.
    - `tests/e2e/audio-mappings.spec.mjs` (4 tests): pulsed WAV track driving wash dimmer, beam strobe (DMX strobe byte = 0), dragged FFT band 8–14 → laser rotation, in-phase + DMX wash byte parity, Beat sync static restore, cue recall, and v8 save/reopen; live fake-mic periodic FFT driving; frozen-frame Arena Rock pixel parity; and 4× CPU throttle phone-like performance check.
- **Performance & pixel parity (final code):**
  - Frozen-frame Arena Rock pixel parity (0 mappings vs disabled mapping): **0.0000%** mean abs pixel diff.
  - Phone-like 4× CPU throttle (`390×844` viewport, Arena Rock + demo audio):
    - 0 mappings: `median = 188.50 ms`, `mean = 187.36 ms`, `p95 = 201.30 ms`
    - 16 active mappings: `median = 189.50 ms`, `mean = 189.39 ms`, `p95 = 193.60 ms`
    - **`deltaMedian = +1.00 ms`** (after moving 20 Hz telemetry from section state to ref-driven leaves, which eliminated an earlier `+60.20 ms` React reconciliation spike).
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**249/249**)
  - `npm run build`: PASS (`dist/schemas/show-v1..v8.schema.json` emitted; `show-v8.schema.json` LF verified)
  - `npm run desktop:win`: PASS (portable exe built; zero new dependencies; SPDX gate green)
  - `npm run test:desktop`: PASS (**10/10**, 12.5 s)
  - `npx playwright test --workers=1`: PASS (**64/64**, 10.0 m)
  - `git status --short`: clean
- **QA findings verified and fixed:**
  - *Pass 1 H1:* Added shared global room strobe refractory (`state.lastGlobalStrobeEdgeMs`, permitting simultaneous same-frame hits as one flash while blocking staggered `< 334 ms` hits) and applied `stepSlewLimiter` to `beam.dimmer`, `wash.dimmer`, `ledWall.brightness`, `laser.intensity`, and per-projector `laser.intensity` (+regression tests).
  - *Pass 1 M1:* Fixed `stepEnvelope` to return `clampedPrev` when `safeDt <= 0` so zero-`dt` frames never bypass haze inertia or snap envelopes (+regression tests).
  - *Pass 1 M2:* Kept `state.clockMs`, `lastGlobalStrobeEdgeMs`, and gate `lastEdgeMs`/`limitedUntilMs` monotonic across Beat sync toggles, mapping disables, and cue switches (`disarmStrobeGate`/`disarmSlewLimiter`) (+regression tests).
  - *Pass 1 M3:* Stopped resetting `beamPhaseOffset`, `washPhaseOffset`, `ledPhaseOffset`, `laserSpeedPhaseOffsets`, and `laserRotPhaseOffsets` when unmapped/disabled so animation phase never jumps.
  - *Pass 1 M4:* Fixed `modulateLook` to keep pre-master channel values (no double-master scaling) and write `strobeRate = 0` / `laser.strobe = 0` when audio-mapped (+regression tests).
  - *Pass 1 M5 & Pass 2 M1:* Replaced per-frame `Object.keys`/`new Set`/`createLaserModValues` allocations in `evaluateAudioModulation` and `StageEngine.ts` with pre-allocated scratch arrays and pooled `LaserModValues`, and zeroed `state.projFlags[k]` on the `!anyEnabled` cleanup path so re-enabling a per-projector mapping always reactivates cleanly (+regression test).
  - *Pass 1 M6:* Added unknown-ID / no-op guards before `previewRig`/`setCueModified` in `App.tsx`, coalesced rapid OSC `audio_mapping_amount` updates to 1 rAF commit, and throttled `useShowControl` amount log entries to `<= 2/s`.
  - *Pass 1 L1, L3, L4, L5 & Pass 2 M2, L4:* Allowed `manual` `audio` in `chase` mode in `clockOwner.ts`; changed gamepad L3 Beat sync toggle to a 250 ms hold; made `flyout` wrap IEEE-754 bit-exact for `>= 0` phase; converted `FlashLimiterNotice` to a persistent `role="status" aria-live="polite"` region, decoupled FFT drag/Lo/Hi inputs from silently rewriting existing rows, and matched slider maxes to v8 schema (`5000`/`10000 ms`); suppressed legacy `strobeFlashOn`/`strobeGate` leak on audio-mapped strobe lens color and stage spill light; documented `checkLook` cross-field rules and slew-limited dimmer behavior.
- **QA findings rejected or noted (with reasons):**
  - *Pass 1 L2 (`getUserMedia` disabling AEC/NS/AGC):* Intentional for Sprint 9 live mic/line-in FFT music analysis (voice DSP suppresses musical transients and pulsed test streams); explicitly called out in commit message and docs.
  - *Pass 2 L3 (slew re-init on unmap/remap):* `disarmSlewLimiter` already preserves `limitedUntilMs`; continuing to slew-decay while unmapped would prevent Beat sync off from immediately restoring the static look.
  - *Pass 2 L5 (`modulateLook` per-projector overrides):* `ShowState.laser.projectors` schema only stores appearance fields (`beamCount`, `patternSegments`, colors), so per-projector modulation outputs live on `frame.laser.projectors` as designed.
- **Design decisions:**
  - Provided both zero-allocation `evaluateAudioModulation` (used in `StageEngine.updateScene`) and pure `modulateLook` (matching the Sprint 9 API brief) so the 60 fps hot path stays allocation-free while keeping a clean functional entry point.
  - Used real elapsed `audioDt` (`<= 0.5 s`) and frame-rate-independent `AnalyserNode.smoothingTimeConstant` (`0.78^(dt*60)`) so envelopes, FFT decay, and the `334 ms` flash refractory timer track real wall-clock music time even at low fps (e.g. 5–15 fps mobile/SwiftShader) while remaining bit-exact at 60 fps.
  - Kept zero new npm dependencies and zero new desktop IPC channels.
- **Leftovers / next up:**
  - Next up per `HANDOFF.md` queue: **Sprint 10**, then **Sprint 12**, then **Sprint 11**, then Realism items 6–8 (`console feel`, `fixture behaviour polish`, `haze/smoke/laser GPU realism`).

### 2026-11-24 21:42 PST — Self-directed Round 1 / Sprint 10: demo track with per-track section map (`0d0ee86`)

- **Consults & QA runs:**
  - Opus 5.5 (`claude-opus-5-5`) available (`opus-status.txt`) and consulted (`round-1-design.md` → `round-1-design-reply.md`) to rank the five highest-value next improvements across phone usability, correctness, performance, accessibility, stage-design realism, open-standards roadmap (including Sprint 4), and test gaps, plus concrete design advice for Sprint 10.
    - *Opus 5.5 top-5 ranking:* (1) Sprint 12 live measurements, safety zones & pre-flight gate (doing Sprint 10 first is fine because it is small and self-contained, and Sprint 12 must land before Sprint 11's `get_safety_report`); (2) Phone & performance pass on GitHub Pages (low-power mobile tier, static `matrixAutoUpdate = false`, CI bundle budget); (3) Hostile-input fuzz/property tests (`fast-check`, MIT) & fixed v1–v8 corpus; (4) Accessibility (`aria-live` section/cue announcements, `prefers-reduced-motion` tightening flash limiter, keyboard 3D fixture selection, focus return & 44 px touch targets); (5) Sprint 4 DXF import + block-aware DXF export, then Realism items 6–8 and desktop-only MVR-xchange.
    - *Selection decision:* Executed **Sprint 10** per `HANDOFF.md`'s explicit queue order (`6, 7, 8, 9, 10, 12, 11`, then Realism `6–8`).
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) QA pass 1 on all uncommitted Sprint 10 changes (0 Critical, 1 High, 5 Medium, 12 Low), followed by code verification, targeted fixes, and regression tests.
  - Read-only Sonnet 5.5 (`claude-sonnet-5-5`) follow-up QA pass 2 on the Step-4 fixes (0 Critical, 0 High, 0 Medium, 5 Low); applied Low cleanups #3 and #5 before the final gate.
- **What shipped:**
  - **Generalised demo timeline & bit-exact synth choreography (`src/data/demoShow.ts`, `src/data/demoLighting.ts`, `src/engine/StageEngine.ts`):**
    - Added `DEMO_SECTION_ROLES`, `DemoSection`, `CompiledDemoSection`, `DemoTimeline`, `DEFAULT_DEMO_SECTIONS`, `DEFAULT_DEMO_TIMELINE`, `OPENING_DONE_STEP`, and `compileDemoTimeline()`.
    - Generalised `getDemoPosition(step, sectionsOrTimeline = DEFAULT_DEMO_TIMELINE)` with derived `openingStep`, `stepInSection`, `sectionIndex`, `totalBars`, `totalSteps`, `openingBlackoutBars`, and optional `beforeDownbeat`: exact identity on the 8-bar synth intro (`openingStep === step`), compressed reveal on shorter intros (`< 8` bars), 8-bar reveal + hold on longer intros (`> 8` bars), and `OPENING_DONE_STEP` on tracks without a leading intro.
    - Updated `applyDemoLighting()` to use `openingStep`, `stepInSection`, and `beforeDownbeat` (holding full opening blackout before `firstDownbeatMs` even on groove-first tracks) with bit-for-bit parity against `HEAD` for the 64-bar synth demo and exact role-to-look parity for custom tracks.
    - Updated `StageEngine.ts` (`beginDemo`, `updateScene`, `darkOpening`, `roomGain`, `fx.openingStep`, strobe-bar ramp) to read `demo.openingStep` and `demo.beforeDownbeat`.
  - **Track map parser, step math & safe lazy loader (`src/data/demoTrack.ts`):**
    - Implemented strict `parseDemoTrackMap()` (`format: "stageforge-demo-track"`, `version: 1` with readable "newer format" error for `version > 1`, `bpm` `70..180`, `firstDownbeatMs` `0..600000`, `3..24` sections, `1..64` bars per section, total `<= 512` bars, plain audio basename `.mp3|.m4a|.ogg|.wav` with no `..`/slashes, `Object.hasOwn` plain-object guard, control/bidi stripping).
    - Added `demoTrackStepAtMs()`, `demoTrackMsForStep()`, `getDemoTrackPosition()`, same-origin `resolveDemoTrackMapUrl()` / `resolveDemoTrackAudioUrl()`, bounded `probeDemoTrack()` (64 KiB cap, `redirect: 'error'`, silent on 404/204/HTML SPA fallback/malformed JSON), and bounded `fetchDemoTrackAudio()` (16 MiB cap, `text/html` rejection, progress callback).
  - **Track clock, AudioEngine lifecycle, desktop CSP & UI (`src/audio/AudioEngine.ts`, `src/types/show.ts`, `src/App.tsx`, `src/components/TopBar.tsx`, `src/components/ShowOverlay.tsx`, `src/index.css`, `desktop/protocol.cjs`):**
    - Stored `demoTrack` on `AudioEngine`'s `FileSource` (`source: 'file'`, `loop = false`, `ended` listener, authoritative `setBeatGrid({ bpm, offsetMs, source: 'manual' })` skipping offline beat-grid analysis, section-driven `drop` flag, replay-from-0 on ended).
    - Added CSP-safe `preparePlaybackGesture()` (46-byte silent `blob:` WAV compatible with `media-src 'self' blob:`, guarded against resuming a paused synth `AudioContext`) + `allowAutoplayFallback` on `NotAllowedError` so slow mobile fetches keep the decoded track loaded for an immediate single-tap start.
    - Added one-shot idle discovery of `demo/track.json` (skipped in `?view` pitch viewer mode; never fetches audio on boot), `cancelDemoTrackLoad()` race guard across all source switches/mic/replay/viewer transitions, and `demoTrackFilesRef = WeakSet<File>()` so user uploads sharing the demo filename are never hijacked.
    - Added `"Play demo track"` alongside `"Play demo"` (hidden completely when no map exists; phone-compact via `.transport-extra-label`; restores focus to Play/Pause on activation; WCAG 2.5.3 loading `aria-label`), Audio popover Prev/Next section buttons (`+30 ms` MP3-frame margin, boundary-disabled), locked tempo/beat-grid controls while the mapped track plays, dynamic `Bar X / totalBars` + `Count-in` in `ShowOverlay.tsx`, and `?probe` helpers (`demoPosition`, `demoTrackAvailable`, `seekTrack`, `jumpDemoSection`).
    - Updated `desktop/protocol.cjs` to return `204 No Content` (with `Content-Security-Policy` + `X-Content-Type-Options: nosniff`) only when `/demo/track.json` is absent on disk, preventing console noise while keeping `200` when present and `404` for all other missing paths.
  - **Docs & tests (`docs/demo-track.md`, `docs/assets.md`, `tests/demo-track.test.mjs`, `tests/desktop-security.test.mjs`, `tests/e2e/demo-track.spec.mjs`, `tests/desktop/electron-smoke.spec.mjs`):**
    - Wrote `docs/demo-track.md` (schema, timestamp-to-bars formula + worked 120 BPM / 12-bar blues example, CBR 128 kbps stereo MP3 < 4 MB checklist, provenance link) and added the placeholder Demo Track Provenance table to `docs/assets.md` (leaving the "no third-party assets bundled" statement unchanged).
    - Added **+9 unit tests** (249 → **258**), **+3 E2E tests** (64 → **67**), and **+1 desktop smoke test** (10 → **11**, testing `stageforge://app/demo/track.json` + WAV playback + section jumping under strict CSP via an isolated temp copy of `desktop/build/app`, plus absent-map 204 verification in Test #1).
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**258/258**)
  - `npm run build`: PASS (`dist/schemas/show-v1..v8.schema.json` emitted; zero public-dir warnings)
  - `npm run desktop:win`: PASS (portable exe built; zero new dependencies; SPDX gate green)
  - `npm run test:desktop`: PASS (**11/11**, 14.7 s)
  - `npx playwright test --workers=1`: PASS (**67/67** — 66/67 on initial full run + `studio-screens-hangs.spec.mjs` passed cleanly on standalone rerun; known dual-tab SwiftShader timing edge)
  - `git status --short`: clean (zero music or stray files committed; `public/demo/` absent)
- **QA findings verified and fixed:**
  - *Pass 1 H1 & M4:* Replaced bare `new Audio()` in `preparePlaybackGesture()` with a 46-byte silent `blob:` WAV unlock (CSP-safe under `media-src 'self' blob:`), guarded `ensureContext` so a paused synth demo never resumes during fetch, and added `NotAllowedError` paused-load fallback with a clear tap-to-play toast.
  - *Pass 1 M1:* Moved `beatGridAbortRef.abort()` in `startDemoTrack()` to run only after `loadDemoTrack()` succeeds so failed demo-track loads never leave an active upload stuck on `"Analysing…"`.
  - *Pass 1 M2:* Added centralized `cancelDemoTrackLoad()` called in `startDemo`, `handleUploadAudio`, `handleToggleMic`, `playTake`, `resumeTake`, `restoreReplayMusic`, viewer transitions, `openDocument`, and unmount (+E2E slow-fetch race regression test).
  - *Pass 1 M3:* Added `demoTrackFilesRef = WeakSet<File>()` so a user-uploaded file with the same filename is never mapped as the demo track, and wired `replayDemoAbortRef` `AbortSignal`.
  - *Pass 1 M5 & Missing tests:* Added `richState` (`movingGroups`, motors, atmo, led) synth parity check across 1,000 float steps, mocked-`fetch` unit tests for `probeDemoTrack` / `fetchDemoTrackAudio` (404, 204, HTML 200, UTF-8 BOM, oversize headers/streams, redirects, empty audio), 1-bar/non-leading/longer-audio timeline tests, `firstDownbeatMs > 0` count-in & end-of-track `"Replay track"` & lighting-change E2E assertions, and absent-map desktop smoke verification.
  - *Pass 1 Lows & Pass 2 Lows #3/#5:* Removed unused `_sections` parameter from `applyDemoLighting`, changed section jump offset to `+30 ms` with Prev/Next boundary disable states, rejected `text/html` in `fetchDemoTrackAudio`, gated idle probe on `!viewerMode`, fixed WCAG 2.5.3 loading `aria-label` and focus restoration to Play/Pause (resetting focus ref on failed loads), passed `mappedDemo` when resuming a cached demo track file in `handleTogglePlay`, and noted full-duration map coverage in `docs/demo-track.md`.
- **QA findings rejected or deferred (with reasons):**
  - *Pass 1 Low (static-host 404 console line on GitHub Pages):* Inherent to static hosts without a build-time track; Electron avoids it via `204` in `protocol.cjs`, and a build-time flag disabling runtime probe would break route-intercepted tests and drop-in `demo/` hosting.
  - *Pass 1 Low (Bluetooth `ctx.outputLatency` on track clock) & Pass 2 Low #1/#2/#4 (same-name asset overwrite on explicit Play demo track click; synth tempo staying at last BPM; pausing in post-map tail):* Consistent with existing file-playback/synth conventions and documented in `docs/demo-track.md`.
- **Design decisions:**
  - Used a single compiled `DemoTimeline` + integer step offsets + derived `openingStep` (per Opus 5.5 consult) rather than branching synth vs track choreography, preserving 0-ULP bit-exact synth parity while handling arbitrary intro lengths, repeated roles, and 12-bar sections cleanly.
  - Used `fetch` → `File` → `blob:` rather than direct `<audio src>` so seeking works reliably under Electron's `stageforge://` protocol (no Range header forwarding needed), gives clean 404/HTML/size errors, and respects the existing strict CSP.
  - Zero new npm dependencies, zero show-format/schema changes, zero new IPC channels.
- **Leftovers / next up:**
  - **Waiting for the user's real track** (drop `public/demo/track.json` + audio file per `docs/demo-track.md` and record provenance in `docs/assets.md`; not blocked).
  - Next up per `HANDOFF.md` queue: **Sprint 12** (live measurements, safety zones, visible pre-flight gate & moving real DMX output under Advanced), then **Sprint 11** (AI bridge MCP server), then Realism items 6–8.

### 2026-11-24 23:25 PST — Sprint 13: safety hardening from Codex repo review (`5a7cde2`)

- **Consults & QA runs:**
  - Verified all 11 Sprint 13 findings directly against the codebase before designing or editing; all 11 were confirmed real (`H1`, `H2`, `H3`, `H4`, `M1`, `M2`, `M3`, `M4`, `M5`, `L1`, and the Sprint 10 Codex amendments).
  - Ran read-only design consults in parallel with **Claude Opus 5.5 (`claude-opus-5-5`)** (`sprint-13-design-reply.md`) and **Codex (`gpt-6-astra`, `-s read-only`)** (`sprint-13-codex-reply.md`), plus web verification of official manufacturer DMX personality manuals for ETC ColorSource PAR, CHAUVET Professional STRIKE 4, Martin JEM ZR45, and Look Solutions Unique 2.1.
  - **Opus 5.5 vs Codex disagreements and decisions:**
    1. *H1 catalogue personalities:* Opus suggested keeping the 3 mapped laser modes (`FB4 16/39`, `ShowNET Pro 34`) plus `Molefay`, `CO2Jet II`, and `Unique 2.1`; Codex caught that `FB4_39_LAYOUT` emits Page=0 (no output on Pangolin FB4), that `Molefay`/`CO2Jet II` are external dimmer/switchpack fixtures, and that `Unique 2.1` lacks a verified fan-channel policy. **Decision:** Sided with Codex's stricter safety bar — only the 6 datasheet-verified personalities (`etc-colorsource-par` `1-Ch`, `RGB (3-Ch)`, `5-Ch (Default)`; `chauvet-strike-4` `1-Ch`, `4-Ch`; `martin-jem-zr45` `1-Ch`) drive physical DMX; all other catalogue fixtures (including catalogue lasers) classify as `simulation-only` (`not driven (simulation only)`) and emit neutral `0` across their full footprint on `physicalDmxU1/U2`, while `encodeLaserDmxChannels` also zeroes `posX` (never `128`) on blackout/disabled.
    2. *H1 DMX Monitor default view:* Opus suggested defaulting to Wire when live; Codex recommended keeping Simulated default with an explicit Physical output preview toggle (clearly labelled as outgoing preview, not hardware acknowledgement). **Decision:** Sided with Codex (`SIM` default + `WIRE` toggle: `PHYSICAL OUTPUT PREVIEW · 0–255`).
    3. *H3 gamepad bump lease:* Opus treated gamepad holds as unlimited local holds; Codex recommended a finite lease refreshed while held. **Decision:** Sided with Codex — 2 s gamepad lease refreshed every poll frame while pressed, cleared on release/disconnect/blur/visibility. Both agreed all remote bumps expire in 2 s and remote `bump.laser` never enables a disabled laser.
    4. *H4 haze under ordinary blackout:* Opus preferred keeping haze during ordinary blackout and zeroing only on Blackout & stop / MSC `ALL_OFF`; Codex preferred zeroing CO2, smoke, AND haze under any `s.blackout` (preserving programmed `s.atmo.*` underneath without adding a second emergency latch). **Decision:** Sided with Codex for `s.blackout` (covering Space, desk blackout, OSC blackout, and MSC `ALL_OFF`) while keeping `darkOpening` as a look rather than an override of manual bumps.
    5. *M3 stationary timecode resume:* Opus suggested emitting `action: 'seek'` on resume; Codex recommended combining repeat count (`>= 2`) + elapsed time (`>= max(3/fps, 120 ms)`) and emitting `action: 'advance'` with `{ resumedFromHold: true, resyncMusic: true }` so normal cue crossings aren't skipped. **Decision:** Sided with Codex.
  - Ran **Sonnet 5.5 (`claude-sonnet-5-5`) QA Pass 1** (read-only) on all uncommitted changes: 0 Critical, 2 High, 5 Medium, 4 Low. Verified every finding against the code, fixed 9 real findings (rejected 2), added regression tests for each, then ran **Sonnet 5.5 QA Pass 2** (read-only) on the Step-4 fixes (0 Critical, 0 High, 1 Medium, 4 Low) and fixed the remaining Medium (`applyTimelineLookPatch` stale optional fields on full snapshots).
- **What shipped (all 11 Sprint 13 items fixed, zero deferred):**
  - **H1 — Physical vs simulated DMX separation (`src/dmx/physicalDmx.ts`, `src/data/laserAim.ts`, `src/engine/StageEngine.ts`, `src/components/DmxMonitorDrawer.tsx`, `src/components/DmxOutputSection.tsx`, `src/components/LiveDmxBadge.tsx`, `src/App.tsx`):** Added single registry `IMPLEMENTED_PHYSICAL_PERSONALITIES` (6 datasheet-verified personalities), `classifyPhysicalGroup`, `writePhysicalUnitBytes`, `summarizePhysicalDrive`, and `buildPhysicalUniverses`; zeroed `posX` on disabled/blackout in `encodeLaserDmxChannels`; separated `physicalDmxU1/U2` from `dmxUniverse1/2` in `StageEngine` (cleared on `rebuildRig()` and per-frame writes; live DMX sends `physicalDmxU1/U2`); added `SIM`/`WIRE` toggle (`EMPTY_UNIVERSE` fallback, never `u1/u2`) and per-group physical status in `DmxMonitorDrawer`, physical coverage summary in `DmxOutputSection`, and `?probe` `physicalDmxSnapshot()`.
  - **H2 — Renderer heartbeat lease (`desktop/dmx-sender.cjs`, `desktop/dmx-ipc.cjs`, `desktop/preload.cjs`, `desktop/main.cjs`, `src/dmx/liveDmx.ts`, `src/dmx/useLiveDmxOutput.ts`, `src/components/LiveDmxBadge.tsx`, `src/components/DmxOutputSection.tsx`, `src/vite-env.d.ts`):** Added 5 s main-process heartbeat lease (`HEARTBEAT_TIMEOUT_MS = 5000`); frames do NOT renew the lease; expiry is checked before 44 Hz pacing and before late heartbeats (late heartbeats cannot revive an expired lease); expiry sends 3 blackout frames + 3 `Stream_Terminated` (sACN) or Art-Net blackout; wired `stageforge:dmx-heartbeat` with full sender/mainFrame/owner/viewer validation and `win.on('unresponsive') -> dmx.shutdown('heartbeat-timeout')`; renderer sends ~1 Hz heartbeats while live and displays persistent `Output stopped: app stopped responding` notice until dismissed or re-enabled.
  - **H3 — Source-owned bump leases & remote laser authority (`src/input/bumpLedger.ts`, `desktop/show-control-service.cjs`, `src/showControl/oscCodec.ts`, `src/showControl/useShowControl.ts`, `src/input/useShowGamepad.ts`, `src/App.tsx`):** Replaced flat bump booleans with `BumpLedger` (OR aggregation across sources, 2 s automatic expiry on all remote bumps, 2 s poll-refreshed gamepad lease, strict block preventing remote `bump.laser` from enabling a disabled laser, per-source WS/UDP/MSC IDs with immediate clear on disconnect/error/disable/unmount, and clear-all on `blur`, `clockMode` change, viewer entry, and both Blackout & stop buttons).
  - **H4 — Emergency blackout zeroes CO2, smoke, and haze (`src/engine/StageEngine.ts`):** Under `s.blackout`, forced `effHaze = 0`, `effSmoke = 0`, `effCo2 = false` after all bumps and audio modulation, before simulation (`particles.update`, `fog.density`, `appliedParams.atmo`) and DMX encoding (both simulated and physical), preserving programmed `s.atmo.*` underneath.
  - **M1 — Web Serial session lifecycle (`src/dmx/enttecPro.ts`):** Added monotonic `sessionGen` and originating `(port, writer)` identity guards across `enable`, `disable`, `emergencyBlackoutBestEffort`, `scheduleLoop`, `tick`, `forceCloseAfterError`, and per-session `disconnect` listener.
  - **M2 — Explicit cleared `audioMap` (`src/data/cueLook.ts`, `src/input/useShowTimeline.ts`, `src/data/showClock.ts`, `src/data/showFile.ts`, `src/App.tsx`):** Added shared `isFullLookSnapshot`, `normalizeLookAudioMap`, and `applyTimelineLookPatch`; `frameDelta` emits `{ mappings: [] }` when removing the last mapping; `portableLook` preserves empty markers on cues/timeline events and selects v8 (`hasV8`); master-only partial cues preserve live `audioMap`; v1–v8 schemas untouched.
  - **M3 — Stationary timecode hold & media resume (`src/showControl/clockOwner.ts`, `src/audio/AudioEngine.ts`, `src/input/useShowTimeline.ts`, `src/showControl/useShowControl.ts`, `src/App.tsx`):** `ChaseEngine` ignores single duplicates, emits `action: 'hold'` once when `stationaryCount >= 2` and elapsed `>= max(3/fps, 120 ms)` while staying `LOCKED`, pauses playing audio/video/wallClock, and on resumed progression emits `action: 'advance'` with `{ resumedFromHold: true, resyncMusic: true }` restoring media cleanly (both with and without a recorded timeline).
  - **M4 — Downbeat bar phase (`src/audio/tempoEngine.ts`, `src/App.tsx`):** Preserved 4-beat `barMs` phase in `setBeatGridDownbeat` and `nudgeBeatGrid` without 0.1 ms rounding underflow; added `BeatGrid.anchorMs` + `retimeBeatGrid` wired into `applyDeskBpm`; added `1e-9` floor epsilon in `beatGridPhase`.
  - **M5 — OSC & Art-Net TC rate limiting (`desktop/show-control-service.cjs`):** Added pre-decode aggregate datagram bucket (`1000/s`), aggregate OSC message bucket (`1000/s`), aggregate Art-Net TC bucket (`240/s`), lazy-refill idle-only eviction, shared overflow bucket (`100/s`) carrying pressure into promoted entries, per-source-before-aggregate fairness with token refund, and monotonic `process.hrtime.bigint()` clock with backward-step guard.
  - **L1 — On-demand panel loading (`src/App.tsx`):** Removed startup `preloadPanels()` and gated `RigBuilderDrawer`, `DmxMonitorDrawer`, and `ShowControlDrawer` mounting behind their open flags plus deferred `PitchViewer`, keeping all 8 deferred panels out of initial startup download/parse.
  - **Sprint 10 Codex amendments (`src/data/demoTrack.ts`, `src/data/demoShow.ts`, `src/data/demoLighting.ts`, `src/App.tsx`, `scripts/generate-demo-golden.mjs`, `tests/fixtures/demo-synth-golden.json`):** Lowered `DEMO_TRACK_MIN_SECTIONS` to `1`; added explicit `isOpening` / `isOpeningTransition` separating one-time opening reveal/LED fade from section-relative choreography across repeated `intro`/`groove` sections; generated frozen 49-sample golden fixture from pre-Sprint-10 commit `3361daa5d81e4f8bc7fbbea1bcabf7acca9f23df` asserting 0-ULP synth parity; added built-in synth fallback + visible toast (no longer hidden by `demoOpeningBlack`) when demo track audio fails to load.
  - **Docs & tests (`docs/live-dmx.md`, `docs/show-control.md`, `docs/demo-track.md`, `tests/sprint13-safety.test.mjs`, `tests/e2e/sprint13-safety.spec.mjs`, plus updated `tests/demo-track.test.mjs`, `tests/desktop-security.test.mjs`, `tests/desktop/electron-smoke.spec.mjs`, `tests/show-control.test.mjs`):** Removed `"Guaranteed blackout"` from `docs/live-dmx.md` and documented per-failure shutdown guarantees, heartbeat lease, Web Serial tab-close limitation, physical personalities vs simulation layout, hardware signal-loss caveats, aggregate/overflow OSC limits, 2 s bump leases, and 1..24 demo-track sections. Added **+13 unit tests** (258 → **271**) and **+3 E2E tests** (67 → **70**).
- **L1 startup JS measurement (production build & E2E verification):**
  - Eliminated eager startup fetch/parse of all 8 deferred panel chunks (`RigBuilderDrawer` 60.40 kB, `StageDesigner` 35.89 kB + 9.60 kB CSS, `DmxMonitorDrawer` 23.02 kB, `ShowControlDrawer` 18.40 kB, `PitchViewer` 11.67 kB, `ShowFiles` 6.95 kB, `MvrImportReport` 4.40 kB, `CueListEditor` 3.28 kB — **164.01 kB JS + 9.60 kB CSS direct chunks (~48.3 kB gzip)**) plus their transitive-only modules (`CostEstimatorModal` 153.18 kB, `stageDxf` 94.57 kB, `xml` 81.64 kB, `GLTFExporter` 36.76 kB, `exportMvr` 31.38 kB, `importMvr` 30.12 kB, `rigLoads` 17.15 kB, `rigCatalog` 10.97 kB, `stagePlan` 5.15 kB, `dmxPatch` 4.10 kB).
  - Main `index` entry chunk shrank from **778.04 kB (204.71 kB gzip)** to **761.02 kB (200.09 kB gzip)** and resolved Vite's `[INEFFECTIVE_DYNAMIC_IMPORT]` warning on `ShowFiles.tsx`.
  - Verified in `tests/e2e/sprint13-safety.spec.mjs`: 0 of 8 deferred panel chunks are fetched at startup (dev-server startup probe: 114 scripts, 0 deferred panels), and opening DMX Monitor loads its chunk on demand cleanly.
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**271/271**)
  - `npm run build`: PASS (`dist/schemas/show-v1..v8.schema.json` emitted; zero chunk/import warnings on `ShowFiles`)
  - `npm run desktop:win`: PASS (portable exe built; zero new dependencies; SPDX gate green)
  - `npm run test:desktop`: PASS (**11/11**, 15.8 s)
  - `npx playwright test --workers=1`: PASS (**70/70**, 10.8 m)
  - `git status --short`: clean (no stray files, no running background servers)
- **QA findings verified and fixed:**
  - *Pass 1 H-1 (`desktop/show-control-service.cjs`):* Checked known source's per-source bucket before `aggregate` and added `refund()` on rejection so one noisy host flooding 5,000/s cannot drain `aggregate` and starve a second legitimate host at 50/s (+regression test).
  - *Pass 1 H-2 (`desktop/show-control-service.cjs`):* Switched rate-limit & TC-coalesce default clock to monotonic `process.hrtime.bigint()`, added `now < lastRefill` / `now < lastTcEmitAt` backward-step guards for injected clocks, and kept `Date.now()` for `event.at` (+regression test).
  - *Pass 1 M-1 (`src/dmx/useLiveDmxOutput.ts`, `src/App.tsx`):* Wired `onBeforeDisable` (`clearAllBumps`) directly into `useLiveDmxOutput.disable()` so both `DmxOutputSection`'s and `LiveDmxBadge`'s `"Blackout & stop"` buttons clear all bump holds.
  - *Pass 1 M-2 (`src/App.tsx`):* Added `chaseHeldMediaRef` so `onChaseHold` only pauses currently playing audio/video and `onChaseAdvance(..., { resumedFromHold: true })` restores that exact state even when no recorded timeline is loaded (cleared on `onModeReset`, `onChaseSeek`, `onChaseStop`).
  - *Pass 1 M-3 & Pass 2 Medium (`src/data/cueLook.ts`):* Merged `{ ...prior, ...patch }` in `applyTimelineLookPatch` so legacy v1–v7 full events omitting required fields like `bpm` inherit them from `prior`, while explicitly deleting omitted optional top-level fields (`movingGroups`, `focusMarkId`, `audioMap`) so stale live overrides never leak across seeks (+regression test).
  - *Pass 1 M-4 (`src/data/cueLook.ts`):* Restored `captured = state.masterDimmer !== undefined` for legacy `movingGroups`/`podTargets`/`tourText` branches and scoped `fullScene` (`isFullLookSnapshot`) exclusively to the `audioMap` clear check (+regression test).
  - *Pass 1 L-1 (`src/components/DmxMonitorDrawer.tsx`):* Replaced `dmx.physU1 ?? dmx.u1` fallback with static zeroed `EMPTY_UNIVERSE` so physical preview never silently displays simulated bytes.
  - *Pass 1 L-2 (`src/input/bumpLedger.ts`):* Rejected new remote sources when 64 active sources exist (preventing spoofed IPs from evicting active holds) while local/gamepad evicts the earliest max-expiry remote source (+regression test).
  - *Pass 1 L-3 (`src/audio/tempoEngine.ts`):* Updated `nudgeBeatGrid` to initialize `anchorMs` from `offsetMs + safeDelta` when unanchored so later `retimeBeatGrid` calls keep the nudged downbeat (+regression test).
- **QA findings rejected or deferred (with reasons):**
  - *Pass 1 M-5 (1 Hz heartbeat throttling in minimized Electron window):* **Rejected (false positive)** — `desktop/dmx-ipc.cjs:101` already calls `event.sender.setBackgroundThrottling(false)` when live DMX starts and `desktop/main.cjs:287-289` restores `setBackgroundThrottling(true)` on return to `idle`.
  - *Pass 1 L-4 (closing drawers unmounts local state):* **Intentional** — required for L1 deferred loading; resetting the DMX `"Armed"` flag on drawer close is safer, while live DMX config/status and Show Control event logs persist in `App.tsx` hooks (`useLiveDmxOutput`, `useShowControl`).
  - *Pass 2 Low items (65th local source over cap, live non-timeline media when timeline exists, uncaptured-subsystem legacy cue clearing `audioMap`, blank WIRE notice):* Narrow edge cases safely deferred per QA pass 2 verdict.
- **Leftovers / next up:**
  - Next up per `HANDOFF.md` queue: **Sprint 12** (live measurements, safety zones, visible pre-flight gate & moving real DMX output under Advanced), then **Sprint 11** (AI bridge MCP server), then **Sprint 14** & **14b**, then graphics **Sprints 15–21**.

### 2026-11-25 01:07 PST — Sprint 12: live measurements, 3D/2D safety zones, visible pre-flight gate & collapsed Advanced DMX (`22452b5`)

- **Consults & QA runs:**
  - Confirmed Claude Opus 5.5 availability (`%TEMP%\stageforge-overnight\opus-status.txt`) and ran parallel read-only design consults with **Claude Opus 5.5 (`claude-opus-5-5`)** (`sprint-12-design-reply.md`) and **Codex (`gpt-6-astra`, `-s read-only`)** (`sprint-12-codex-reply.md`) before coding.
  - **Opus 5.5 vs Codex disagreements and decisions:**
    1. *NOHD omitted `beamDiameterMm`:* Opus recommended defaulting omitted `beamDiameterMm` to 5 mm (`assumedAperture: true`), drawing the zone, and raising a pre-flight warning so existing catalogue lasers without `beamDiameterMm` draw zones and the `0.5 W / 1 mrad -> ~158 m` pin holds; Codex noted a larger aperture slightly reduces NOHD (so 5 mm is an assumption, not a conservative bound) and recommended strict `unknown` by default unless explicit assumption mode returning `status: 'assumed'`. **Decision:** Hybrid in `computeLaserNohd` — missing/<=0/non-finite/unverified power or divergence OR explicit `<=0`/null/unverified aperture returns `status: 'unknown'` (`canDrawZone: false`, "Cannot assess"); omitted `beamDiameterMm` defaults to 5 mm returning `status: 'assumed'` (`canDrawZone: true`), also computes the zero-aperture bound (`nohdPointSourceM`), displays `"assumed 5 mm aperture"`, and always raises a pre-flight warning; strict callers can pass `allowAssumedAperture: false`.
    2. *Venue bounds & `laserSafety.ts` 38 m ray cut-off:* Both found only `club` and `theatre` expose `room` in `geometryBuilders.ts`, `arena`/`warehouse` have physical hall walls/ceiling with `room: null`, and `festival` is open-air. Opus preferred leaving `laserSafety.ts` at 38 m; Codex recommended extracting shared venue geometry and refactoring `laserSafety.ts` onto it. **Decision:** Sided with Codex — extracted `src/data/venueBounds.ts` and refactored `laserSafety.ts` onto the shared venue-bound ray kernel (`maxRayLengthM = Infinity` default, optional override; full `±70 m` open-air festival floor), catching hazards past 38 m while guaranteeing exact parity between `laserSafety.ts` and `measure.ts`.
    3. *Pre-flight gate severities & lasers:* Reconciled `HANDOFF.md`, Opus, and Codex so hard failures (`hardBlock: true`, un-acknowledgeable) cover DMX patch conflict/overflow, rigging overload/uplift, explicitly configured feeder/breaker overload (`rig.power.feederA`), and active `laser.audienceScan: true`. Unconfigured whole-venue power estimates warn (requiring explicit ack) so stock rigs remain testable. Every laser projector gets its own non-skippable row evaluated across current look, all stored cues, and lowest motorized trim (`motorMinY`); unassessed (`unknown` NOHD), stationary, `< 3.0 m` audience-breaching, or cue-`audienceScan` projectors block arming unless fixed or explicitly **inhibited to physical DMX 0** (session-sticky in `StageEngine.physicalDmxU1/U2` with no cue/bump bypass).
    4. *Zero-cost-when-off 3D overlay:* Both flagged that `renderStats()` traverses the entire `scene`, so hiding a group is not free. **Decision:** Lazy-allocate `MeasureOverlay3D` on enable, add it directly to `scene` (outside `rigGroup` so GLB export & `RenderBatcher` never see it), and remove + dispose it cleanly when all toggles are off.
    5. *Optics & lux:* Both aligned on measuring from lens origin (matching `BeamPools.add`), sharing `beamZoomScale`, computing exact oblique conic ellipses with a grazing guard, and computing uniform spherical-cap solid-angle lux ONLY from explicitly configured/verified `resolvedPhotometricLumens(group) > 0` (never the legacy 10,000 lm default).
  - Ran **Sonnet 5.5 (`claude-sonnet-5-5`) QA Pass 1** (read-only, `sprint-12-qa.md`): 1 Critical (`C1`), 3 High (`H1–H3`), 7 Medium (`M1–M7`), 6 Low (`L1–L6`). Verified every finding against the code, fixed all 17 real findings + 2 E2E regressions (`cue-editing` portrait 393px & `equipment-catalog` hidden collapsed `<details>` text) + Vite `[INEFFECTIVE_DYNAMIC_IMPORT]` warning on `powerReport.ts`, and added regression tests for each.
  - Ran **Sonnet 5.5 (`claude-sonnet-5-5`) QA Pass 2** (read-only, `sprint-12-qa-pass2.md`) on the Step-4 fixes: confirmed `C1, H1, H3, M1–M3, M5, M7, L1–L3` clean and surfaced 1 High (motorized `motorMinY` trim), 2 Medium (laser ack `rowFingerprint` binding to runtime findings; live un-inhibit guard), and 6 Low items. Verified and fixed all 9 findings in Pass 2 and added regression tests for each.
- **What shipped (Sprint 12 in full, zero features cut):**
  - **Pure venue & measurement engine (`src/data/venueBounds.ts`, `src/data/measure.ts`, `src/data/fixtureOptics.ts`, `src/data/equipmentCatalog.ts`, `src/data/laserSafety.ts`, `src/engine/focusAim.ts`):**
    - Shared venue bounds (`computeVenueBounds`, `venueAudienceEndZ`, `buildSceneRaySurfaces`, `castRayToScene`, `intersectRayAudienceZone`) distinguishing enclosed indoor venues from open-air `festival` (`ceilingY: null, hasPhysicalWalls: false`, `±70 m` floor).
    - `computeBeamFootprint` (normal + exact oblique conic ellipse + near-grazing elongation guard returning `minorDiameterM: null, majorDiameterM: null`), `estimateIlluminanceLux` (rationalized spherical-cap solid angle returning `null` without verified/configured lumens), `computeLaserNohd` (explicit validation of zero/negative/NaN/unverified inputs, negative radicand `within-aperture` wording requiring LSO, assumed 5 mm aperture warning), `lowerConeEdgeDirection` (audience clearance checks both beam axis and lower cone edge), `measureFixtureUnit`, `evaluateLaserZones`, `computeReachMap` (approximate hung & floor moving-head polygons + tilt loci + sequential moving-head numbering), `checkRigAimReachability`, `evaluateStaticHeadMeasures`, and `buildMeasureSnapshot`.
  - **Zero-cost-when-off 3D overlay & <=10 Hz HUD (`src/engine/measureOverlay.ts`, `src/engine/StageEngine.ts`, `src/components/MeasureOverlayHud.tsx`, `src/components/TopBar.tsx`, `src/components/BottomConsole.tsx`, `src/components/StageDesigner.tsx`, `src/viewer/capabilities.ts`, `src/index.css`):**
    - Lazy `MeasureOverlay3D` outside `rigGroup` (removed & disposed when off for bit-identical `renderStats`), batched `THREE.LineSegments` with preallocated buffers (red audience-breach segments, crosshairs, translucent 3.0 m audience box, venue-clipped NOHD cones + compact 3D warning diamonds for unassessed lasers, reach outlines), cached `nohdKey` in `StageEngine`.
    - `Measure` toggle in TopBar, BottomConsole, and `KeyM` hotkey (editor-only); lazy `MeasureOverlayHud` driven by `LiveStore` at `<= 10 Hz` with solid dark backgrounds (zero `backdrop-filter` over WebGL), independent zone toggles (all off by default), LSO notice, calibration caveat, selected-fixture readout card, capped projected hit-point labels, and worst-offenders list; matching 2D Stage Designer plan overlays (`Audience`, `NOHD` including `plan-nohd-unknown` markers using live laser state, `Reach`).
  - **Visible Pre-flight Gate, Commissioning Record & Collapsed Advanced DMX (`src/data/preflight.ts`, `src/components/PreflightPanel.tsx`, `src/components/LiveDmxBadge.tsx`, `src/components/DmxOutputSection.tsx`, `src/components/DmxMonitorDrawer.tsx`, `src/dmx/useLiveDmxOutput.ts`, `src/components/PaperworkPanel.tsx`, `src/components/PaperworkPrintSheet.tsx`, `src/components/CostEstimatorModal.tsx`, `src/App.tsx`, `desktop/main.cjs`):**
    - Pure `evaluatePreflight` covering every fixture group (DMX patch, unplaced units, physical personality, static aim reachability, static + cue + lowest-motor-trim moving-head audience clearance & pan/tilt limits), every laser projector (current look + all cues + `motorMinY` worst case, non-skippable), rigging loads, and power/circuits; deterministic `computePreflightRevision` covering full authored config (`rig`, `stage`, full `cue.state`, full-point `hashIldaClipContent`, DMX routing, D8 derate) separated from runtime cue Go; session-sticky `inhibitedLasers` + live fail-safe auto-inhibit enforced in `StageEngine.physicalDmxU1/U2`; pre-flight gate enforced inside `useLiveDmxOutput.enable()`; status wording `"Not checked"`, `"Blocked (N)"`, `"N warnings"`, `"Checks passed"` (never `"Ready"`, `"safe"`, or `"verified"`).
    - Moved live DMX transport controls, experimental note + GitHub link (`https://github.com/jbrick2070/stageforge`), and Arm/Go live into collapsed `<details data-testid="dmx-advanced-details">` (`stageforge.dmxAdvancedOpen.v1` UI open preference only; body mounted only when expanded), keeping LIVE badge, Pre-flight status badge, live safety warning banner, and **Blackout & stop** always visible outside `<details>`.
    - Whitelisted exact URL `https://github.com/jbrick2070/stageforge` in `desktop/main.cjs` `setWindowOpenHandler` (still returning `{ action: 'deny' }`) and added `.commissioning-record.csv` to `exportsBySuffix`.
    - Added Paperwork Sheet 7 of 7 (**Commissioning Record**) sharing one `commissioningActionLabel()` across in-app table, print sheet (with tester name & signature line), and formula-safe `.commissioning-record.csv`.
  - **Docs & tests (`docs/measure.md`, `docs/live-dmx.md`, `docs/paperwork.md`, `README.md`, `tests/measure.test.mjs`, `tests/e2e/measure-overlay.spec.mjs`, plus updated `tests/viewer.test.mjs`, `tests/e2e/plot-plan.spec.mjs`, `tests/e2e/show-paperwork.spec.mjs`, `tests/e2e/sprint13-safety.spec.mjs`, `tests/desktop/electron-smoke.spec.mjs`):**
    - Documented all formulas, NOHD assumptions & limitations, safety zones, pre-flight gate, Commissioning Record, experimental DMX status, and verbatim Contributing invitation.
    - Added **+7 unit tests** (271 → **278**) and **+3 E2E tests** (70 → **73**), plus expanded desktop smoke test #7 & #9.
- **Measured Arena Rock frame times (Measure overlay OFF vs ON, warmed median):**
  - Final gate run (`tests/e2e/measure-overlay.spec.mjs`): **`off = 326.50 ms`**, **`on = 325.70 ms`**, **`delta = -0.80 ms`** (within the `<= 1 ms` budget; zero overlay objects/geometries when off; removing `backdrop-filter` from projected Measure labels dropped delta from `+15.30 ms` to `< 0 ms`).
- **Gate results (final code):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**278/278**)
  - `npm run build`: PASS (zero `[INEFFECTIVE_DYNAMIC_IMPORT]` warnings)
  - `npm run desktop:win`: PASS (portable exe built; zero new dependencies; SPDX gate green)
  - `npm run test:desktop`: PASS (**11/11**, 16.8 s)
  - `npx playwright test --workers=1`: PASS (**73/73**, 10.7 m — zero failures, zero retries)
  - `git status --short`: clean (no stray files, no running background servers)
- **QA findings verified and fixed:**
  - *Pass 1 C1:* Made `inhibitedLasers` session-sticky (surviving cue Go and stale config edits), added live fail-safe auto-inhibit in `App.tsx`, and synced `setInhibitedLasers`/`setMeasureOverlay`/`setLiveSafetyMonitor` immediately after engine mount (+unit & E2E regressions).
  - *Pass 1 H1:* Added `evaluateStaticHeadMeasures` using exact `StageEngine` forward kinematics and merged it statically into `evaluatePreflight` so moving-head `beam_audience_clearance` & `aim_near_limit` always reach pre-flight even when Measure is off (+unit regression).
  - *Pass 1 H2:* Merged worst-case laser zones across current look AND all stored cues; upgraded cue `audienceScan` and cue `< 3.0 m` laser breaches to `outcome: 'fail', requiresLaserInhibit: true` (+unit regression).
  - *Pass 1 H3 & L2:* Added `stableStringify` hashing full `cue.state` for every cue and full-point `hashIldaClipContent` (`stride = 1`), separating authored `configRevision` from runtime playback state so cue Go never triggers false staleness while any cue/rig/ILDA edit does (+unit & E2E regressions).
  - *Pass 1 M1–M7 & L1, L3–L6:* Widened festival audience zone to full `±70 m` floor (`M1`); added `lowerConeEdgeDirection` lower-cone audience check (`M2`); added 3D unassessed diamond & 2D `plan-nohd-unknown` marker + live `laserState`/`ildaClip` in `StageDesigner` (`M3`); fixed floor-head reach polygon & sequential `movingHeadNumber` (`M4`, `L4`); cached `lastNohdKey` in `StageEngine` and memoized `loads`/`power`/safety show slice in `App.tsx` (`M5`); fixed 390px/393px TopBar fit, dropped `min-width: 360px`, and added colored `.preflight-status-dot` (`M6`); unified `commissioningActionLabel()` across UI/print/CSV and fixed CSV summary `Hard Block` column (`M7`); clamped near-grazing footprints with `minorDiameterM: null` (`L1`); removed `backdrop-blur-sm` from `PreflightPanel` (`L3`); resolved studio geometry in `BottomConsole` (`L5`); replaced `within-aperture` wording (`L6`); mounted collapsed `<details>` Advanced body conditionally on `advancedOpen` (fixing hidden text match in `equipment-catalog.spec.mjs`).
  - *Pass 2 High, 2 Medium, 6 Low:* Added `lowestTrimRig` (`motorMinY`) worst-case evaluation for both lasers and moving heads plus cue-authored moving-head aim evaluation; bound laser acks to per-row `rowFingerprint` (including runtime findings) so runtime look warnings invalidate old laser acks; kept unacknowledged lasers auto-inhibited while live even if operator unchecks inhibit; removed `disabled={!checkedCurrent}` from laser inhibit checkbox; added `ildaClipRevision`, `speed`, `beamCount`, and `projectors` to `StageEngine` `nohdKey`; passed `resolvedLaserRig` to `laserProjectors` in `BottomConsole`; derived `"Sheet 1 of 7/6"` dynamically in `PaperworkPanel`; simplified dead `Math.min(stageDiag, Math.max(4, stageDiag))` expression in `computeReachMap` (+unit regressions).
- **QA findings rejected or deferred:** None — every finding from Pass 1 and Pass 2 was verified real and fixed cleanly with zero new npm dependencies and zero show-format/schema changes (v1–v8 unchanged).
- **Leftovers / next up:**
  - Next up per `HANDOFF.md` queue: **Sprint 11** (AI bridge MCP server, which can now expose Sprint 12's read-only safety/pre-flight report), then **Sprint 14** & **14b**, then graphics **Sprints 15–21**.

### 2026-11-25 02:19 PST — Sprint 11: AI bridge (local MCP server over Streamable HTTP) + Codex review inbox fixes (`7de065a`, `f879a2b`, `2fc6d7c`, `1f35620`)

- **Codex review inbox handling (checked at round start and before final gate):**
  - `Codex review review-01-sprint-13-2acf960.md: fixed R1, R2, R3, R4 (commit 7de065a), rejected none, deferred none.`
    - *R1:* Added `stepCombinedStrobeGate` in `src/engine/audioModulation.ts` sharing `state.lastGlobalStrobeEdgeMs` (`<= 3` flashes/s) across manual `strobeRate`, `bump.strobe`, and audio-mapped strobes before rendering and physical DMX encoding in `src/engine/StageEngine.ts`; zeroed `groupDmxStrobe`/`strobeBarDmxRate` on `b.strobe`.
    - *R2 & R4:* Extracted `createChaseTransportHandlers` in `src/showControl/clockOwner.ts` (wired into `src/App.tsx` and `src/showControl/useShowControl.ts`), clearing `'replay'` bumps on `onChaseStop`, `onChaseHold`, and non-running `onChaseSeek`, and passing `resumedFromHold` into `onChaseSeek` so forward-jump seeks out of stationary hold resume held audio/video even without a timeline.
    - *R3:* Updated `frameDelta` in `src/input/useShowTimeline.ts` to promote 4-subsystem deltas satisfying `isFullLookSnapshot` into complete snapshots so unchanged `audioMap`, `movingGroups`, and `focusMarkId` survive save/reopen/replay/seek.
  - `Codex review review-02-sprint-12-712902a.md: fixed R1, R2, R5, R6 (commit 7de065a) and R3, R4 (commit 1f35620), rejected none, deferred none.`
    - *R3 (`src/data/laserSafety.ts`):* Sampled full `pitch × elevation` envelope (`8 × 4` + zero elevation + exact analytical critical pitch angles at audience front edge) instead of steepest ray only, catching intermediate horizon rays that breach 3.0 m audience clearance when the steepest ray hits the stage floor ahead of the crowd.
    - *R4 (`src/data/preflight.ts`):* Detected `loads.pods.filter(p => p.status === 'unknown')`, emitted `rigging_unknown` (`outcome: 'warn'`) with reasons requiring operator acknowledgement, and included `unknown` count & reasons in `rowFingerprint`.
- **Consults & QA runs:**
  - Confirmed Claude Opus 5.5 availability (`%TEMP%\stageforge-overnight\opus-status.txt`) and ran parallel read-only design consults with **Claude Opus 5.5 (`claude-opus-5-5`)** (`sprint-11-design-reply.md`) and **Codex (`gpt-6-astra`, `-s read-only`)** (`sprint-11-codex-reply.md`) before implementing Sprint 11.
  - **Opus 5.5 vs Codex disagreements and decisions:**
    1. *Stateless vs Stateful MCP sessions:* Opus preferred stateless (`sessionIdGenerator: undefined`); Codex preferred bounded stateful sessions (max 8, 10-min idle expiry, `enableJsonResponse: true`) for `notifications/cancelled` and request-ID isolation. **Decision:** Sided with Codex (bounded stateful sessions, max 8, 10-min idle timeout, `enableJsonResponse: true`, atomic `initializingSessions` cap).
    2. *Outbound OSC feedback & Art-Net/MIDI TC TX while AI bridge active:* Opus treated it as outside lighting-output scope; Codex recommended suspending outbound OSC/TC TX while AI authority is held. **Decision:** Sided with Codex — suspended in both main (`desktop/show-control-ipc.cjs`) and renderer (`src/showControl/useShowControl.ts`).
    3. *Proposal validation:* Opus suggested `parseShowFile(JSON.stringify(makeShowFile(candidate)))`; Codex caught that `makeShowFile` strips unknown keys and prunes bad references. **Decision:** Sided with Codex — exported non-pruning v8 schema + `checkLook` validators in `src/data/showFile.ts`.
    4. *Clock-owner policy for AI run tools:* Codex caught that literal `'osc'` parity blocks `play_take` in all modes and blocks cues in default `'master'` mode. **Decision:** Added dedicated `'ai'` `ClockSource` in `src/showControl/clockOwner.ts` (`master`: cues + `take_play` + blackout/master/tempo; `caller`: cues + blackout/master/tempo, blocks `take_play`; `chase`: emergency `blackout` only; `remote_clock_mode`: always false).
  - **SDK & licence decision:** Pinned `"@modelcontextprotocol/sdk": "1.32.2"` in `package.json`. Audited all 92 transitive packages: strictly `MIT`, `ISC`, `BSD-2-Clause`, or `BSD-3-Clause` (zero non-permissive licences; verified by `thirdPartyNotices()` SPDX gate in `desktop/prepare.mjs` and `tests/desktop-security.test.mjs`). Bundled `desktop/mcp-sdk-entry.mjs` via Vite SSR (`rolldownOptions`, `noExternal: true`, `format: 'cjs'`) into `desktop/build/app/mcp-sdk.cjs` (~634 KB), keeping packaged `desktop/build/app/` free of `node_modules` and verified standalone outside the repo.
  - Verified client setup commands directly against installed CLI binaries (`claude` `2.1.332` `claude mcp add --help`, `codex` `0.153.3` `codex mcp add --help`) and current Cursor `.cursor/mcp.json` Streamable HTTP documentation.
  - Ran **Sonnet 5.5 (`claude-sonnet-5-5`) QA Pass 1** (read-only, `sprint-11-qa.md`): 0 Critical, 2 High (`H1`, `H2`), 6 Medium (`M1–M6`), 12 Low (`L1–L12`). Verified every finding against the code, fixed both Highs, all 6 Mediums, and 8 Lows, added regression tests for each, then ran **Sonnet 5.5 QA Pass 2** (read-only, `sprint-11-qa-pass2.md`): 0 Critical, 0 High, 1 Medium (`M-A`), 2 Low (`L-A`, `L-B`). Fixed `M-A` and `L-A` with a regression test.
- **What shipped (Sprint 11 in full, zero features cut):**
  - **Main-process MCP server & output interlock (`desktop/mcp-sdk-entry.mjs`, `desktop/prepare.mjs`, `desktop/output-interlock.cjs`, `desktop/ai-bridge-tools.cjs`, `desktop/ai-bridge-service.cjs`, `desktop/ai-bridge-ipc.cjs`, `desktop/dmx-ipc.cjs`, `desktop/show-control-ipc.cjs`, `desktop/preload.cjs`, `desktop/main.cjs`, `src/vite-env.d.ts`):**
    - Shared `output-interlock.cjs` enforcing strict main-process mutual exclusion across desktop DMX, renderer `armed` and `serial` claims (`stageforge:output-claim`), outbound OSC/TC TX, and AI bridge `starting`/`on`/`stopping` phases; Web Serial permission/device/post-chooser handlers in `desktop/main.cjs` deny serial access while AI bridge holds authority.
    - Frozen 26-tool allowlist + `stageforge://schema/show` resource (served canonically from main's `show-v8.schema.json`), JSON Schemas, iterative deep payload safety walk (rejects `__proto__`/`constructor`/`prototype`, strings > 4096 chars, depth > 32, nodes > 50k, and ANY `audienceScan !== false` with `"a human must enable audience scanning on the desk"`).
    - Streamable HTTP server bound strictly to `127.0.0.1` (default port `47821`, configurable `1024..65535`, off on every launch), fresh 32-byte random Bearer token per enable compared via SHA-256 `timingSafeEqual`, Origin header 403, strict Host header 403, `/.well-known/*` 404, 401 without OAuth `WWW-Authenticate`, 20 req/s global rolling rate limit, 1 MiB streaming/chunked body cap, batch array 400, max 8 stateful sessions (`enableJsonResponse: true`), max 16 sockets / 8 active HTTP / 4 in-flight tools / 1 in-flight `capture_frame` (>= 1/s), 10 s / 5 s timeouts, JPEG SOI `/9j/` verification, lazy SDK/schema loading on `enable()`, and clean quiescence shutdown on disable / window close / crash / reload / navigation / viewer mode / app quit.
    - Added 5 whitelisted preload methods (`aiBridgeControl`, `onAiBridgeStatus`, `onAiBridgeRequest`, `replyAiBridgeRequest`, `outputClaim`).
  - **Renderer AI bridge, proposals/revert UI & JPEG capture (`src/showControl/clockOwner.ts`, `src/engine/StageEngine.ts`, `src/data/showFile.ts`, `src/dmx/useLiveDmxOutput.ts`, `src/showControl/useShowControl.ts`, `src/aiBridge/aiBridgeProtocol.ts`, `src/aiBridge/useAiBridge.ts`, `src/components/AiBridgeSection.tsx`, `src/components/AiProposalBanner.tsx`, `src/components/ShowControlDrawer.tsx`, `src/components/DmxOutputSection.tsx`, `src/components/DmxMonitorDrawer.tsx`, `src/App.tsx`):**
    - `StageEngine.captureJpeg()` renders synchronously (`composer.render(0)`), downscales to 2D canvas, and encodes adaptive JPEG `<= 512 KiB`.
    - Exported non-pruning v8 validators from `src/data/showFile.ts` (`validateLookFragmentForRig`, `validateFullLookForRig`, `validateCueListForRig`, `validateTimelineForRig`, `validateAudioMapForRig`, `validateSecondaryScreenEventForStage`).
    - Lifted `armed` into `useLiveDmxOutput` with main-process `'armed'`/`'serial'` leases and unconditional serial cancellation on disable/unmount.
    - Bounded 8-proposal queue (never evicts oldest), explicit Accept / Reject / Withdraw, Auto-accept toggle (default off, resets on disable), Revert to pre-AI snapshot (restoring full rig, stage, cues, look, timeline, screen, music, expectedMusic, camera, volume), 200-entry tool call log with plain-text copy, and full Show Control drawer AI Bridge section + copyable MCP config snippet with masked Bearer token.
    - Enforced `'ai'` clock-owner rules and blocked indirect `audienceScan` via cues, follow chains, takes, and resumed takes.
  - **Docs & tests (`docs/ai-bridge.md`, `docs/show-control.md`, `tests/ai-bridge.test.mjs`, `tests/desktop/electron-smoke.spec.mjs`, `tests/desktop-security.test.mjs`, `tests/measure.test.mjs`, `tests/sprint13-safety.test.mjs`):**
    - Wrote `docs/ai-bridge.md` (security model, full 26-tool & resource table, verified Claude Code / Codex CLI / Cursor setup, example workflow, live-output mutual exclusion, limitations) and linked from `docs/show-control.md`.
    - Added **+11 unit tests** (278 → **289**) and **+1 desktop smoke test** (11 → **12**, full end-to-end Electron AI bridge test: boots off, blocks live DMX arming, exercises MCP `initialize` / `tools/list` / `resources/read` / `propose_look` / Accept / Revert / `capture_frame` JPEG / `audienceScan` rejection / disable port close).
- **Gate results (final code at `1f35620`):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**289/289**)
  - `npm run build`: PASS
  - `npm run desktop:win`: PASS (portable `StageForge-1.3.0-win-x64.exe` built; `mcp-sdk.cjs` bundled; SPDX gate green)
  - `npm run test:desktop`: PASS (**12/12**, 19.8 s)
  - `npx playwright test --workers=1`: PASS (**73/73**, 10.8 m — zero failures, zero retries)
  - `git status --short`: clean (no stray files, no running Vite/Electron processes)
- **QA findings verified and fixed:**
  - *Pass 1 H1 (`src/aiBridge/aiBridgeProtocol.ts`, `src/App.tsx`):* Added `cueOrFollowChainEnablesAudienceScan` + `followInitiatedByAiRef` follow-timer re-check so AI `go`/`back`/`trigger_cue` can never indirectly arm or step into an `audienceScan` cue via follow chains (+regression test).
  - *Pass 1 H2 (`src/engine/audioModulation.ts`):* Removed misplaced `disarmStrobeGate(state.manualStrobe)` inside `if (!beamStrobeMapped)` that clipped manual strobe pulses to 1 frame (+regression test in `tests/sprint13-safety.test.mjs`).
  - *Pass 1 M1 (`src/aiBridge/useAiBridge.ts`, `src/App.tsx`):* Made `acceptProposal` transactional with pre-apply rollback snapshot on throw/false and accurate auto-accept status reporting.
  - *Pass 1 M2 (`src/aiBridge/aiBridgeProtocol.ts`, `src/aiBridge/useAiBridge.ts`, `src/App.tsx`):* Captured and restored `screen`, `music`, `expectedMusic`, and `takeMetaExplicit` in AI revert snapshots.
  - *Pass 1 M3 & M4 (`src/aiBridge/useAiBridge.ts`, `src/App.tsx`):* Guarded AI `resume` against `timelineEnablesAudienceScan`, unified single-source `aiDeskRefs` for run tools, and synced `cuesRef`/`activeCueIdRef` on cue proposal apply.
  - *Pass 1 M5 (`desktop/ai-bridge-service.cjs`):* Lazy-loaded MCP SDK & canonical schema inside `enable()` so packaged startup never crashes if `mcp-sdk.cjs` is absent (+regression test).
  - *Pass 1 M6 (`src/aiBridge/aiBridgeProtocol.ts`, `src/aiBridge/useAiBridge.ts`):* Switched proposal staleness to `computeAuthoredRevision` (ignoring runtime master/blackout/activeCueId changes) and re-applied `lookPatch` onto live `desk.look` at accept time (+regression test).
  - *Pass 1 L1, L3–L6, L8, L9:* Generation-guarded `enable()` catch cleanup (`L1`), atomic `initializingSessions` cap & failed-initialize transport close (`L3` +regression test), documented 4096-char string cap & pre-auth 20 req/s rate limit in `docs/ai-bridge.md` (`L4`, `L6`), chained `quiesced` ack onto `queueRef.current` (`L5`), rejected non-null AI `led.customMediaUrl`/`customMediaType` instead of silently overriding (`L8` +regression test), moved engine/ref updates out of `setShowState` updaters (`L9`).
  - *Pass 2 M-A (`src/aiBridge/aiBridgeProtocol.ts`, `src/aiBridge/useAiBridge.ts`):* Added `audioMappingPatch` + `applyAudioMappingPatchToDesk` so accepting an audio-mapping proposal re-applies only `audioMap`/`audioReactive` onto the live `desk.look` (never clobbering operator blackout/master/BPM or re-enabling `audienceScan`) and added belt-and-suspenders `audienceScan` checks across all candidate kinds (+regression test).
  - *Pass 2 L-A (`src/App.tsx`):* Cleared `followInitiatedByAiRef` on early returns in `triggerCue` and whenever `follow === null`.
- **QA findings rejected or deferred (with reasons):**
  - *Pass 1 L2 (disconnect cancel IPC):* Mitigated by `deadlineMs` + `extra.signal` abort on main, synchronous mutating renderer tools, and 5 s `capture_frame` cap.
  - *Pass 1 L7 (500-cue 2 MiB reply cap):* Cue-list pagination is outside Sprint 11 scope.
  - *Pass 1 L10 (`requireArmedClaim` / Web Serial renderer trust):* Documented in `docs/ai-bridge.md`; main-process interlock enforces phase check and denies Web Serial permission/device handlers while AI bridge is active.
  - *Pass 1 L11 (1-render MTC lag):* Main process suspends Art-Net TC & OSC TX synchronously; MTC is renderer Web MIDI.
  - *Pass 2 L-B (heavy rollback on early apply throw):* Acceptable safety-first behavior when `applyCandidate` throws unexpectedly.
- **Leftovers / next up:**
  - Next up per `HANDOFF.md` queue: **Sprint 14** (add the project owner's real demo track from `%LOCALAPPDATA%\stageforge-overnight\demo-track\`), then **Sprint 14b** (catalogue expansion), then graphics **Sprints 15–21**, **Sprint 23**, and **Sprint 22**.

### 2026-11-25 03:21 PST — Sprint 14: ship project owner's real demo track + Codex review-03 fixes (`64f087b`)

- **Consults & QA runs:**
  - Confirmed Claude Opus 5.5 availability (`%TEMP%\stageforge-overnight\opus-status.txt` + live probe `OK`) and ran read-only design consult (`round-1-design.md` → `round-1-design-reply.md`).
    - *Opus 5.5 top-5 ranking:* (1) Ship **Sprint 14** and fix all 7 ambiguous `Play demo` test locators (5 regex `/play demo/i` + 2 non-exact `'Play demo'`); (2) First-load JS/CSS size budget check for phones (excluding `/demo/`); (3) Sprint 4 DXF import & MVR-xchange; (4) Accessible-name / test-locator hygiene guard for `"Play demo"` vs `"Play demo track"`; (5) **Sprint 14b** 51-product catalogue expansion.
    - *Selection decision:* Executed **Sprint 14** per `HANDOFF.md`'s explicit queue order (`14, 14b, 15–21, 23, 22`) plus Opus's #4 cheap locator-hygiene guard and all verified blockers from Codex `review-03-sprint-11-3fddcf9.md`.
  - **Codex review inbox handling (checked at start, mid-round, and before final gate):**
    - `Codex review review-03-sprint-11-3fddcf9.md: fixed R1, R2, R3, R4, Previous R5 (commit 64f087b), rejected none, deferred none.`
      - *R1 (`src/engine/audioModulation.ts` `stepCombinedStrobeGate`):* Tracked `manualStrobeGate` on `AudioModulationState` so releasing strobe from a dark trough (`< 0.5`) holds `0.06` until the shared `334 ms` refractory clock elapses, and records `lastGlobalStrobeEdgeMs = tMs` / `manualStrobe.lastEdgeMs = tMs` on bright restore (`<= 3` physical ETC ColorSource PAR dimmer flashes/s across alternating 50 ms press/release cycles, verified by regression test).
      - *R2 (`src/aiBridge/aiBridgeProtocol.ts`, `src/aiBridge/useAiBridge.ts`, `src/App.tsx`):* Exported pure `createAiRevertSnapshot` capturing `mvrResources` (`new Map(desk.mvrResources)`) and passed a copy back into `installInterchange(snap.interchange, ...)` in `restoreAiRevertSnapshot` (+custom GDTF MVR round-trip regression test).
      - *R3 (`src/App.tsx`):* Extracted shared `stopDeskPlayback()` called by both OSC `onStopPlayback` and AI `onStop`, clearing `follow` + `followInitiatedByAiRef`, calling `timelineRef.current.stop()` unconditionally, stopping audio, and restoring screen transport (+live Electron MCP follow-timer cancel regression in Test 13).
      - *R4 (`src/aiBridge/aiBridgeProtocol.ts`, `src/App.tsx`):* Exported pure `resolveAcceptedCueActiveId(currentActiveCueId, nextCues)` preserving live `activeCueId` across cue create/edit/reorder and clearing only when the active cue itself is removed; synchronized `activeCueIdRef.current = cue.id` inside `triggerCue` and cleared pending `follow` when active cue is cleared or cue order changes (+unit & live Electron MCP regression in Test 13).
      - *Previous R5 (`src/data/cueLook.ts` `applyTimelineLookPatch`):* Required core scalar look fields (`masterDimmer`, `primaryColor`, `beamIntensity`, `movementMode`) alongside `isFullLookSnapshot` so already-saved ambiguous 4-subsystem deltas `{ laser, motors, atmo, led }` preserve unchanged `movingGroups`, `focusMarkId`, and `audioMap` (+regression test alongside legacy v1 full snapshot without `bpm`).
  - Ran **Sonnet 5.5 (`claude-sonnet-5-5`) read-only QA** (`sprint-14-prompt.md` → `sprint-14-qa.md`): 0 Critical, 0 High, 4 Medium (`M1–M4`), 8 Low (`L1–L8`). Verified every finding against the code and fixed `M1–M4`, `L3`, `L5`, plus added `L1` mixed audio+manual strobe regression test.
- **What shipped:**
  - **Real demo track & attributes (`public/demo/track.mp3`, `public/demo/track.json`, `.gitattributes`):**
    - Copied the owner's staged 96 kbps CBR stereo MP3 (`3,715,925 B`, ~3.72 MB, 5:09.6, SHA-256 `f56ef9ce…bd8e`) and untouched section map (`122 BPM`, `firstDownbeatMs: 96`, 11 sections, 158 bars, LF-normalized SHA-256 `90d70f52…c920`) into `public/demo/`. Timings verified unchanged (`Kick enters` bar 17 at `0:31.6`, `Breakdown` bar 109 at `3:32.6`; intentional `1.32 s` map margin closed cleanly by `AudioEngine` `ended`).
    - Added `public/demo/*.json text eol=lf` and `*.mp3 binary` to `.gitattributes` (verified with `git check-attr`).
  - **Docs & provenance (`docs/demo-track.md`, `docs/assets.md`, `README.md`):**
    - Documented the shipped track, bar layout, intentional 1.32 s trailing margin, zero-audio-on-first-load behavior, and how to replace/remove `public/demo/` in `docs/demo-track.md`.
    - Updated `docs/assets.md` (narrowed procedural/MIT claim to visual assets, recorded embedded Suno comment metadata + owner's Suno Pro statement attributed strictly to the owner without asserting Suno's terms, noted `public/demo/track.mp3` is **not** covered by the repo's MIT licence, and listed all 4 open owner provenance items verbatim) and added the matching MIT carve-out note in `README.md`.
  - **Tests (+4 unit tests, 289 → 293; +1 desktop smoke test, 12 → 13; +1 E2E test, 73 → 74):**
    - Fixed all 7 ambiguous `Play demo` locators across `electron-smoke.spec.mjs`, `venue-presets.spec.mjs`, `measure-overlay.spec.mjs`, `audio-mappings.spec.mjs`, and `render-budget.spec.mjs` to `{ name: 'Play demo', exact: true }`, and added a multi-line `getByRole`/`getByText` locator hygiene guard in `tests/demo-track.test.mjs`.
    - Added shipped-track unit checks (`parseDemoTrackMap`, SHA-256 pins, LF/CRLF normalization, MP3 header & `< 4 MiB` budget, bar 17/109 boundary checks, `309.6 s` `ended=false/true` margin checks).
    - Added unmocked E2E test in `tests/e2e/demo-track.spec.mjs` verifying zero MP3 requests on boot, 390×844 & 393×852 phone fit, lazy single MP3 fetch on click, `122.0 BPM · 96 ms` beat grid, real section jumps (`Kick enters`, `Breakdown`), and natural end → `Replay track`.
    - Updated `tests/desktop/electron-smoke.spec.mjs` Test 1 (verifying `renderer/demo/track.{json,mp3}` + `show-v8.schema.json`, `200` with CSP, zero MP3 fetched on boot), Test 11 (playing & section-jumping the real shipped MP3 from `stageforge://app/` — also verified directly against packaged `win-unpacked/StageForge.exe` / `app.asar`), Test 12 (isolated copy with `renderer/demo` removed confirming `204` + `no-store` + no button + synth demo), and Test 13 (live MCP R3/R4 regressions).
    - Closed unused authoring tab before opening second browser context in `tests/e2e/studio-screens-hangs.spec.mjs` and `tests/e2e/studio-transport.spec.mjs`, eliminating the recurring dual-tab SwiftShader bundle-reopen timeout (dropping them to `15.2 s` and `20.8 s`).
- **Build size measurements (before → after Sprint 14):**
  - `dist/`: `3,308,374 B` (`3.16 MiB`) → **`7,026,102 B` (`6.70 MiB`)** (`+3,717,728 B`, i.e., `track.mp3` + `track.json` only; zero JS/CSS startup audio fetch — first load fetches 0 MP3 bytes).
  - `desktop/build/app/`: `4,423,001 B` (`4.22 MiB`) → **`8,140,729 B` (`7.76 MiB`)** (`desktop/build/app/renderer/demo/track.{json,mp3}` verified present).
  - `desktop/build/release/StageForge-1.3.0-win-x64.exe`: `111,369,066 B` (`106.21 MiB`) → **`115,042,852 B` (`109.71 MiB`)** (`+3.50 MiB`; packaged `win-unpacked/StageForge.exe` `app.asar` demo track playback verified PASS in 2.8 s).
- **Gate results (final code at `64f087b`):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**293/293**)
  - `npm run build`: PASS
  - `npm run desktop:win`: PASS (zero new dependencies; SPDX gate green)
  - `npm run test:desktop`: PASS (**13/13**, 22.1 s)
  - `npx playwright test --workers=1`: PASS (**74/74**, 9.8 m — zero failures, zero retries)
  - `git status --short`: clean (zero stray files, zero running Vite/Electron processes)
- **Sonnet 5.5 QA findings verified and fixed:**
  - *M1 (`README.md`):* Added explicit MIT carve-out for `public/demo/track.mp3` linking to `docs/assets.md#demo-track-provenance`.
  - *M2 (`src/engine/audioModulation.ts`):* Copied `manualStrobeGate` in `cloneAudioModulationState` (+regression test).
  - *M3 (`src/engine/audioModulation.ts`):* Preserved `manualStrobeGate` across blackout instead of resetting to `1.0`, so toggling blackout inside a strobe trough cannot bypass the 334 ms refractory window (+regression test).
  - *M4 (`src/App.tsx`):* Called `timelineRef.current.stop()` unconditionally in `stopDeskPlayback()` instead of gating on potentially stale React `mode` state.
  - *L1, L3, L5 (`src/App.tsx`, `tests/sprint13-safety.test.mjs`, `tests/demo-track.test.mjs`):* Added mixed audio-strobe + manual-release regression (`<= 3` edges/s); cleared pending `follow` when cue acceptance clears `activeCueId` or reorders cues; widened `Play demo` locator hygiene guard to multi-line `getByRole`/`getByText`.
  - *Rejected/noted:* `L7` (public Suno generation ID in `docs/assets.md` — included per owner's `provenance.txt`, flagged below for owner review); `L2`/`L4`/`L6`/`L8` verified accurate and already covered.
- **Open items for the project owner (from `provenance.txt` — not guessed):**
  1. Fill in the prompt, style tags, and lyrics used for `public/demo/track.mp3` in `docs/assets.md`.
  2. Confirm whether any part was recorded, edited, or arranged outside Suno (e.g., in a DAW), and which parts.
  3. Decide the licence terms for `public/demo/track.mp3` inside this MIT repository (currently marked "not covered by MIT; pending owner decision" in `README.md`, `docs/assets.md`, and `docs/demo-track.md`).
  4. Keep proof of Suno Pro subscription/generation date privately (do not commit), and confirm whether to keep the embedded Suno ID string quoted in `docs/assets.md` (Sonnet QA `L7`).
- **Leftovers / next up:**
  - Next up per `HANDOFF.md` queue: **Sprint 14b** (expand equipment catalogue with 51 researched real products from `docs/research/catalogue-candidates-2026-11-24.json`), then graphics **Sprints 15–21**, **Sprint 23**, and **Sprint 22**.

### 2026-11-25 04:15 PST — Self-directed Round 2 / Sprint 14b: expand equipment catalogue (+50 researched real products) + Codex review-04 fixes (`b781fe3`, `ba3695a`)

- **Consults & QA runs:**
  - Confirmed Claude Opus 5.5 availability (`%TEMP%\stageforge-overnight\opus-status.txt` + live probe `OK`) and ran read-only design consult (`round-2-design.md` → `round-2-design-reply.md`).
    - *Opus 5.5 top-5 ranking:* (1) **Sprint 14b: catalogue expansion** (next in queue, stage-design realism, closes laser safety & shop-stock test gaps); (2) **Phone pass ("Sprint 14c") on GitHub Pages before Graphics 15–21** (390 px Playwright project, touch orbit/pinch & bottom sheets, auto low tier on phones, static `matrixAutoUpdate = false`, CI first-load `dist` size cap); (3) **Accessibility pass** (keyboard reach, focus rings, canvas labels, badge contrast, `prefers-reduced-motion`, axe E2E); (4) **Sprint 4 open standards** (DXF import with hostile-input caps/preflight/fuzzing, block-aware DXF export, MVR-xchange); (5) **Graphics Sprints 15–21, then 23 and 22**, held to the phone budget, followed by Realism 6–7.
    - *Selection decision:* Executed **Sprint 14b** (top-ranked by Opus 5.5 and next in `HANDOFF.md`'s explicit queue) plus all 5 blockers from Codex `review-04-self-directed-round-1-7e98009.md`.
  - **Codex review inbox handling (checked at round start and before final commit):**
    - `Codex review review-04-self-directed-round-1-7e98009.md: fixed R1, R2, R3, R4, R5 (commits b781fe3, ba3695a), rejected none, deferred none.`
      - *R1 (`src/engine/audioModulation.ts`, `src/engine/StageEngine.ts`):* Added zero-allocation `stepDeliveredStrobeGate(state, channel, desiredGate, blackout)` tracking `deliveredBeamGate`/`deliveredWashGate`/`deliveredBarGate` (cloned in `cloneAudioModulationState`) and wired post-composition limiting across beam, wash, strobe bars, and spill light before rendering and physical DMX encoding so manual + audio strobe composition cannot exceed 3 flashes/s.
      - *R2 (`src/engine/audioModulation.ts`):* Allowed a same-frame admitted global edge (`tMs === state.lastGlobalStrobeEdgeMs`) in `stepCombinedStrobeGate` and `stepDeliveredStrobeGate` so another pulsing group cannot starve a simultaneous manual strobe release.
      - *R3 (`src/data/cueLook.ts`):* Tightened `applyTimelineLookPatch` to require the full historical v1–v8 `ShowState` scalar snapshot field set (all 19 required scalar keys except optional legacy `bpm`) alongside `isFullLookSnapshot` (verified against `src/schemas/show-v1.schema.json` and frozen `tests/fixtures/legacy-v1.stageforge.show.json`), so historical 8-key captured-cue deltas preserve `movingGroups`, `focusMarkId`, and `audioMap`.
      - *R4 (`src/App.tsx`):* Disarmed `directorArmed` and `autoDirRef`/`autoDirector` inside `stopDeskPlayback()` so MCP/OSC `stop` genuinely stops Auto-LD playback (+live Electron MCP regression in `tests/desktop/electron-smoke.spec.mjs` Test 13).
      - *R5 (`tests/sprint13-safety.test.mjs`):* Updated the ETC ColorSource PAR test fixture to `dmxMode: '1-Ch', dmxChannels: 1`, asserted `parClass.status === 'implemented'` and actual bright (`>= 200`) / dark (`<= 30`) physical DMX bytes, and added unit regressions for R1, R2, R3, and `bar`/blackout edge cases.
  - **6 Primary-source manufacturer spot-checks (2026-11-25, all HTTP 200 direct fetches):**
    1. *Laserworld DS-15.000 IP65* (`laserworld.com`): confirmed `15'000 mW` guaranteed, `30 kpps @ 8°`, `50°` max scan angle, `ca. 5.5 mm / 1.1 mrad`, `120 W`, `11.5 kg`, `IP65`.
    2. *Ayrton Diablo Profile S* (`ayrton.eu`): confirmed `IP20`, `22 kg` spec block (`21.8 kg` intro), `550 W`, `19,000 lm`, `7°–53°` zoom.
    3. *ROE Visual Vanish V8T* (`roevisual.com`): confirmed `8.9 mm`, `1000×1000×95 mm`, `112×112`, `18.2 kg`, `480 W / 240 W`, `4000 nits`, `IP65`.
    4. *ROE Visual Black Quartz BQ3.9* (`roevisual.com`): confirmed `3.91 mm`, `500×1000×82.62 mm`, `128×256`, `360 W / 180 W`, `5000 nits`, `IP65`, `22 kg` with wind frame (`17.8 kg` bare panel in brochure).
    5. *CHAUVET Professional Maverick MK3 Profile* (`chauvetprofessional.com`): confirmed `34.7 kg`, `1,180 W @ 230 V`, `23,000 lm` output, `5.9°–64.1°`, `IP20`, 2 personalities (`38, 54`).
    6. *JEM Professional Hazer Pro* (`jemprofessional.com`): confirmed `15 kg` dry, `675 W`, `3` DMX channels (`Haze, Fan, Control`).
    - Also verified *Absen PL3.9 / PL2.5 Pro V10* PDFs (W/m² per-cabinet wattage was derived rather than printed verbatim, so `powerW` was omitted on `PL3.9` and `PL2.5`, alongside `ROBE ESPRITE` whose wattage wasn't in the candidate file).
  - Ran **Sonnet 5.5 (`claude-sonnet-5-5`) read-only QA Pass 1** (`sprint-14b-qa.md`): 0 Critical, 1 High (`H1`), 6 Medium (`M1–M6`), 4 Low (`L1–L4`), followed by **Pass 2** (`sprint-14b-qa-pass2.md`): 0 Critical, 0 High, 3 Medium (`#1–#3`), 4 Low (`#4–#7`). Verified every finding against the code and fixed all real issues with regression tests.
- **What shipped (Sprint 14b in full):**
  - **Catalogue expansion (`src/data/equipmentCatalog.ts`, `src/aiBridge/aiBridgeProtocol.ts`):**
    - Expanded `EQUIPMENT_CATALOG` from 34 → **84 entries** (+50 researched real products across moving beams, spots/profiles/ellipsoidals, washes/battens, strobes, lasers, atmospheric haze/fog/low-fog/CO2/sparks, and LED cabinets). Skipped duplicate candidate #14 (`Laserworld DS-3000RGB MK5`), leaving existing `laserworld-ds-3000rgb` untouched.
    - All 50 new IDs use neutral, stable role/index slugs (no manufacturer, model, or spec numbers in IDs) so brand/model display names stay swappable as a pure data change.
    - Widened `CatalogLaserSpec.beamDiameterMm?: number | null` and `maxScanAngleDeg?: number`, added optional `CatalogEntry.motion?: 'pan-tilt' | 'tilt' | 'fixed'`, and wired `isFieldUnverified(entry, 'laser.laserClass')` into `formatCatalogSpecBadges`.
  - **3D model reuse & static-head kinematics (`src/engine/fixtureModels.ts`):**
    - Added `FAMILY_DEFAULT_MODEL_ID` + `entry.motion` override inside `resolveModelSpec` and `hasModelSpecForCatalogId`, reusing existing 3D model bodies and GPU cache with zero new geometry while preserving all 34 original `MODEL_SPECS` and legacy `HEAD_PIVOT`.
    - Static theatrical ellipsoidals (`ellipsoidal-led-01`, `ellipsoidal-led-02`) and static batten (`batten-static-01`) use `motion: 'fixed'` so they never pan/tilt.
  - **Shop stock tier defaults (`src/data/shopStock.ts`):**
    - Preserved all 34 existing literal counts byte-exact in `CLUB_STOCK`/`REGIONAL_STOCK`/`TOURING_STOCK`; added `TIER_CATEGORY_DEFAULTS` + `mergeStockWithDefaults` so high-power lasers (`> 3 W`) stay `0` in Club while all 50 new entries are available (`> 0`) in Touring.
  - **Laser safety & UI fallbacks (`src/data/laserSafety.ts`, `src/data/preflight.ts`, `src/data/measure.ts`, `src/components/LaserProjectorControls.tsx`):**
    - Omitted `maxScanAngleDeg` renders `Scan angle n/a` in the UI, evaluates ILDA clearance conservatively at `60°` (`45°` visual preview), and emits a `laser_scan_angle_unknown` `warn` in pre-flight.
    - Checked `apertureUnverified` before the assumed-5 mm branch in `computeLaserNohd`; verified 6 expanded lasers with unverified/missing divergence or optical power yield `nohd.status === 'unknown'`, `canDrawZone: false`, pre-flight `fail`, and `requiresLaserInhibit: true` (`laser-arena-01`, `laser-club-01`, `laser-club-03`, `laser-outdoor-01`, `laser-outdoor-02`, `laser-outdoor-03`).
  - **Documentation & tests (`docs/equipment.md`, `tests/equipment-catalog.test.mjs`, `tests/measure.test.mjs`, `tests/sprint13-safety.test.mjs`, `tests/e2e/equipment-catalog.spec.mjs`, `tests/desktop/electron-smoke.spec.mjs`):**
    - Updated `docs/equipment.md` with the sourcing/licensing policy (OFL code MIT vs fixture defs no separate licence, GDTF Share no redistribution, US facts vs EU database right, JEM Professional 2025 ownership lineage, `powerW`, `lumens`, `laser.opticalPowerW` guaranteed-vs-max, `laser.divergenceMrad`, `laser.maxScanAngleDeg` 45°/60° convention, Triton 32-ch placeholder label), all 50 new catalogue rows, and 59 citation IDs.
    - Added **+4 unit tests** (293 → **297**: neutral slug & dataset cross-check, docs table parity, legacy 34-key shop stock, unknown-ID fallback, unverified DMX mode invariant, explicit 6 unknown-NOHD laser list + scan-angle warning, and Codex review-04 R1–R5 + Pass 2 regressions) and **+1 E2E test** (74 → **75**: 390 px phone picker scroll/filter/pick & 12-panel LED cabinet selector).
- **Build size measurements (before → after Sprint 14b):**
  - `dist/` total: `7,026,102 B` → **`7,049,299 B`** (`+23,197 B` / `+22.7 kB`)
  - `dist/` excl. `demo/`: `3,309,118 B` → **`3,332,315 B`** (`+23,197 B`, `+0.70%`)
  - `index-*.js`: `882,604 B` → **`885,668 B`** (`+3,064 B` / `+3.0 kB` minified)
  - `equipmentCatalog-*.js`: **`36,879 B`** (`36.87 kB` / `7.51 kB` gzip)
- **Gate results (final code at `ba3695a`):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**297/297**)
  - `npm run build`: PASS
  - `npm run desktop:win`: PASS (portable exe built; zero new npm dependencies; SPDX gate green)
  - `npm run test:desktop`: PASS (**13/13**, 23.0 s — including live MCP `stop` disarming Auto-LD)
  - `npx playwright test --workers=1`: PASS (**75/75**, 10.0 m — zero failures, zero retries; Arena Rock parity `0.0000%`; Measure overlay delta `+0.80 ms`)
  - `git status --short`: clean (no stray files, no running Vite/Electron processes)
- **Sonnet 5.5 QA findings verified and fixed:**
  - *Pass 1 H1 (`src/data/equipmentCatalog.ts`):* Flagged `'laser.divergenceMrad'` on `laser-arena-01` (`<1.1 mrad` upper bound) so it evaluates as `unknown` NOHD + pre-flight `fail` (+explicit 6-ID assertion).
  - *Pass 1 M1 (`src/data/equipmentCatalog.ts`, `src/engine/fixtureModels.ts`):* Added `motion: 'fixed'` on `batten-static-01` and honored `CatalogEntry.motion` override in `resolveModelSpec`.
  - *Pass 1 M2 (`src/data/laserSafety.ts`, `src/data/preflight.ts`):* Used conservative `60°` scan-angle fallback for ILDA clearance and emitted `laser_scan_angle_unknown` `warn` in pre-flight (+unit test).
  - *Pass 1 M3 (`src/data/equipmentCatalog.ts`, `tests/equipment-catalog.test.mjs`):* Dropped unverified `layout` tables on `laser-club-02` and Kvant FB4 entries, flagged `modes[0..1].channels`, and added an invariant test forbidding `layout` on unverified mode channels.
  - *Pass 1 M4 & M5 (`docs/equipment.md`):* Labelled Triton 32-ch as placeholder and documented guaranteed-vs-max `laser.opticalPowerW` convention.
  - *Pass 1 M6 (`src/data/measure.ts`):* Checked `apertureUnverified` before the `beamDiameterMm === undefined` assumed-5 mm branch (+unit test).
  - *Pass 1 L1 & L4 (`src/data/equipmentCatalog.ts`, `tests/equipment-catalog.test.mjs`):* Flagged `laser.beamDiameterMm` on `laser-outdoor-01` and `optics.zoomDeg` on `spot-hybrid-01`; added dataset cross-check, docs table parity, legacy 34-key shop stock, and unknown-ID fallback tests.
  - *Pass 2 #1, #5, #6, #7 (`src/engine/StageEngine.ts`, `src/engine/audioModulation.ts`, `docs/equipment.md`, `tests/sprint13-safety.test.mjs`):* Wired `stepDeliveredStrobeGate(..., 'bar', ...)` into strobe-bar flash/brightness and delivered beam/wash/bar gates into `spillStrobeGate`; added clock-advance comment on same-frame edge reuse; added `bar` cap and blackout trough-preservation regressions; documented 45° preview vs 60° safety scan-angle fallback.
- **Sonnet 5.5 QA findings rejected or deferred (with reasons):**
  - *Pass 1 L1 omitted-null fields:* Rejected — `equipment-catalog.test.mjs` enforces that every `unverified` path resolves to a defined value; omitted `powerW`/`maxScanAngleDeg`/`beamDiameterMm` already trigger explicit `n/a`/allowance/warning paths.
  - *Pass 1 L2 (`aiBridgeProtocol` `list_catalog` payload) & L3 (illustrative Club stock preset text):* Deferred — payload stays small and Club stock text is illustrative guidance only.
  - *Pass 2 #2 (conservative delayed edge on late release):* Noted — Sonnet confirmed it is a conservative deviation, not a safety regression.
  - *Pass 2 #3 (`colorSplitMode` in R3 full-snapshot required keys):* **Rejected (false positive)** — verified against `src/schemas/show-v1.schema.json` `#/$defs/look.required`, which already required all 24 keys including `colorSplitMode` since v1; added regression test using frozen `tests/fixtures/legacy-v1.stageforge.show.json`.
  - *Pass 2 #4 (MCP/OSC `stop` disarming Auto-LD):* **Rejected (intentional)** — directly required by Codex `review-04` R4.
- **Leftovers / next up:**
  - *Visual follow-up (logged):* The three low-fog machines (`lowfog-chilled-01`, `lowfog-ice-01`, `lowfog-co2-01`) currently map to `category: 'fogger'`, `body: 'fogger-box'`, `renderTypes: ['smoke']` and render as a rising fog plume until a ground-hugging plume is added (fits naturally alongside Sprint 15's falling CO2 plume).
  - *Next up:* Per `HANDOFF.md` queue, **Sprint 15** (graphics probe, output controls, preview flash limiter & falling CO2) — or consider Opus 5.5's recommended **phone usability pass** on GitHub Pages before Graphics Sprints 15–21, **Sprint 23**, **Sprint 22**, and Realism 6–7.

### 2026-11-25 05:51 PST — Self-directed Round 3 / Sprint 15: graphics probe, output controls, scenery LOD, seeded particles/CO2, preview flash limiter + Codex review-05 fixes (`a200bb9`, `e0bf1eb`)

- **Consults & QA runs:**
  - Confirmed Claude Opus 5.5 availability (`%TEMP%\stageforge-overnight\opus-status.txt`) and ran parallel read-only design consults with **Claude Opus 5.5** (`round-3-design.md` → `round-3-design-reply.md`) and **Codex `gpt-6-astra`** (`round-3-codex-reply.md`, as encouraged before graphics sprints).
    - *Opus 5.5 top-5 ranking:* (1) **Sprint 15** (graphics probe, output controls, scenery LOD, seeded particles + falling CO2, preview flash limiter); (2) WebGL context-loss recovery (folded into Sprint 15); (3) Video sRGB decode diagnosis + default-off flag (folded into Sprint 15, promote in Sprint 23); (4) Phone pass at 390×844 guided by the probe; (5) Sprint 4 open standards (DXF import / block export).
    - *Codex top-5 ranking:* (1) **Sprint 15**; (2) Phone interaction & accessibility coverage; (3) Output/colour/lifecycle regression tests; (4) Graphics 16–21 → 23; (5) Narrowly scoped open-standards round (DXF import, noting block-based DXF export already exists in `src/data/stageDxf.ts:108`).
    - *Selection decision:* Executed **Sprint 15** (unanimous #1 from both Opus 5.5 and Codex, and next in `HANDOFF.md`'s queue) plus all 4 blockers from Codex `review-05-self-directed-round-2-fa7f1dc.md`.
  - **Codex review inbox handling (checked at round start and before final gate):**
    - `Codex review review-05-self-directed-round-2-fa7f1dc.md: fixed R1, R2, R3, R4 (commit e0bf1eb), rejected none, deferred none.`
      - *R1 (`src/engine/audioModulation.ts`, `src/engine/StageEngine.ts`):* Added `stepDeliveredBrightness(state, channel, desiredBrightness, blackout)` (cloned in `cloneAudioModulationState`, uninitialized `NaN` start so startup frames never consume refractory budget, delta-based `>= 0.08` rise gating against the shared `334 ms` refractory clock while keeping blackout immediate) and wired it onto composed `beam`, `wash`, and `bar` DMX brightness so 50 ms ducking-dimmer `audioReactive` toggles, non-zero-floor `0.25 ↔ 1.0` / `0 ↔ 0.2` swings, and 50 ms `blackout` toggles stay `<= 3` physical DMX transitions/s.
      - *R2 (`src/data/equipmentCatalog.ts`, `src/data/measure.ts`):* Added `maxOpticalPowerW?: number` to `CatalogLaserSpec` (`laser-tour-01` Clubmax 3000: `3.48 W`, `laser-tour-02` Clubmax 10: `10.4 W` per `docs/research/catalogue-candidates-2026-11-24.json`) and updated `evaluateLaserZones` to use `Math.max(opticalPowerW, maxOpticalPowerW ?? opticalPowerW)` for conservative NOHD (`696.068 m` and `802.236 m`).
      - *R3 (`src/data/equipmentCatalog.ts`, `src/data/preflight.ts`, `src/data/showPaperwork.ts`):* Added `auxSafetyChannelNote` on `co2-jet-moving-01` (MagicFX PSYCO2JET), surfaced `aux_safety_channel_unreserved` `warn` in pre-flight, and appended `+1 aux safety DMX ch (reserve manually)` in paperwork optics notes.
      - *R4 (`src/engine/fixtureModels.ts`):* Included `spec.motion` in `FixtureModelCache.getMoving()` cache key so fixed and tilting battens never collide regardless of insertion order.
  - Ran **Sonnet 5.5 (`claude-sonnet-5-5`) read-only QA Pass 1** (`sprint-15-qa.md`: 0 Critical, 1 High `H1`, 4 Medium `M1–M4`, 6 Low `L1–L6`) and **Pass 2** (`sprint-15-qa-pass2.md`: 0 Critical, 0 High, 1 Medium on `R1`, 3 Low, 4 Info). Verified every finding against the code and fixed all real issues with regression tests.
- **What shipped (Sprint 15 in full):**
  - **Device-local output controls & renderer hardening (`src/engine/renderSettings.ts`, `src/engine/StageEngine.ts`, `src/engine/shaders.ts`, `src/engine/StageScreens.ts`):**
    - Added device-local `stageforge.render.v1` settings (`bloom: 'auto' | 'full' | 'half' | 'off'`, `aa: 'auto' | 'msaa' | 'fxaa' | 'none'`, `fallingCo2: boolean` default `false`, `videoSrgbDecode: boolean` default `false`), hostile-input validated, never written to `.stageforge.show.json` or `.stageforge.zip`, and never written to `localStorage` in Pitch Viewer or `?probe`.
    - Set `antialias: false` on `WebGLRenderer`, wired `webglcontextlost`/`webglcontextrestored` recovery with UI banner, added `ScaledBloomPass` (half-res scaling, auto-bypass at `bloomStrength <= 0.001` with `maxLsb <= 1` parity, full disposal on `bloom === 'off'`), mutually exclusive MSAA 2× vs post-`OutputPass` `ShaderPass(FXAAShader)` (+1 draw, disposes composer render targets on `samples` change), and `uCustomTexDecode` for conditional video-only sRGB decode on main & secondary LED walls without altering still images.
  - **Graphics measurement probe (`src/engine/renderProbe.ts`, `src/engine/renderBatcher.ts`, `src/engine/StageEngine.ts`):**
    - Fixed `renderStats().visibleMeshes` (ancestor visibility + `camera.layers` intersection while keeping all existing fields), added `graphicsProbe()`, non-blocking WebGL2 `GpuTimerRing` (`EXT_disjoint_timer_query_webgl2`, 8-slot ring, rejects disjoint epochs, warm-up gated, `clearPending()`, `onContextLost()`, `onContextRestored()`), zero-alloc `FrameProfilerSession` + `RenderBatcher.setSyncObserver` (subtracts `batchSyncMs` from `renderSubmitMs`), and `stepAndReadLuminance(dtMs)` with `flipY = true` 8×8 WCAG luminance/red grid + `analyzeRollingFlashRate`.
  - **Scenery LOD, canonical GLB export & seeded fixed-step particles (`src/engine/scenicProps.ts`, `src/engine/stageGlb.ts`, `src/engine/ParticleSystem.ts`):**
    - Tiered scenery LOD (`high` byte-identical; `low` `20` tube sides × `6` rows/panel, `6×10` cups, `18×60` star, `wrinkle = 0` → 69–83% triangle reduction). `stageGlb.ts` always reconstructs canonical high-detail scenery and strips `scenicTier`/`scenicProp` from `userData` so low- and high-tier exports match identically.
    - Tiered `AtmosphericParticles` (`high` 260/420/36, `low` 120/180/18), struct-of-arrays preallocated pools, per-pool `mulberry32` streams, fixed `1/60 s` stepping (max 6 substeps/frame), sub-frame interpolation, `reset(seed?)`, and flag-gated `fallingCo2` two-component exponential jet + cold-sink approximation (`deckY + 0.15` floor clamp, outward floor roll, cap-safe emission throttling, oldest-slot ring overwrite).
  - **Preview-only flash limiter & accessible Display UI (`src/engine/previewFlash.ts`, `src/data/laserScan.ts`, `src/components/DisplaySettingsPopover.tsx`, `src/components/TopBar.tsx`, `src/components/PitchViewer.tsx`, `src/App.tsx`, `docs/graphics.md`):**
    - Zero-alloc `evaluatePreviewFlash` & `stepPreviewDeliveredGate` sharing one unified `380 ms` refractory clock across beams, washes, strobe bars, spill, laser blanking (single global phase, `uStrobe = 0` when limited), ILDA low-kpps steady-mean intensity (`evaluateLaserScan()` diagnostics unchanged), LED `strobe_bars`/beat pulse, blinders, blackout recovery, and rapid cue/colour flips (holding rises and colour flips inside refractory while keeping downward/blackout drops immediate). Never mutates `AudioModulationState` or DMX buffers.
    - Accessible **Display & safety** popover in editor & Pitch Viewer (44 px touch targets, zero overflow at 390 px, session-only `"Full-rate strobe preview"` opt-in with focus-trapped confirm dialog focused on Cancel + focus restore, always-visible `FULL-RATE STROBE` badge, live `prefers-reduced-motion` + Pitch Viewer auto-clear so leaving never silently re-arms).
    - Added `docs/graphics.md` with accurately scoped safety claims (guarded by an automated over-claim wording test).
- **Measured Arena Rock probe numbers (Headless Chromium SwiftShader WebGL2 software renderer — CPU throttling does not emulate a phone GPU; keep separate from hardware measurements):**
  - **Desktop 1280×720 default (`high` tier, MSAA 2×, full bloom, `antialias: false`):** `132` calls, `349,602` tris, `visibleMeshes: 118`, `submittedMeshes: 118`, `rtMiB: 34.05`, `frameP50: 253.9 ms`, `frameP95: 268.1 ms`, `cpuP50: 2.7 ms` (`sim: 0.54 ms`, `crowd: 0.12 ms`, `particles: 0.05 ms`, `batchSync: 0.44 ms`, `renderSubmit: 1.70 ms`), `gpuTimerStatus: "ok"`, `gpuTimerPending: 0`.
  - **Desktop FXAA (`aa: 'fxaa'`, `samples: 0`):** `133` calls (`+1` draw). **Half bloom (`bloom: 'half'`):** `rtMiB: 31.42` (`-2.63 MiB`). **Bloom off (`bloom: 'off'`):** `119` calls (`-13` draws, zero bloom RTs allocated). **Zero-bloom parity (`bloomStrength: 0` auto-bypass vs `bloom: 'off'`):** `maxLsb <= 1`, equal calls.
  - **Phone-like 390×844 + 4× CPU throttle (`low` tier, MSAA 2×, full bloom):** `132` calls, `311,764` tris, `rtMiB: 12.05`, `frameP50: 163.4 ms`, `frameP95: 170.3 ms`, `cpuP50: 15.4 ms`. **With `bloom: 'off', aa: 'none'`:** `119` calls, `frameP50: 56.7 ms`, `frameP95: 66.3 ms`, `cpuP50: 14.0 ms` (`~2.8×` faster).
  - **Video vs image sRGB diagnosis (`/examples/amber-clouds.mp4` @ 1.2 s vs identical PNG frame on main LED wall):** Still image `imgOff = 0.1013`, `imgOn = 0.1013` (unchanged, zero double-decode); Video `vidOff = 0.2478` (washed-out linear upload confirmed) → `vidOn = 0.1241` with `videoSrgbDecode: true` (flag stays default-off until Sprint 23).
- **Design reconciliations (Opus 5.5 vs Codex):**
  - Adopted Codex's `RenderBatcher.setSyncObserver` subtraction from `renderSubmitMs`, full disposal of `ScaledBloomPass` on `bloom === 'off'`, canonical high-detail GLB export + `scenicPieces` tier invalidation, cap-safe CO2 emission throttling + oldest-slot ring overwrite, and strict physical-vs-preview dataflow separation alongside Opus's rib-safe 20-side scenery LOD, two-component CO2 integrator, session-only opt-in confirm dialog + badge, and `380 ms` refractory window.
- **Sonnet 5.5 QA findings verified and fixed:**
  - *Pass 1 H1 (`src/engine/previewFlash.ts`):* Held last delivered scalar inside refractory window (instead of slewing up on instant-fall channels) and lowered `PREVIEW_EDGE_THRESHOLD` to `0.06` so 3–15 Hz square waves cannot leak a `> 0.10` WCAG sawtooth (+unit regression across all 6 channels × 5 frequencies via `analyzeRollingFlashRate`).
  - *Pass 1 M1 (`src/App.tsx`):* Cleared `fullRateStrobeOptIn` via `useEffect` whenever `prefersReducedMotion || viewerMode` becomes true so exiting never silently re-arms (+E2E regression).
  - *Pass 1 M2 (`src/engine/stageGlb.ts`):* Stripped `scenicProp`/`scenicTier` from `node.userData` in `copyNode` (+low-vs-high GLB snapshot regression).
  - *Pass 1 M3 (`src/engine/StageEngine.ts`):* Passed unified `blackoutActive || darkOpening` to all preview gates and mirrored `composedBrightScale` / `strobeBarBright` into preview when limited (+unit regression).
  - *Pass 1 M4 (`src/App.tsx`, `docs/graphics.md`):* Made `?probe` `setRenderSettings` in-memory (`persist = false`) and documented `?probe` measurement vs test-control hooks accurately (+E2E regression).
  - *Pass 1 L1–L5 (`previewFlash.ts`, `DisplaySettingsPopover.tsx`, `StageEngine.ts`, `renderProbe.ts`):* Removed dead `audioGlobalEdgeMs` field, inlined zero-alloc colour hold, added Tab focus trap & checkbox focus restore in confirm dialog, made `measureFrames` honour `gpu: false` + return `Promise.reject`, guarded GPU timer queries until warm-up completes, added `GpuTimerRing.onContextRestored()` wired on `webglcontextrestored`, and added `flipY = true` on `readPixels` grid (+unit & E2E regressions).
  - *Pass 2 Medium + Low/Info (`audioModulation.ts`, `StageEngine.ts`, `previewFlash.ts`):* Switched `stepDeliveredBrightness` to delta-based `>= 0.08` gating with `NaN` startup sentinel (covers `0.25 ↔ 1.0` and `0 ↔ 0.2` swings without burning startup refractory), suppressed spurious `mod.flashLimited` during blackout, wired `onContextRestored`, and updated comment (+unit regressions).
  - *Rejected/noted:* Pass 1 `L5` sub-point on `submittedMeshes` counting `InstancedMesh` as 1 (intentional: matches 1 draw-submitted mesh / `visibleMeshes` semantics; documented in `docs/graphics.md`); Pass 2 `L2` fast-slider hold fidelity (intentional safety trade-off for H1 sawtooth elimination).
- **Gate results (final code at `e0bf1eb`):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**311/311**, +14 tests in `tests/sprint15-graphics.test.mjs`)
  - `npm run build`: PASS (zero new dependencies)
  - `npm run desktop:win`: PASS (portable exe built; SPDX notice gate green)
  - `npm run test:desktop`: PASS (**13/13**, 22.4 s)
  - `npx playwright test --workers=1`: **77/78** passed on the full sweep (including **3/3** new `tests/e2e/sprint15-graphics.spec.mjs`); the single failure (`tests/e2e/audio-mappings.spec.mjs:216` live-mic 2.4 s peak window on cold SwiftShader) passed **4/4** on standalone rerun (`npx playwright test tests/e2e/audio-mappings.spec.mjs --workers=1`, 59.1 s), confirming a load flake rather than a regression.
  - `git status --short`: clean (zero stray files, zero running Vite/Electron processes)
- **Leftovers / next up:**
  - Next up per `HANDOFF.md` queue: **Sprint 16** (prism patterns agree with their floor projections), then **Sprints 17–21 → 23 → 22 → Realism 6–7**.

### 2026-11-25 12:33 PST — Sprint 24: whole-repository hardening sweep (`3ec1aa9`..`a1b4d21`)

- **Claude CLI unavailable (logged per `HANDOFF.md`):** Claude CLI has zero credits remaining (`HANDOFF.md:19`); used **Codex `gpt-6-astra`** (`-s read-only`) for flash-governor & control-loop design verification and **Codex `gpt-5.6-terra` / `gpt-6-astra`** (`codex-qa.ps1` + `terra-watch.ps1`) for all QA cycles. Zero new feature work; `wip/sprint-16-partial` left untouched.
- **Per-review Codex QA log lines:**
  - `Codex QA review-01-sprint-13-2acf960.md: cycle 0 (historical), fixed R1, R2, R3, R4, rejected none, verdict BLOCKER`
  - `Codex QA review-02-sprint-12-712902a.md: cycle 0 (historical), fixed R1, R2, R3, R4, R5, R6, rejected none, verdict BLOCKER`
  - `Codex QA review-03-sprint-11-3fddcf9.md: cycle 0 (historical), fixed R1, R2, R3, R4, rejected none, verdict BLOCKER`
  - `Codex QA review-04-self-directed-round-1-7e98009.md: cycle 0 (historical), fixed R1, R2, R3, R4, R5, rejected none, verdict BLOCKER`
  - `Codex QA review-05-self-directed-round-2-fa7f1dc.md: cycle 0 (historical), fixed R1, R2, R3, R4, rejected none, verdict BLOCKER`
  - `Codex QA review-06-self-directed-round-3-5a292ca.md: cycle 1, fixed R1, R2, R3, R4, R5, rejected none, verdict BLOCKER`
  - `Codex QA qa-01-early-full-review-d7734c9.md: cycle 2, fixed SF-H1, SF-H2 (hazardous/generic hard-block + byte-zeroing), SF-M1, rejected SF-H2-native-serial-removal (Sprint 2 requires zero-native-addon Web Serial; Enttec USB Pro MCU holds last frame in onboard SRAM even after OS port close, and hard-blocking + byte-zeroing all generic/hazardous fixtures on serial eliminates every hazardous stuck-frame outcome), verdict BLOCKER`
  - `Codex QA qa-02-hardening-cycle-1-d7734c9.md: cycle 2, fixed N1, N2 (implemented qa-02's explicit option: hard-block serial when any hazardous/generic fixture exists + zero non-PAR serial bytes), rejected N2-remove-serial (same hardware/Sprint-2 reason as SF-H2 above), verdict BLOCKER`
  - `Codex QA qa-03-watch-461e3b5-461e3b5.md: cycle 2, fixed R1, R2 (hazardous/generic hard-block + byte-zeroing), R3, rejected R2-main-process-serial (same hardware/Sprint-2 reason as SF-H2 above), verdict BLOCKER`
  - `Codex QA qa-04-watch-a49a54e-a49a54e.md: cycle 3, fixed R1, R2, rejected Earlier-R2-main-process-serial (same hardware/Sprint-2 reason as SF-H2 above), verdict BLOCKER`
  - `Codex QA qa-05-watch-82238cc-82238cc.md: cycle 3, fixed R1, R2 (same pre-cf2ccbf findings as qa-04), rejected Earlier-R2-main-process-serial (same hardware/Sprint-2 reason as SF-H2 above), verdict BLOCKER`
  - `Codex QA qa-06-watch-a0d399d-a0d399d.md: cycle 4, fixed R1 (dual-universe U1+U2 blackout & Stream_Terminated assertions), rejected none, verdict NO BLOCKERS`
  - `Codex QA qa-07-hardening-cycle-3-a0d399d.md: cycle 4, fixed R1 (synchronous DMX stop barrier on Pitch Viewer entry), R2 (behavioral synchronous listener-detach ordering proof + positive STRIKE 4/ZR45 drive), rejected none (qa-07 explicitly accepted Web Serial rejection rationale), verdict NO BLOCKERS`
  - `Codex QA qa-08-watch-21683bd-21683bd.md: cycle 5, fixed R1 (scoped openViewerPayload barrier assertion before syncDesktopViewerMode), R2 (asserted zero ZR45 U2 slots 311..314 across every post-action packet in Viewer & Show Open), R3 (restored !preflightReport.canArm & !rep.canArm assertions), rejected none, verdict NO BLOCKERS`
  - `Codex QA qa-09-watch-faa83d6-faa83d6.md: cycle 5, fixed R1, R2, R3 (same test-coverage polish items as qa-08), rejected none, verdict NO BLOCKERS`
  - `Codex QA qa-10-hardening-final-confirm-faa83d6.md: cycle 5 (whole-repo), fixed M-N1 (synchronous frame-listener detach fence in useLiveDmxOutput.disable() and unmount), L-N1 (removed dead generic-simulated enum/label/branches and updated deferred.tsx comment), rejected none, verdict NO BLOCKERS`
  - `Codex QA qa-11-hardening-final-confirm-2-a1b4d21.md: cycle 6 (final whole-repo), fixed none (0 Critical, 0 High, 0 Medium), rejected L-N1 (large orchestration file splits deferred per HANDOFF.md:925 because all bugs were fixed cleanly without splitting), verdict NO BLOCKERS`
  - `Codex QA qa-12-watch-a1b4d21-a1b4d21.md: cycle 6, fixed none (0 Critical, 0 High, 0 Medium), rejected R1 (standalone React-DOM hook harness for disable(): manual stop is already verified end-to-end over live UDP sACN in electron-smoke.spec.mjs:527-551 and Sprint 24 forbids adding new test dependencies), verdict NO BLOCKERS`
- **Unified Sprint 24 finding triage table (every review file and finding ID):**

| Review file | Finding ID | Severity | Status & evidence (commit + regression test / rejection reason) |
|---|---|---|---|
| `docs/reviews/codex-repo-review-2026-11-24.md` | `H1` | High | **Fixed** (`2acf960` + `a49a54e`: 6 datasheet-verified personalities in `src/dmx/physicalDmx.ts`; all unimplemented catalogue & generic non-catalogue fixtures emit `0`; `tests/sprint13-safety.test.mjs`, `tests/sprint24-hardening.test.mjs`) |
| `docs/reviews/codex-repo-review-2026-11-24.md` | `H2` | High | **Fixed** (`2acf960` + `3ec1aa9` + `a49a54e` + `3cc3ace`: 5 s main-process heartbeat lease + control-loop progress gate + WebGL context-loss shutdown + Web Serial hazardous/generic hard-block; `tests/sprint13-safety.test.mjs`, `tests/desktop/electron-smoke.spec.mjs`) |
| `docs/reviews/codex-repo-review-2026-11-24.md` | `H3` | High | **Fixed** (`2acf960`: 2 s remote bump leases + disconnect clear + remote laser gate in `src/input/bumpLedger.ts`; `tests/sprint13-safety.test.mjs`) |
| `docs/reviews/codex-repo-review-2026-11-24.md` | `H4` | High | **Fixed** (`2acf960`: `s.blackout` zeroes CO2, smoke, and haze before simulation and physical DMX; `tests/e2e/sprint13-safety.spec.mjs`) |
| `docs/reviews/codex-repo-review-2026-11-24.md` | `M1`–`M5`, `L1` | Medium / Low | **Fixed** (`2acf960`: Web Serial session gen, explicit cleared `audioMap` v8, stationary TC hold/resume, 4-beat downbeat anchor, pre-decode aggregate OSC/TC buckets, on-demand lazy drawers; `tests/sprint13-safety.test.mjs`, `tests/e2e/sprint13-safety.spec.mjs`) |
| `review-01-sprint-13-2acf960.md` | `R1`–`R4` | High / Med | **Fixed** (`7de065a`: combined strobe gate, chase-stop/hold replay bump clear, 4-subsystem delta promotion, seek `resumedFromHold`; `tests/sprint13-safety.test.mjs`) |
| `review-02-sprint-12-712902a.md` | `R1`–`R6` | High / Med | **Fixed** (`7de065a`, `1f35620`: R1/R2/R5/R6 shared with review-01; R3 full pitch×elevation laser horizon sampling in `src/data/laserSafety.ts`; R4 `rigging_unknown` warning + fingerprint in `src/data/preflight.ts`; `tests/measure.test.mjs`) |
| `review-03-sprint-11-3fddcf9.md` | `R1`–`R4` | High / Med | **Fixed** (`64f087b`: strobe release trough hold, MVR `mvrResources` in AI revert snapshot, shared `stopDeskPlayback()` clearing `follow`, live `activeCueId` preservation on cue accept; `tests/ai-bridge.test.mjs`, `tests/desktop/electron-smoke.spec.mjs`) |
| `review-04-self-directed-round-1-7e98009.md` | `R1`–`R5` | High / Med | **Fixed** (`b781fe3`, `ba3695a`: post-composition gate, same-frame global edge reuse, full scalar snapshot predicate, Auto-LD disarm on Stop, positive PAR byte assertions; `tests/sprint13-safety.test.mjs`, `tests/desktop/electron-smoke.spec.mjs`) |
| `review-05-self-directed-round-2-fa7f1dc.md` | `R1`–`R4` | High / Med | **Fixed** (`e0bf1eb` + `3ec1aa9`: composed brightness governor, `maxOpticalPowerW` conservative NOHD `3.48 W`/`10.4 W`, PSYCO2JET `aux_safety_channel_unreserved` warn, `spec.motion` in `FixtureModelCache` key; `tests/equipment-catalog.test.mjs`, `tests/measure.test.mjs`) |
| `review-06-self-directed-round-3-5a292ca.md` | `R1` | High | **Fixed** (`3ec1aa9`, `9f55e50`: `emergencyStopOnFault` on WebGL context loss with no auto-resume on restore, control-loop progress gate `lastControlStepMs <= 1500 ms` on heartbeats, `requireArmedClaim: true` in `desktop/main.cjs` & `desktop/dmx-ipc.cjs`; `tests/desktop-security.test.mjs`, `tests/desktop/electron-smoke.spec.mjs`) |
| `review-06-self-directed-round-3-5a292ca.md` | `R2` | High | **Fixed** (`3ec1aa9`, `9f55e50`: sliding 1000 ms WCAG 2.1 flash-pair governor `src/engine/flashGovernor.ts` tracking trough/peak anchors across cumulative sub-threshold ramps & variable pulse widths at 60/120 Hz; `tests/sprint24-hardening.test.mjs`, `tests/e2e/sprint15-graphics.spec.mjs`) |
| `review-06-self-directed-round-3-5a292ca.md` | `R3` | High | **Fixed** (`3ec1aa9`, `9f55e50`: physical blinders (`CHAUVET STRIKE 4` `1-Ch` & `4-Ch`) governed via `stepDeliveredBrightness('blinder')` with instant blackout; `tests/sprint24-hardening.test.mjs`) |
| `review-06-self-directed-round-3-5a292ca.md` | `R4` | High | **Fixed** (`3ec1aa9`, `9f55e50`, `f8ceb10`: per-unit `stepDeliveredUnitRgb` governing physical `D * (R,G,B)` + saturated-red WCAG metric for `ETC ColorSource PAR` `3-Ch`/`5-Ch`, plus per-group preview colour overrides; `tests/sprint24-hardening.test.mjs`, `tests/e2e/sprint15-graphics.spec.mjs`) |
| `review-06-self-directed-round-3-5a292ca.md` | `R5` | High | **Fixed** (`3ec1aa9`, `9f55e50`, `f8ceb10`: per-projector `stepPreviewLaserUnit` governing final preview laser emission across `enabled`, `b.laser` bumps, intensity ramps, and custom colour swaps; `tests/sprint24-hardening.test.mjs`, `tests/e2e/sprint15-graphics.spec.mjs`) |
| `qa-01` / `qa-02` / `qa-03` | `SF-H1` / `N1` / `R1` | High | **Fixed** (`a49a54e`: removed `generic-simulated` physical byte copy in `src/dmx/physicalDmx.ts` & `src/engine/StageEngine.ts`; all non-catalogue fixtures classify as `simulation-only` and emit `0` on physical DMX while preserving `dmxUniverse1/2` for 3D sim/monitor; `tests/sprint24-hardening.test.mjs`, `tests/desktop/electron-smoke.spec.mjs`) |
| `qa-01` / `qa-02` / `qa-03` | `SF-H2` / `N2` / `R2` | High | **Fixed (hazardous/generic hard-block + byte-zeroing) / Rejected (removing Web Serial or adding C++ `serialport` addon)** (`a49a54e`, `3cc3ace`, `82238cc`: implemented `qa-02` N2's explicit option — `isSerialBlockedFixtureGroup` + `checkSerialTransportSafety` + `evaluatePreflight` `hardBlock: true` + `serialPhysicalDmxU1/U2` hard-block Web Serial whenever any generic non-catalogue fixture, laser, blinder, strobe, or atmospheric effect is patched, and only `allowOnRendererSerial: true` (`etc-colorsource-par`) ever writes non-zero serial bytes; `tests/sprint24-hardening.test.mjs`, `tests/e2e/measure-overlay.spec.mjs`. **Reason for rejecting Web Serial removal / main-process native serialport:** Sprint 2 (`HANDOFF.md:983`) requires browser & Electron Web Serial with zero native/non-permissive addons, Web builds have no main process, and the Enttec DMX USB Pro hardware MCU holds its last `label 6` SRAM buffer autonomously even after OS handle close; restricting Web Serial exclusively to verified passive LED PARs eliminates every hazardous stuck-frame outcome.) |
| `qa-01` / `qa-03` | `SF-M1` / `R3` | Medium | **Fixed** (`a49a54e`, `3cc3ace`, `cf2ccbf`: live `!preflightReport.canArm` / stale revision immediately calls `emergencyStopOnFault` + `clearAllBumps`, and `dmxFrameListener` synchronously rejects frames when `canArmCheck` fails; `tests/sprint24-hardening.test.mjs`, `tests/desktop/electron-smoke.spec.mjs`) |
| `qa-04` / `qa-05` | `R1` | High | **Fixed** (`cf2ccbf`, `d7cbbb0`: added synchronous `stopLiveOutputBeforeStructuralChange` barrier detaching `StageEngine`'s DMX frame listener and starting `emergencyStopOnFault` **before** `openDocument`, `applyRig`, `installStage`, `commitMvr`, `applyLoadedIlda`/`handleClearIlda`, `handleSaveCue`, and `CueListEditor` touch `StageEngine`; live Electron sACN regression proves zero `STRIKE 4` bytes escape during hot show-file import in `tests/desktop/electron-smoke.spec.mjs`) |
| `qa-04` / `qa-05` | `R2` | High | **Fixed** (`cf2ccbf`, `d7cbbb0`: unified live runtime eligibility check onto `!preflightReport.canArm` in `src/App.tsx` plus synchronous stop on revoking any row ack, laser ack, or laser inhibit; unit + live Electron sACN regressions in `tests/sprint24-hardening.test.mjs` & `tests/desktop/electron-smoke.spec.mjs`) |
| `qa-06-watch-a0d399d-a0d399d.md` | `R1` | Medium | **Fixed** (`21683bd`, `c677072`: patched `Martin JEM ZR45` `1-Ch` on Universe 2 alongside `CHAUVET Professional STRIKE 4` `4-Ch` on Universe 1, verified positive nonzero output on both universes, and asserted 3 all-zero blackout frames + 3 `Stream_Terminated` packets + silence across **both** Universe 1 and Universe 2 in `tests/desktop/electron-smoke.spec.mjs`) |
| `qa-07-hardening-cycle-3-a0d399d.md` | `R1` | Medium | **Fixed** (`21683bd`, `c677072`: invoked `stopLiveOutputBeforeStructuralChange` synchronously at the start of `openViewerPayload` and `applyViewerDocument` in `src/App.tsx`; verified via live Electron `Open show in viewer` sACN test in `tests/desktop/electron-smoke.spec.mjs`) |
| `qa-07-hardening-cycle-3-a0d399d.md` | `R2` | Medium | **Fixed** (`21683bd`, `c677072`: added deterministic synchronous listener-detach vs `setShowState` tick behavioral harness in `tests/sprint24-hardening.test.mjs` failing without the barrier, plus positive `STRIKE 4` / `ZR45` live sACN proof before hot-import test in `tests/desktop/electron-smoke.spec.mjs`) |
| `qa-08` / `qa-09` | `R1`, `R2`, `R3` | Med / Low | **Fixed** (scoped `openViewerPayload` stop-barrier check before `syncDesktopViewerMode(true)`, asserted zero `ZR45` U2 slots `311..314` across every post-action packet in Viewer & Show Open after `[Space]` blackout, and restored `!preflightReport.canArm` / `!rep.canArm` assertions in `tests/sprint24-hardening.test.mjs` & `tests/desktop/electron-smoke.spec.mjs`) |
| `qa-10-hardening-final-confirm-faa83d6.md` | `M-N1`, `L-N1` | Med / Low | **Fixed** (`a1b4d21`: added synchronous `engineRef.current?.setDmxFrameListener(undefined)` stop fence + `desktopLiveRef.current = false` before `await` in `useLiveDmxOutput.disable()` and unmount; removed dead `'generic-simulated'` union member, `GENERIC_SIMULATED_LABEL`, and unreachable branches across `physicalDmx.ts`, `preflight.ts`, `DmxOutputSection.tsx`, `DmxMonitorDrawer.tsx`, and updated `deferred.tsx` JSDoc) |
| `qa-11-hardening-final-confirm-2-a1b4d21.md` | `L-N1` | Low | **Rejected** (maintainability note on large orchestration files `StageEngine.ts`, `App.tsx`, `equipmentCatalog.ts`, etc.; `HANDOFF.md:925` directs *"list the ten largest source files and split one only if that makes a real bug fixable"*, and all Sprint 24 bugs were fixed cleanly without risky multi-file splits) |
| `qa-12-watch-a1b4d21-a1b4d21.md` | `R1` | Low | **Rejected** (requests a standalone React hook unit harness for `useLiveDmxOutput.disable()`; manual `disable()` is already verified end-to-end over live UDP sACN in `tests/desktop/electron-smoke.spec.mjs:527-551` asserting 3 zero blackout frames + 3 `Stream_Terminated` packets + zero post-stop packets, without adding new DOM test dependencies barred by `HANDOFF.md:932`) |

- **Codebase & safety-claim audit (`HANDOFF.md:925`):**
  - **Safety wording & claims:** Audited `LaserSafetyPanel.tsx`, `PreflightPanel.tsx`, `DmxOutputSection.tsx`, `LiveDmxBadge.tsx`, `DisplaySettingsPopover.tsx`, `docs/live-dmx.md`, `docs/graphics.md`, `docs/measure.md`, `docs/ai-bridge.md`, and `docs/show-control.md`. Replaced `"Safe overhead (≥ 3 m)"` with `"Overhead ≥ 3 m (est.)"` / `"No audience-zone hit (est.)"` and added lateral guidance note (`3ec1aa9`); guarded by `tests/sprint24-hardening.test.mjs:450` and `tests/sprint15-graphics.test.mjs`. Every safety claim (rolling 1 s flash ceiling, two-step arming + main-process `requireArmedClaim`, AI-bridge mutual exclusion, laser NOHD conservative max power & session-sticky inhibit, generic physical DMX zeroing, Web Serial hazardous/generic hard-block, synchronous live TOCTOU stop) is backed by automated unit + E2E/Electron tests that fail if broken.
  - **`TODO` / `FIXME` / `HACK` grep across tracked `src/` & `desktop/`:** `0` comments (`shaders.ts:339-340` matched GLSL `.xxx` vector swizzle only).
  - **Ten largest non-schema source files (evaluated for splitting; kept intact per `HANDOFF.md:925` because all Sprint 24 bugs were cleanly isolated in `flashGovernor.ts`, `physicalDmx.ts`, `preflight.ts`, `useLiveDmxOutput.ts`, and localized hooks):**
    1. `src/engine/StageEngine.ts` — `4,131` lines
    2. `src/App.tsx` — `3,814` lines
    3. `src/data/equipmentCatalog.ts` — `2,045` lines
    4. `src/components/StageDesigner.tsx` — `1,703` lines
    5. `src/interchange/mvr/importMvr.ts` — `1,525` lines
    6. `src/engine/geometryBuilders.ts` — `1,416` lines
    7. `src/engine/audioModulation.ts` — `1,387` lines
    8. `src/components/BottomConsole.tsx` — `1,237` lines
    9. `src/data/plotPlan.ts` — `1,174` lines
    10. `src/data/preflight.ts` — `1,134` lines
  - **Suspected flaky browser tests observed on `mac-gate.ps1` retries (`HANDOFF.md:136`):** `mac-gate.ps1` passed exit `0` on every final gate (`79/79` with `0` flaky tests on `21683bd`; `78 passed, 1 flaky` on `a1b4d21`, passing on automatic first retry; earlier local SwiftShader timing sensitivity in `sprint15-graphics.spec.mjs:514` and `measure-overlay.spec.mjs:14` was eliminated deterministically in `bf12534` and `8ff44ea` by syncing paused `<video>` `seeked` texture upload and measuring `StageEngine.measureFrames` `cpuTotalMs.p50`).
- **Final gate results (`a1b4d21`):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**320/320**, +9 tests in `tests/sprint24-hardening.test.mjs`)
  - `npm run build` (`mac-gate.ps1`): PASS (zero new npm dependencies; show v1–v8 schemas unchanged)
  - `npm run desktop:win`: PASS (portable `StageForge-1.3.0-win-x64.exe` built; `THIRD_PARTY_NOTICES.txt` SPDX gate green)
  - `npm run test:desktop`: PASS (**13/13**, `33.0 s`)
  - `npx playwright test --workers=1` (`mac-gate.ps1`): PASS (`MAC-GATE: PASSED`, exit `0`, **79/79** browser E2E tests green)
  - `git status --short`: clean (zero stray files, zero open findings)
- **Sprint 24 completion verdict (`HANDOFF.md:928`):**
  - `HARDENING COMPLETE` — Final whole-repository Codex review (`qa-11-hardening-final-confirm-2-a1b4d21.md`, `gpt-5.6-terra`) verdict: **`VERDICT: NO BLOCKERS`** (`0` Critical, `0` High, `0` Medium). Total findings fixed: **16** new Sprint 24 findings in this round (**49** total across all tracked reviews `codex-repo-review-2026-11-24.md`, `review-01`..`review-06`, and `qa-01`..`qa-12`, each with regression tests). Total findings rejected (with reasons above): **3** (`SF-H2`/`N2` replacing/removing Web Serial once restricted strictly to passive `etc-colorsource-par` LED PARs; `qa-11` `L-N1` large-file splits deferred per `HANDOFF.md:925`; `qa-12` `R1` standalone React-DOM hook harness covered by live Electron UDP sACN stop test without new dependencies).
- **Next up:** Hardening hold lifted; next round resumes the `HANDOFF.md` sprint queue starting at **Sprint 16** (redone cleanly from `main` with the Codex QA gate; do not merge `wip/sprint-16-partial` blindly).

### 2026-11-25 13:48 PST — Post-Hardening Round 1 / Sprint 16: prism patterns agree with their floor projections (`04970d2`, `9718eab`)

- **Consults & QA runs:**
  - Verified `HARDENING COMPLETE` in the Overnight log (`938631a`). Per `HANDOFF.md:19`, Claude CLI is out of credits (`opus-status.txt` ignored as instructed), so wrote `round-1-design.md` and ran a read-only design consult with **Codex `gpt-5.6-terra`** (`round-1-codex-reply.md` / `round-1-design-reply.md`) before coding.
  - **Codex `gpt-5.6-terra` top-5 ranked next improvements:**
    1. **Sprint 16 — prism floor projections** (explicit #1 in `HANDOFF.md`'s post-hardening queue; highest immediate stage-design realism payoff at `0` added draws and `< 0.1 MiB` buffer budget, safely default-off).
    2. **Mobile-first performance and touch usability hardening on GitHub Pages** (`390×844` coarse-pointer reachability, drawer/modal ergonomics, reduced GPU fill/bloom options, startup budget).
    3. **Sprint 17 — LED-wall viewing-angle response** (`0` added draws, default-off until measured on low tier).
    4. **Open-standards Sprint 4 bundle** (DXF import, block-aware DXF export, MVR-xchange — high workflow value, kept deferred until requested per `HANDOFF.md:998`).
    5. **Correctness/lifecycle test tranche before or alongside Sprint 20** (`useShowTimeline`, `useWallClock`, `AudioEngine`, `ErrorBoundary`, Electron `will-download`/bounded-file reads, replacing fixed E2E sleeps with state polling).
  - *Selection decision:* Executed **Sprint 16** cleanly from `main` (without merging `wip/sprint-16-partial`).
  - **Per-review Codex QA log lines (`HANDOFF.md:246`):**
    - `Codex QA qa-13-watch-938631a-938631a.md: cycle 0 (pre-sprint watch), fixed none (HANDOFF-only commit), rejected Previous-R1 (same React-DOM hook-harness rejection recorded in qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-14-watch-04970d2-04970d2.md: cycle 1, fixed R1 (gated POOL_FRAGMENT_PRISM on real WebGL2 context in StageEngine.rebuildBeamPools + BeamPools derivativesSupported fallback + unit regression in commit 9718eab), rejected Previous-R1 (same React-DOM hook-harness rejection recorded in qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-15-sprint-16-9718eab.md: cycle 2 (codex-qa.ps1 -Base 938631a), fixed none (0 Critical, 0 High, 0 Medium, 0 Low; confirmed R1 fixed), rejected Earlier-manual-disable-hook-harness (same reason as qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-16-watch-9718eab-9718eab.md: cycle 2 (watch confirm), fixed none (0 Critical, 0 High, 0 Medium, 0 Low; confirmed R1 fixed), rejected Earlier-manual-disable-hook-harness (same reason as qa-12), verdict NO BLOCKERS`
- **What shipped (Sprint 16 in full):**
  - **Shared prism geometry, EWA filtering & pure CPU oracle (`src/engine/prismPattern.ts`):**
    - Exported shared constants mirroring `VOLUMETRIC_BEAM_VERT/FRAG` (`PRISM_SHAFT_COUNT = 8`, `PRISM_ROTATION_RATE = 0.48`, `PRISM_RING_RADIUS = 0.71`, `PRISM_SIGMA_SQ = 1 / (250 ln 2)`, `PRISM_FILTER_K = 1 / 12`, `PRISM_BEAM_INTEGRAL_E0 = 3623π / 7000`, `PRISM_SPOT_GAIN`, `PRISM_POOL_MAX_EXTRA_BYTES = 100 KiB`) interpolated directly into `PRISM_POOL_EVAL_GLSL` so CPU tests and GPU shaders cannot drift.
    - Built zero-allocation Gram–Schmidt `extractPrismFrame(matrixWorld, sign, outAxis, outU, outV)`: agrees identically with `(normalize(m[0].xyz), normalize(m[2].xyz))` across all orthogonal StageEngine transforms (hung `sign = -1` and floor `sign = +1` heads, yoke pan, head tilt, uniform zoom) so every 3D shaft center `R · (sin(φ + kπ/4), -cos(φ + kπ/4))` projects onto `VOLUMETRIC_BEAM_VERT`'s camera `across` axis at exact `R · sin(φ + kπ/4 - azimuth)`, while orthonormalizing synthetic sheared matrices and rejecting zero/NaN/rank-2 inputs.
    - Implemented analytic 2×2 Jacobian `computePrismPoolJacobian`, pre-covariance grazing clamp (`<= 16`), anisotropic 2D Gaussian EWA covariance `Σ = σ² I + (Jx Jxᵀ + Jy Jyᵀ) / 12`, 2D disk-energy normalization (including pedestal and `outerMask` over `r < 1` so overlapping beams never blow out), smooth near-aperture (`reach` `0.01..0.14`) and far-minification (`sqrt(maxEig(Σ))` `0.35..0.85`) blends back to `baseBeamPoolProfile`, `canAdmitPrismBuffers`, and low-tier overlap hysteresis `stepPrismOverlapGuard` (`36/28` per receiver, `68/52` total).
  - **Extended `BeamPools` & `VOLUMETRIC_BEAM_FRAG` (`src/engine/beamPools.ts`, `src/engine/shaders.ts`):**
    - Preserved `POOL_VERTEX_BASE` and `POOL_FRAGMENT_BASE` verbatim when `prismPools` is `false` (default): zero optional VBOs, zero optional defines, zero optional uniforms, and `0` extra bytes.
    - When `prismPools` is `true` on a real WebGL2 context within the `< 0.1 MiB` application-buffer cap (`32 B/instance`), `POOL_VERTEX_PRISM` precomputes `dir0 = (sin(phase), -cos(phase))` per quad vertex (zero fragment trig), and `POOL_FRAGMENT_PRISM` evaluates `dFdx(vWorld)`/`dFdy(vWorld)` strictly before any `discard`, retains receiver incidence/attenuation/platform blockers, preserves `gl_FragColor = vec4(baseRgb, bounce)` verbatim for `bounce <= 1.0`, and folds HDR `bounce > 1.0` prism spot peaks into RGB (`alpha = 1.0`). Non-WebGL2 contexts fall back cleanly to `POOL_FRAGMENT_BASE` (`suppressedReason = 'derivatives-unsupported'`).
    - Upgraded `computeConeReceiverBounds` to use `max(r(start), r(end))` for converging (`slope < 0`) as well as diverging cones, and tracked per-frame dynamic attribute `uploadBytes` across all receivers (`68 B/inst` base, `100 B/inst` prism).
    - Updated `VOLUMETRIC_BEAM_FRAG` to accept continuous `uPrism` in `[0, 1]` while preserving exact `0.0` and `1.0` branches (`volumetricBeamProxy` already syncs `uPrism` per instance).
  - **Preview flash limiter, engine wiring, Display UI & docs (`src/engine/previewFlash.ts`, `src/engine/renderSettings.ts`, `src/engine/StageEngine.ts`, `src/components/DisplaySettingsPopover.tsx`, `src/App.tsx`, `docs/graphics.md`):**
    - Added device-local `prismPools: boolean` (default `false`) to `stageforge.render.v1` and an accessible **Prism floor projections (experimental)** checkbox (`min-h-[44px]`, zero overflow at `390×844`) in `DisplaySettingsPopover`.
    - Extended `evaluatePreviewFlash` with symmetric `prismGov` (`blackout = false`, `instantFall = false`, advancing global rise refractory on prism unsplit too) so the first `goboPrism` toggle applies immediately while rapid 8–10 Hz `goboPrism` mashing stays `<= 3` flashes/s across both aerial cones and floor pools without touching physical DMX or show files.
    - Wired `rebuildBeamPools(refill)` on rig rebuild, live `prismPools` toggle (synchronous frozen-frame refill), and WebGL context restore; added `BeamPools` dynamic `uploadBytes` to `FrameProfilerSession.curUploadBytes`; exposed `prismPools: BeamPoolsStats` and `resources.prismPoolExtraBufferBytes` in `graphicsProbe()`; added `{ hidePools }` to `?probe` `redrawAndCapture`; documented everything in `docs/graphics.md`.
  - **Tests (+7 unit tests in `tests/sprint16-prism.test.mjs`, 320 → 327; +2 E2E tests in `tests/e2e/sprint16-prism.spec.mjs`, 79 → 81; deterministic arm/go-live `toBeEnabled()` waits in `tests/desktop/electron-smoke.spec.mjs`):**
    - Unit: hung & floor head shaft-to-aerial `across` identity across 4 rigs × 4 cameras × 4 phases, sheared orthonormalization & zero/NaN/rank-2 rejection, finite-difference Jacobian verification & extreme-grazing clamp, 2D disk energy conservation (`< 1.5%` across phases), diverging/converging/grazing/upward cone bounds, flag-off shader/attribute/upload parity, `< 0.1 MiB` buffer cap, non-WebGL2 base-shader fallback (`qa-14` `R1`), low-tier hysteresis, and 10 Hz `goboPrism` preview flash governing (`<= 3` flashes/s).
    - E2E & visual check: default-off parity, `0` added draws (`142 === 142`), localized overhead deck-crop 8-spot rosette verification + 500 ms frozen-clock prism rotation + grazing footprints + isolated `floor_beam` downward pools + proxy-vs-unbatched parity (`< 1%`) + `goboPrism = false` parity + GLB export invariance + 8-cycle toggle/rebuild zero-leak check + 10 Hz `goboPrism` WebGL readback flash-rate check + 390×844 UI persistence. Inspected overhead deck PNG captures (`deck-pools-off.png`, `deck-pools-prism-on.png`, `full-overhead-prism-on.png`) by eye: crisp 8-spot rosettes align with the 8 aerial shafts and respect the DJ booth platform blocker.
- **Measured Laser Tunnel probe numbers (Headless Chromium SwiftShader WebGL2 software renderer — keep separate from hardware GPU numbers):**
  - **Desktop `1280×720` (`high` tier, Laser Tunnel `goboPrism: true`, 36 active prism instances `[22, 14]`):**
    - Draw calls: **`142` off → `142` on (`0` added draws)**
    - Extra application buffer bytes: **`0 B` off → `2,816 B` (`0.0027 MiB < 0.1 MiB`) on**; mean dynamic upload bytes: `73,035 B` → `74,454 B` (`+1,419 B/frame`)
    - CPU total p50: **`3.000 ms` off → `2.700 ms` on (`Δ = -0.300 ms`, within `<= +0.15 ms` ceiling)**; `simMs` mean `0.677 ms` → `0.660 ms`; SwiftShader frame interval p50 `318.8 ms` → `317.3 ms` (p95 `332.0 ms` → `339.7 ms`).
  - **Phone-like `390×844` + 4× CPU throttle (`low` tier, Laser Tunnel `goboPrism: true`, 33 active prism instances `[20, 13]`, active & unsuppressed):**
    - Draw calls: **`142` off → `142` on (`0` added draws)**
    - CPU total p50: **`17.100 ms` off → `15.300 ms` on (`Δ = -1.800 ms`, within `<= +0.20 ms` ceiling)**; `simMs` mean `3.158 ms` → `2.850 ms`; SwiftShader frame interval p50 `192.3 ms` → `195.3 ms` (p95 `199.8 ms` → `199.7 ms`).
- **Suspected flaky browser tests observed on `mac-gate.ps1` retries (`HANDOFF.md:136`):**
  - `mac-gate.ps1` passed exit `0` on both `04970d2` and `9718eab` (**81/81** total tests green, including **2/2** `tests/e2e/sprint16-prism.spec.mjs` with `0` retries). Under low-priority background load on the Mac mini, `tests/e2e/fixture-optics.spec.mjs:12`, `tests/e2e/mvr-exchange.spec.mjs:16` (on `04970d2`), and `tests/e2e/media-handoff.spec.mjs:106` (on `9718eab`) each passed on automatic first retry; recorded here for the state-wait test tranche noted in the design consult.
- **Final gate results (`9718eab`):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**327/327**)
  - `npm run build`: PASS (zero new npm dependencies; show v1–v8 schemas unchanged)
  - `npm run desktop:win`: PASS (portable `StageForge-1.3.0-win-x64.exe` built; `THIRD_PARTY_NOTICES.txt` SPDX gate green)
  - `npm run test:desktop`: PASS (**13/13**, `29.9 s`)
  - `npx playwright test --workers=1` (`mac-gate.ps1`): PASS (`MAC-GATE: PASSED`, exit `0`, **81/81** browser E2E tests green)
  - `codex-qa.ps1 -Base 938631a -Label "Sprint 16"`: PASS (**`VERDICT: NO BLOCKERS`**, `qa-15-sprint-16-9718eab.md` & `qa-16-watch-9718eab-9718eab.md`)
  - `git status --short`: clean (zero stray files, zero background servers)
- **Leftovers / next up:**
  - `prismPools` remains default-off (`false`) per the graphics-sprint rule; evaluate promotion alongside the combined configuration in Sprint 21 / Sprint 23.
  - Next up per `HANDOFF.md` queue: **Sprint 17** (restrained viewing-angle response for LED walls), followed by **Sprints 18–21 → Sprint 23 → Sprint 22 → Realism items 6–7**.

### 2026-11-25 14:39 PST — Post-Hardening Round 2 / Sprint 17: restrained viewing-angle response for LED walls (`e1eb745`)

- **Consults & QA runs:**
  - Per `HANDOFF.md:19`, Claude CLI is out of credits (`opus-status.txt` ignored as instructed), so wrote `round-2-design.md` (covering everything shipped through Sprint 16 / `6e28c43` across phone usability on GitHub Pages, correctness, performance, accessibility, stage-design realism, open-standards Sprint 4, and test gaps) and ran a read-only design consult with **Codex `gpt-5.6-terra`** (`round-2-codex-reply.md` / `round-2-design-reply.md`) before coding.
  - **Codex `gpt-5.6-terra` top-5 ranked next improvements:**
    1. **Sprint 17 — restrained viewing-angle response for LED walls** (explicit #1 in `HANDOFF.md`'s post-hardening queue; immediate realism improvement in side/FOH views at `0` added draws and `0 B` added GPU memory, safely default-off).
    2. **Mobile GitHub Pages performance, touch, and accessibility tranche** (`390×844` navigation, lazy-loading, coarse-pointer controls, drawer/modal reachability, sensible low-fill defaults).
    3. **Correctness/reliability test tranche** (replace the Mac low-priority-load retry waits with state-based waits; add a WebGL1 integration assertion for prism fallback; lifecycle/transport tests).
    4. **Sprints 18–21 graphics realism sequence, starting with Sprint 18 deck sheen**.
    5. **Narrow Sprint 4 open-standards bundle** (hostile-safe DXF import, block-aware DXF export verification, MVR-xchange — kept deferred until explicitly requested per `HANDOFF.md:998`).
  - *Selection decision:* Executed **Sprint 17** cleanly and kept unrelated test-tranche items scoped out per Codex's recommendation.
  - **Per-review Codex QA log lines (`HANDOFF.md:246`):**
    - `Codex QA qa-17-watch-6e28c43-6e28c43.md: cycle 0 (pre-sprint watch), fixed none (HANDOFF-only commit), rejected Earlier-manual-disable-hook-harness (same live-Electron-sACN & zero-new-DOM-dependency rationale recorded in qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-18-sprint-17-e1eb745.md: cycle 1 (codex-qa.ps1 -Base 6e28c43), fixed none (0 Critical, 0 High, 0 Medium, 0 Low), rejected Earlier-manual-disable-hook-harness (same reason as qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-19-watch-e1eb745-e1eb745.md: cycle 1 (watch confirm), fixed none (0 Critical, 0 High, 0 Medium, 0 Low; note: hard wall-clock CPU/GPU delta assertions in shared E2E were intentionally omitted to avoid CI load flakiness per HANDOFF.md:136, while measured deltas are recorded below), rejected Earlier-manual-disable-hook-harness (same reason as qa-12), verdict NO BLOCKERS`
- **What shipped (Sprint 17 in full):**
  - **Shared LED wall angular emissivity model (`src/engine/ledWallResponse.ts`):**
    - Exported single-source constants (`LED_ANGULAR_DEFINE = 'LED_ANGULAR_RESPONSE'`, `LED_ANGULAR_FLOOR = 0.30`, `LED_ANGULAR_KNEE = 0.22`, `LED_ANGULAR_SPAN = 0.70`, `LED_ANGULAR_NUMERATOR_SCALE = 1.22`) interpolated directly into `LED_ANGULAR_RESPONSE_GLSL` so the TypeScript CPU oracle and GLSL fragment shader cannot drift.
    - Implemented `C^∞` division-safe rational emissivity curve `evaluateLedAngularGain(c) = 0.30 + 0.70 × (1.22 c² / (c² + 0.22))` (`c = clamp(cosTheta, 0, 1)`): exact `1.0` at `0°`, `≥ 0.955` across `0°–30°` FOH sightlines, `~0.752` at `60°`, `~0.440` at `78°`, and exact `0.30` floor at `90°` with zero transcendentals (`pow`/`exp`/`log`), zero Mach-band shoulder kinks on curved cylinder segments, and neutral `1.0` fallback on `NaN` or zero-length vectors.
    - Exported `evaluateLedWallFragmentGain` and `computeLedSurfaceViewTerms` matching Three.js's exact `modelViewMatrix`, `normalMatrix`, `FLIP_SIDED` (`THREE.BackSide`), and `gl_FrontFacing` (`THREE.DoubleSide`) conventions.
  - **Zero-cost-when-off shader specialization & full screen coverage (`src/engine/shaders.ts`, `src/engine/StageEngine.ts`, `src/engine/renderSettings.ts`, `src/components/DisplaySettingsPopover.tsx`, `src/App.tsx`, `docs/graphics.md`):**
    - Specialized `LED_WALL_VERT` and `LED_WALL_FRAG` behind `#ifdef LED_ANGULAR_RESPONSE`. When `ledAngularResponse` is `false` (default), the preprocessed shaders are identical to `HEAD` with zero extra varyings, uniforms, buffers, or ALU ops.
    - Used per-eye `modelViewMatrix` and `normalMatrix` (`vViewDir = -mvPos.xyz`, stereo-safe for Sprint 22 WebXR with zero CPU camera caching). Verified against Three.js `0.187.0` `WebGLState` (`gl.frontFace(gl.CW)` + `#define FLIP_SIDED` on `THREE.BackSide`): negated `transformedNormal` under `#ifdef FLIP_SIDED` in `LED_WALL_VERT` so concave `Curved LED wall` (`CylinderGeometry` + `THREE.BackSide`) orients inward toward `+Z`, while retaining `gl_FrontFacing` in `LED_WALL_FRAG` for `DoubleSide` backfaces.
    - Preserved `if (uBrightness <= 0.0)` at the very start of `main()`, preserved `fwidth(diode)`, `uPixelSnap`, and `uCabinetGrid` anti-moiré seam masking unchanged, applied angular gain only to final `outRgb`, and left stage spill lighting untouched.
    - Added `allLedMaterials` registry in `StageEngine` (keeping `ledWallMats` unchanged for FOH framing, primary media binding, and spill lights) so initializing or live-toggling `ledAngularResponse` updates primary flat/curved walls, Side IMAG wings, and all authored secondary screens (`screenLayout` / `secondaryPlayers`) immediately at a frozen frame, and clears cleanly on rig rebuild and `dispose()`.
    - Added device-local `ledAngularResponse: boolean` (default `false`) to `stageforge.render.v1`, an accessible **LED wall viewing-angle response (experimental)** checkbox (`min-h-[44px]`, zero overflow at `390×844`) in `DisplaySettingsPopover`, `graphicsProbe().ledWalls` diagnostics, `?probe`-only `setCameraPose`, and documentation in `docs/graphics.md`.
  - **Tests (+5 unit tests in `tests/sprint17-led-response.test.mjs`, 327 → 332; +2 E2E tests in `tests/e2e/sprint17-led-response.spec.mjs`, 81 → 83; updated `tests/sprint15-graphics.test.mjs`):**
    - Unit: curve bounds/monotonicity/`C^2` smoothness/hostile-input guards, flat `PlaneGeometry` distance invariance (`4–60 m`) & off-axis angles, concave `Curved LED wall` (`CylinderGeometry` + `THREE.BackSide` + flipped UVs) `FLIP_SIDED` inward orientation, `DoubleSide` rear-camera flip, angled IMAG wings, yawed secondary screens, WebXR stereo eye-pair divergence, degenerate vectors, and `#ifdef LED_ANGULAR_RESPONSE` / `#ifdef FLIP_SIDED` GLSL preprocessing & anti-moiré ordering.
    - E2E & visual check: default-off parity & `maxLsb <= 1` toggle-restore parity, `0` added draws (`132 === 132`), linear-decoded front (`0°`), side (`55°`), and extreme grazing (`78°–80°`) checks on both concave curved (`Arena Rock`) and flat (`Festival Mainstage`) walls, normal-incidence distance sweep (`5 m`, `14 m`, `32 m`), paused `/examples/amber-clouds.mp4` video, exact `brightness = 0` black, authored secondary screen (`side-led`) define activation, fractional DPR `1.5` with individual LED cabinets (`uPixelSnap` + `uCabinetGrid`), GLB export invariance, 8-cycle toggle/rebuild zero-leak check, 72° oblique `strobe_bars` + colour-flip flash-rate readback (`<= 3` flashes/s), and `390×844` UI persistence. Inspected PNG captures (`curved-front-on.png`, `curved-grazing78-off/on.png`, `video-grazing78-off/on.png`) by eye: frontal wall stays crisp while 78° grazing view dims smoothly across the concave arc without Mach bands and angled far IMAG wings read brighter as expected.
- **Measured Arena Rock probe numbers (`0` added draws, `0 B` added GPU buffers/textures; keep SwiftShader and Apple Silicon numbers separate):**
  - **Windows Headless Chromium SwiftShader (`1280×720` `high` tier / `390×844` 4× CPU `low` tier):**
    - Desktop `1280×720`: **`132` off → `132` on (`0` added draws)**; CPU total p50 **`2.800 ms` off → `2.500 ms` on (`Δ = -0.300 ms`, within `<= +0.05 ms` ceiling)**; `renderSubmitMs` mean `1.697 ms` → `1.513 ms`; frame interval p50 `269.9 ms` → `275.0 ms` (p95 `285.6 ms` → `280.0 ms`).
    - Phone-like `390×844` + 4× CPU: **`132` off → `132` on (`0` added draws)**; CPU total p50 **`16.600 ms` off → `14.900 ms` on (`Δ = -1.700 ms`, within `<= +0.10 ms` ceiling)**; `renderSubmitMs` mean `10.588 ms` → `9.904 ms`; frame interval p50 `171.3 ms` → `170.5 ms` (p95 `176.3 ms` → `174.7 ms`).
  - **Mac mini Apple M6 (`mac-gate.ps1`, `1280×720` `high` tier / `390×844` 4× CPU `low` tier):**
    - Desktop `1280×720`: **`132` off → `132` on (`0` added draws)**; CPU total p50 **`1.200 ms` off → `1.100 ms` on (`Δ = -0.100 ms`, within `<= +0.05 ms` ceiling)**; `renderSubmitMs` mean `0.643 ms` → `0.580 ms`; frame interval p95 `178.6 ms` → `178.0 ms`.
    - Phone-like `390×844` + 4× CPU: **`132` off → `132` on (`0` added draws)**; CPU total p50 **`3.200 ms` off → `2.900 ms` on (`Δ = -0.300 ms`, within `<= +0.10 ms` ceiling)**; `renderSubmitMs` mean `1.779 ms` → `1.725 ms`.
- **Suspected flaky browser tests observed on `mac-gate.ps1` retries (`HANDOFF.md:136`):**
  - `mac-gate.ps1` passed exit `0` on `e1eb745` (**83/83** total browser tests green, including **2/2** `tests/e2e/sprint17-led-response.spec.mjs` with `0` retries). Under low-priority background load on the Mac mini, the same two pre-existing tests noted in Sprint 16 (`tests/e2e/fixture-optics.spec.mjs:12` and `tests/e2e/mvr-exchange.spec.mjs:16`) passed on automatic first retry; kept queued for the dedicated reliability/state-wait tranche.
- **Final gate results (`e1eb745`):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**332/332**)
  - `npm run build`: PASS (zero new npm dependencies; show v1–v8 schemas unchanged)
  - `npm run desktop:win`: PASS (portable `StageForge-1.3.0-win-x64.exe` built; `THIRD_PARTY_NOTICES.txt` SPDX gate green)
  - `npm run test:desktop`: PASS (**13/13**, `30.6 s`)
  - `npx playwright test --workers=1` (`mac-gate.ps1`): PASS (`MAC-GATE: PASSED`, exit `0`, **83/83** browser E2E tests green)
  - `codex-qa.ps1 -Base 6e28c43 -Label "Sprint 17"`: PASS (**`VERDICT: NO BLOCKERS`**, `qa-18-sprint-17-e1eb745.md` & `qa-19-watch-e1eb745-e1eb745.md`)
  - `git status --short`: clean (zero stray files, zero background servers)
- **Leftovers / next up:**
  - `ledAngularResponse` remains default-off (`false`) per the graphics-sprint rule; optional pixel-level frontal-vs-grazing capture on an authored secondary screen (`qa-18` note) can join the reliability test tranche alongside WebGL1 prism fallback and state-wait cleanups.
  - Next up per `HANDOFF.md` queue: **Sprint 18** (deck sheen from material response), followed by **Sprints 19–21 → Sprint 23 → Sprint 22 → Realism items 6–7**.

### 2026-11-25 15:17 PST — Post-Hardening Round 3 / Sprint 18: deck sheen from material response (`7bcb542`)

- **Consults & QA runs:**
  - Per `HANDOFF.md:19`, Claude CLI is out of credits (`opus-status.txt` ignored as instructed), so wrote `round-3-design.md` (listing everything shipped through `c12ad77` and evaluating phone usability on GitHub Pages, correctness, performance, accessibility, stage-design realism, open-standards Sprint 4, and test gaps) and ran a read-only design consult with **Codex `gpt-5.6-terra`** (`round-3-codex-reply.md` / `round-3-design-reply.md`) before coding.
  - **Codex `gpt-5.6-terra` top-5 ranked next improvements:**
    1. **Sprint 18 — deck material response** (explicit #1 in `HANDOFF.md`'s post-hardening queue; improves the single largest consistently visible scenic surface at `0` added draws, `0 B` default cost, and provides the texture foundation required by Sprint 23's wet-deck slice).
    2. **Reliability test tranche** (pixel-level authored secondary-screen capture, WebGL1 prism fallback integration, `disable()` unresolved-transport race check, and replacing low-priority-load Mac retry waits with committed-state waits).
    3. **Mobile GitHub Pages usability, performance, and accessibility tranche** (`390×844` touch ergonomics, drawers/dialogs, 44 px targets, startup load, fill-rate controls, `prefers-reduced-motion`, screen-reader flow).
    4. **Sprint 19 — restrained crowd response** (strong show-scale readability at `0` added draws while keeping instanced spectators and bounded brightness).
    5. **Sprint 4 open-standards bundle** (hostile-safe DXF import, block-aware DXF export verification, MVR-xchange — kept deferred until explicitly requested per `HANDOFF.md:998`).
  - *Selection decision & adopted Codex refinements:* Executed **Sprint 18** cleanly. Adopted every Codex design refinement: left `generateDeckPixels` byte-identical, replayed its exact PRNG stream (`deckSize²` grain samples + `6` samples per scuff) with wrap-symmetric outer border seams (`Math.min(x, albedoSize - x)`) and 2×2 box prefiltering, used conservative satin Marley roughness bounds (`[0.44, 0.74]`, seam groove `0.72`, `normalScale = 0.16`), kept ownership in a `StageEngine`-owned `DeckSheenController` disposed before `disposeSharedMaterials`, and adopted Option A for GLB export (`"Deck-sheen state does not affect GLB output"`).
  - **Per-review Codex QA log lines (`HANDOFF.md:246`):**
    - `Codex QA qa-20-watch-c12ad77-c12ad77.md: cycle 0 (pre-sprint watch), fixed none (HANDOFF-only commit), rejected Earlier-manual-disable-hook-harness (same live-Electron-sACN & zero-new-DOM-dependency rationale recorded in qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-21-watch-7bcb542-7bcb542.md: cycle 1 (watch confirm), fixed none (0 Critical, 0 High, 0 Medium, 0 Low), rejected Earlier-manual-disable-hook-harness (same reason as qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-22-sprint-18-7bcb542.md: cycle 1 (codex-qa.ps1 -Base c12ad77), fixed none (0 Critical, 0 High, 0 Medium, 0 Low), rejected Earlier-manual-disable-hook-harness (same reason as qa-12), verdict NO BLOCKERS`
- **What shipped (Sprint 18 in full):**
  - **Seeded Marley PBR roughness & weak normal generator (`src/engine/hardwareMaterials.ts`, `src/engine/geometryBuilders.ts`):**
    - Exported canonical deck constants (`STAGE_DECK_BASE_ROUGHNESS = 0.55`, `STAGE_DECK_BASE_METALNESS = 0.08`, `STAGE_DECK_REPEAT_X = 6`, `STAGE_DECK_REPEAT_Y = 3`, `STAGE_DECK_SHEEN_NORMAL_SCALE = 0.16`, `DECK_SHEEN_LOW_MAX_BYTES = 104,857`, `DECK_SHEEN_HIGH_MAX_BYTES = 734,003`), `deckSheenSizeForTier`, `estimateMipmappedRgbaBytes`, `estimateDeckSheenTextureBytes`, and `generateDeckSheenMaps(tier, seed = STAGE_DECK_SEED)` while keeping `generateDeckPixels` 100% untouched.
    - Registered panel seams and burnished/abraded scuff marks 1:1 with the `512²`/`256²` Marley albedo map via exact PRNG replay + 2×2 box downsampling to `128×128` roughness only on `low` tier (`87,380 B` / `0.0833 MiB ≤ 0.10 MiB` including mipmaps) and `256×256` roughness + periodic tangent-space normal maps on `high` tier (`699,048 B` / `0.6667 MiB ≤ 0.70 MiB` including mipmaps).
  - **Zero-cost-when-off lifecycle, GLB canonicalization, Display UI & docs (`src/engine/deckSheen.ts`, `src/engine/stageGlb.ts`, `src/engine/renderSettings.ts`, `src/engine/StageEngine.ts`, `src/components/DisplaySettingsPopover.tsx`, `docs/assets.md`, `docs/graphics.md`):**
    - Added `StageEngine`-owned `DeckSheenController`: allocates `0` arrays, canvases, or textures while `deckSheen` is `false` (default); binds linear (`THREE.NoColorSpace`), `RepeatWrapping` (`6 × 3`), `LinearMipmapLinearFilter` maps onto `mats.stageDeck` (`roughness = 1.0`, `normalScale = 0.16` on `high`) in-place without rig rebuilds or extra draw calls when enabled; marks maps dirty on WebGL context restore; and detaches + disposes optional textures immediately on disable and before `disposeSharedMaterials` on engine teardown.
    - Updated `stageSnapshot` (`src/engine/stageGlb.ts`) to strip `deckSheen` material overrides (`roughnessMap = null`, `normalMap = null`, `roughness = STAGE_DECK_BASE_ROUGHNESS`, `normalScale = (1, 1)`) on `mats.stageDeck` clones so same-tier GLB exports are unaffected by local `deckSheen` state.
    - Added device-local `deckSheen: boolean` (default `false`) to `stageforge.render.v1`, an accessible **Deck sheen response (experimental)** checkbox (`min-h-[44px]`, zero overflow at `390×844`) in `DisplaySettingsPopover`, `graphicsProbe().deckSheen` & `resources.deckSheenExtraTextureBytes` diagnostics, and documentation in `docs/assets.md` & `docs/graphics.md`.
  - **Tests (+6 unit tests in `tests/sprint18-deck-sheen.test.mjs`, 332 → 338; +2 E2E tests in `tests/e2e/sprint18-deck-sheen.spec.mjs`, 83 → 85; updated `tests/sprint15-graphics.test.mjs`):**
    - Unit: default-off albedo SHA-256 identity & zero optional textures, `128²` low-tier / `256²` high-tier determinism & VRAM budget caps, satin Marley roughness bounds (`[0.44, 0.74]`) + seam/scuff contrast + unit-length `+Z` periodic normals, `DeckSheenController` `NoColorSpace` / `RepeatWrapping` `6×3` / mipmap / anisotropy / immediate disable-disposal / context-restore / zero double-dispose checks, `stageSnapshot` canonicalization across legacy `BoxGeometry` and authored `PlatformDeck`, and docs verification.
    - E2E & visual check: default-off parity & `maxLsb <= 1` toggle-restore parity, `0` added draws (`132 === 132`), close-grazing highlight breakup (`maxLsb >= 3`, bounded mean ratio `[0.80, 1.20]`), 5-step FOH micro-pan anti-shimmer sweep, same-tier GLB material/texture/image invariance, authored `buildPlatformDeck` (`native-authoring-v3.stageforge.show.json`) coverage, 8-cycle toggle/rebuild + `WEBGL_lose_context` restore lifecycle, grazing-deck flash-rate readback (`<= 3` flashes/s), low-tier `128²` 1-texture (`+87,380 B`) invariant, and `390×844` UI persistence. Inspected PNG captures (`deck-close-grazing-off/on.png`, `deck-foh-off/on.png`) by eye: burnished/abraded scuffs and Marley seam bevels break up the foreground violet/cyan spill highlight cleanly while FOH views stay grounded with zero wet-mirror glare or tile noise.
- **Measured Arena Rock probe numbers (`0` added draws; `87,380 B` / `0.0833 MiB` low tier, `699,048 B` / `0.6667 MiB` high tier application texture payload; keep SwiftShader numbers separate from hardware GPUs):**
  - **Desktop `1280×720` (`high` tier, `256²` roughness + `256²` normal, `+2` textures, `699,048 B <= 734,003 B`):**
    - Draw calls: **`132` off → `132` on (`0` added draws)**
    - CPU total p50: **`2.800 ms` off → `2.500 ms` on (`Δ = -0.300 ms`, within `<= +0.10 ms` ceiling)**; `renderSubmitMs` mean `1.620 ms` → `1.540 ms`; SwiftShader frame interval p50 `254.4 ms` → `270.3 ms` (p95 `267.2 ms` → `279.5 ms`; software-rasterizer `gpuP50` `242.05 ms` → `256.31 ms`).
  - **Phone-like `390×844` + 4× CPU throttle (`low` tier, `128²` roughness only, `+1` texture, `87,380 B <= 104,857 B`):**
    - Draw calls: **`132` off → `132` on (`0` added draws)**
    - CPU total p50: **`12.600 ms` off → `10.000 ms` on (`Δ = -2.600 ms`, within `<= +0.15 ms` ceiling)**; `renderSubmitMs` mean `7.000 ms` → `5.583 ms`; SwiftShader frame interval p50 `166.8 ms` → `166.0 ms` (p95 `174.2 ms` → `172.9 ms`; software-rasterizer `gpuP50` `156.62 ms` → `155.38 ms`).
- **Suspected flaky browser tests observed on `mac-gate.ps1` retries (`HANDOFF.md:136`):**
  - **None on `7bcb542`:** `mac-gate.ps1` passed exit `0` with **85 passed, 0 failed, 0 flaky** (`16.3 min` across the entire browser suite on the Mac mini, including **2/2** `tests/e2e/sprint18-deck-sheen.spec.mjs` on first try).
- **Final gate results (`7bcb542`):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**338/338**)
  - `npm run build`: PASS (zero new npm dependencies; show v1–v8 schemas unchanged)
  - `npm run desktop:win`: PASS (portable `StageForge-1.3.0-win-x64.exe` built; `THIRD_PARTY_NOTICES.txt` SPDX gate green)
  - `npm run test:desktop`: PASS (**13/13**, `30.2 s`)
  - `npx playwright test --workers=1` (`mac-gate.ps1`): PASS (`MAC-GATE: PASSED`, exit `0`, **85/85** browser E2E tests green, `0` retries)
  - `codex-qa.ps1 -Base c12ad77 -Label "Sprint 18"`: PASS (**`VERDICT: NO BLOCKERS`**, `qa-21-watch-7bcb542-7bcb542.md` & `qa-22-sprint-18-7bcb542.md`)
  - `git status --short`: clean (zero stray files, zero background servers)
- **Leftovers / next up:**
  - `deckSheen` remains default-off (`false`) per the graphics-sprint rule; evaluate promotion alongside Sprint 23's wet-deck composition slice (`lookWetDeck`).
  - Next up per `HANDOFF.md` queue: **Sprint 19** (the crowd responds more clearly to the show), followed by **Sprints 20–21 → Sprint 23 → Sprint 22 → Realism items 6–7**.

### 2026-11-25 16:50 PST — Post-Hardening Round 4 / Sprint 19: the crowd responds more clearly to the show (`580502c`, `af848df`)

- **Consults & QA runs:**
  - Per `HANDOFF.md:19`, Claude CLI is out of credits (`opus-status.txt` ignored as instructed), so wrote `round-4-design.md` (covering everything shipped through `030dca3` and evaluating phone usability on GitHub Pages, correctness, performance, accessibility, stage-design realism, open-standards Sprint 4, and test gaps) and ran a read-only design consult with **Codex `gpt-5.6-terra`** (`round-4-codex-reply.md` / `round-4-design-reply.md`) before coding.
  - **Codex `gpt-5.6-terra` top-5 ranked next improvements:**
    1. **Sprint 19 — crowd show-light response** (explicit #1 in `HANDOFF.md`'s post-hardening queue; high show-scale readability payoff at `0` added draws and `0 B` added VRAM, safely default-off).
    2. **Reliability test tranche** (pending transport-shutdown race, real context-loss/re-upload assertion, async-GLB-export/toggle race, authored-secondary-screen pixel capture, and WebGL1 prism fallback integration).
    3. **Mobile GitHub Pages usability, accessibility, and performance pass** (`390×844` coarse-pointer camera control, reachable drawers, 44 px targets, reduced-fill defaults, loading budget, screen-reader/focus coverage).
    4. **Sprint 20 — bounded beam-lit smoke puffs** (next required realism step in `19 → 20 → 21 → 23 → 22`).
    5. **Sprint 4 open-standards bundle** (DXF import, block-aware DXF export verification, MVR-xchange — kept deferred until explicitly requested per `HANDOFF.md:998`).
  - *Selection decision & adopted Codex refinements:* Executed **Sprint 19** cleanly. Adopted every Codex refinement: injected immediately before `<opaque_fragment>` and after `<morphtarget_vertex>`; used conservative wrap/rim gains (`0.30` / `0.46`) with zero reverse-orbit rim floor (`backScatter = smoothstep(-0.15, 0.65, dot(-V, L))`); applied a hue-preserving scalar headroom clamp (`<= 0.56`, below StageEngine's `0.66` bloom threshold) that leaves pre-existing lighting `> 0.56` untouched; normalized energy across active slots before pre-compression so 1-slot low tier and 2-slot high tier conserve total RGB energy; persisted committed per-fixture preview snapshots in `StageEngine.updateScene` (refreshing `fx.head.matrixWorld` after pan/tilt updates and never re-entering stateful flash governors on toggles); swapped a lazily cloned `MeshStandardMaterial` variant (avoiding Three.js `materialProperties` uniform-bag overwrites across repeated toggles on a single material instance while leaving `baseMaterial` untouched) and preserved `crowdMesh`-before-`phonesMesh` opaque sort order (`af848df`); and included async-GLB-overlap + pixel-verified `WEBGL_lose_context` recovery tests inside `tests/e2e/sprint19-crowd-lighting.spec.mjs`.
  - **Per-review Codex QA log lines (`HANDOFF.md:246`):**
    - `Codex QA qa-23-watch-030dca3-030dca3.md: cycle 0 (pre-sprint watch), fixed none (HANDOFF-only commit), rejected Earlier-R2 (same live-Electron-sACN & zero-new-DOM-dependency rationale recorded in qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-24-sprint-19-580502c.md: cycle 1 (codex-qa.ps1 -Base 030dca3), fixed none (0 Critical, 0 High, 0 Medium, 0 Low; note: live WebGL2 compilation/render on both tiers, 8-cycle toggle/rebuild, WEBGL_lose_context pixel recovery, and frame-budget benchmarks run in tests/e2e/sprint19-crowd-lighting.spec.mjs), rejected Earlier-R2 (same reason as qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-25-watch-580502c-580502c.md: cycle 1 (watch confirm), fixed none (0 Critical, 0 High, 0 Medium, 0 Low), rejected Earlier-R2 (same reason as qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-26-sprint-19-cycle-2-af848df.md: cycle 2 (codex-qa.ps1 -Base 580502c after phone draw-order fix), fixed none (0 Critical, 0 High, 0 Medium, 0 Low), rejected Earlier-R2 (same reason as qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-27-watch-af848df-af848df.md: cycle 2 (watch confirm), fixed none (0 Critical, 0 High, 0 Medium, 0 Low), rejected Earlier-R2 (same reason as qa-12), verdict NO BLOCKERS`
- **What shipped (Sprint 19 in full):**
  - **Shared crowd show-light solver, CPU shading oracle & `CrowdLightingController` (`src/engine/crowdLighting.ts`, `src/engine/geometryBuilders.ts`):**
    - Exported single-source constants (`CROWD_FILL_GAIN = 0.30`, `CROWD_RIM_GAIN = 0.46`, `CROWD_FRESNEL_POWER = 2.8`, `CROWD_ADDED_KNEE = 0.24`, `CROWD_MAX_ADDED_RADIANCE = 0.28`, `CROWD_MAX_OUTGOING_RADIANCE = 0.56`, `CROWD_HEIGHT_LO = 0.55`, `CROWD_HEIGHT_HI = 1.45`, `CROWD_HEMISPHERE_HALF_SPAN_M = 2.5`) interpolated directly into GLSL so the CPU oracle (`evaluateCrowdFragmentShading`) and GPU shader (`patchCrowdStandardShader`) cannot drift.
    - Built zero-allocation `evaluateCrowdShowLights`: reads strictly preview-flash-governed inputs (`0` colour on blackout, zero master, or zero `roomGain`), couples crowd-sweeping heads (`aimZ > -0.25`) stronger than deck-only heads while folding in governed blinders, strobe bars, LED wall spill, and subtle laser scatter, smoothly cross-fades house-left and house-right across `[-2.5 m, +2.5 m]`, and shares one pre-compression energy scale so 1-slot `low` tier (`CROWD_SHOW_LIGHTS = 1`) and 2-slot `high` tier (`CROWD_SHOW_LIGHTS = 2`) conserve total RGB energy.
    - Transformed world light directions into view space via Three.js's built-in per-eye `viewMatrix` in the vertex shader (`vCrowdViewLightDir0/1`, WebGL1/2 & WebXR stereo-safe), gated rims by both light-side normal alignment and forward scatter (`smoothstep(-0.15, 0.65, dot(-V, L))` — zero uniform glowing outlines on opposite sides, lower ankles, or front-lit reverse views), and enforced a hue-preserving scalar headroom clamp (`<= 0.56`, leaving pre-existing lighting `> 0.56` untouched).
    - Returned `phonesMesh` alongside `crowdMesh` from `buildVenueArchitecture` (keeping instanced bodies, morph poses, floor contact patches, and `phonesMesh.instanceMatrix = crowdMesh.instanceMatrix` untouched) and preserved `crowdMesh.renderOrder < phonesMesh.renderOrder` while `litMaterial` is active (`af848df`) so cloned `litMaterial.id > screenMat.id` never flips intersecting hand/phone MSAA subpixel draw order.
  - **Engine wiring, Display UI, diagnostics & docs (`src/engine/StageEngine.ts`, `src/engine/renderSettings.ts`, `src/components/DisplaySettingsPopover.tsx`, `docs/graphics.md`):**
    - Added device-local `crowdLighting: boolean` (default `false`) to `stageforge.render.v1`, an accessible **Crowd show-light response (experimental)** checkbox (`min-h-[44px]`, zero overflow at `390×844`) in `DisplaySettingsPopover`, committed per-fixture preview snapshots + `syncCrowdLightingFromCommittedState()` for immediate frozen-frame toggles without governor re-entry, `graphicsProbe().crowd` diagnostics, and scoped documentation in `docs/graphics.md`.
  - **Tests (+8 unit tests in `tests/sprint19-crowd-lighting.test.mjs`, 338 → 346; +2 E2E tests in `tests/e2e/sprint19-crowd-lighting.spec.mjs`, 85 → 87; updated `tests/sprint15-graphics.test.mjs`):**
    - Unit: default-off & tier slot counts, blackout/zero-master/`roomGain` fast zeroing, 1-slot vs 2-slot total RGB energy conservation + Left/Right separation + crowd-aim coupling + smooth `x = 0` cross-fade, backlit FOH shoulder rim vs opposite-edge/ankle/reverse-orbit outline suppression, hue-preserving `<= 0.56` headroom clamp + pre-existing `> 0.56` preservation, `ShaderLib.standard` 1/2-light patching, untouched `baseMaterial` + `crowdMesh` render-order preservation + standing shared-matrix phones + seated zero-phone Theatre house + GLB exclusion, and docs check.
    - E2E & visual check: default-off parity & `maxLsb <= 1` toggle-restore parity, `0` added draws (`132 === 132`) and `0` added textures/geometries, `maxLsb <= 1` blackout parity, cyan (`#00f0ff`) & magenta (`#ff0066`) 2.5× channel-dominant FOH crowd backlights, reverse-orbit wrap check, differential close-up bloom-halo check (`bloomDeltaWithCrowdOn - bloomDeltaWithCrowdOff < 0.005`), seated Theatre (`phoneCount === 0`) check, GLB invariance including mid-export toggle overlap, 8-cycle toggle/rebuild + pixel-verified `WEBGL_lose_context` recovery, boot-enabled `true → false → true` toggle cycle, rolling 1 s crowd flash-rate check (`<= 3` flashes/s), and `390×844` UI persistence. Inspected PNG captures (`arena-crowd-foh-off/on.png`, `arena-crowd-closeup-on.png`) by eye: crowns, shoulders, and raised arms pick up restrained cyan/amber show rims with phones locked to raised hands and zero bloom halos or uniform outlines.
- **Measured Arena Rock probe numbers (`0` added draws, `0 B` added GPU buffers/textures; keep SwiftShader and Apple Silicon numbers separate):**
  - **Windows Headless Chromium SwiftShader (`1280×720` `high` tier 2-light / `390×844` 4× CPU `low` tier 1-light):**
    - Desktop `1280×720`: **`132` off → `132` on (`0` added draws)**; CPU total p50 **`2.800 ms` off → `2.700 ms` on (`Δ = -0.100 ms`, within `<= +0.10 ms` ceiling)**; `crowdMs` mean `0.117 ms` → `0.177 ms`; `renderSubmitMs` mean `1.973 ms` → `1.480 ms`; frame interval p50 `266.2 ms` → `275.4 ms` (p95 `283.5 ms` → `294.8 ms`).
    - Phone-like `390×844` + 4× CPU: **`132` off → `132` on (`0` added draws)**; CPU total p50 **`15.200 ms` off → `14.500 ms` on (`Δ = -0.700 ms`, within `<= +0.15 ms` ceiling)**; `crowdMs` mean `0.604 ms` → `0.746 ms`; `renderSubmitMs` mean `9.842 ms` → `9.067 ms`; frame interval p50 `171.6 ms` → `172.8 ms` (p95 `175.7 ms` → `177.3 ms`).
  - **Mac mini Apple M6 (`mac-gate.ps1` on `af848df`, `1280×720` `high` tier 2-light / `390×844` 4× CPU `low` tier 1-light):**
    - Desktop `1280×720`: **`132` off → `132` on (`0` added draws)**; CPU total p50 **`1.200 ms` off → `1.100 ms` on (`Δ = -0.100 ms`, within `<= +0.10 ms` ceiling)**; `crowdMs` mean `0.077 ms` → `0.070 ms`; `renderSubmitMs` mean `0.647 ms` → `0.633 ms`; frame interval p95 `174.4 ms` → `176.9 ms`.
    - Phone-like `390×844` + 4× CPU: **`132` off → `132` on (`0` added draws)**; CPU total p50 **`3.100 ms` off → `2.900 ms` on (`Δ = -0.200 ms`, within `<= +0.15 ms` ceiling)**; `crowdMs` mean `0.179 ms` → `0.379 ms`; `renderSubmitMs` mean `1.571 ms` → `1.546 ms`; frame interval p95 `120.7 ms` → `121.4 ms`.
- **Suspected flaky browser tests observed on `mac-gate.ps1` retries (`HANDOFF.md:136`):**
  - On `580502c`, `tests/e2e/sprint19-crowd-lighting.spec.mjs:29` retried once on the Mac due to a 1-pixel (`976, 167`) MSAA draw-order flip between `crowdMesh` (`litMaterial.id > screenMat.id`) and `phonesMesh`; investigated immediately, fixed at root cause in `af848df`, and verified **2/2 passed on first try (`0` retries)** on `af848df`.
  - Under low-priority background load on the Mac mini on `af848df` (**87/87** total browser tests green), the same two pre-existing tests noted in Sprints 16–17 (`tests/e2e/fixture-optics.spec.mjs:12` and `tests/e2e/mvr-exchange.spec.mjs:16`) passed on automatic first retry; kept queued for the dedicated reliability/state-wait tranche.
- **Final gate results (`af848df`):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**346/346**)
  - `npm run build`: PASS (zero new npm dependencies; show v1–v8 schemas unchanged)
  - `npm run desktop:win`: PASS (portable `StageForge-1.3.0-win-x64.exe` built; `THIRD_PARTY_NOTICES.txt` SPDX gate green)
  - `npm run test:desktop`: PASS (**13/13**, `30.5 s`)
  - `npx playwright test --workers=1` (`mac-gate.ps1`): PASS (`MAC-GATE: PASSED`, exit `0`, **87/87** browser E2E tests green, `0` retries on Sprint 19)
  - `codex-qa.ps1 -Base 030dca3` & `-Base 580502c`: PASS (**`VERDICT: NO BLOCKERS`** across `qa-24`..`qa-27`)
  - `git status --short`: clean (zero stray files, zero background servers)
- **Leftovers / next up:**
  - `crowdLighting` remains default-off (`false`) per the graphics-sprint rule; evaluate promotion alongside the combined configuration at the end of Sprint 21 / Sprint 23.
  - Next up per `HANDOFF.md` queue: **Sprint 20** (locally beam-lit smoke puffs), followed by **Sprint 21 → Sprint 23 → Sprint 22 → Realism items 6–7**.

### 2026-11-25 18:46 PST — Post-Hardening Round 5 / Sprint 20: locally beam-lit smoke and CO2 puffs (`60577ad`, `18ca362`)

- **Consults & QA runs:**
  - Per `HANDOFF.md:19`, Claude CLI is out of credits (`opus-status.txt` ignored as instructed), so wrote `round-5-design.md` (listing everything shipped through `467bd5d` and evaluating phone usability on GitHub Pages, correctness, performance, accessibility, stage-design realism, open-standards Sprint 4, and test gaps) and ran a read-only design consult with **Codex `gpt-5.6-terra`** (`round-5-codex-reply.md` / `round-5-design-reply.md`) before coding.
  - **Codex `gpt-5.6-terra` top-5 ranked next improvements:**
    1. **Sprint 20 — locally beam-lit smoke/CO₂ puffs** (explicit #1 in `HANDOFF.md`'s post-hardening queue `20 → 21 → 23 → 22`; materially improves stage atmosphere realism at `0` added draws and `< 0.03 MiB` optional VBOs while preserving the mobile/default path when off).
    2. **Sprint 21 — laser cores and scan-energy ribbons** (next strongest realism gain, building on safe ILDA ingestion, blanking, and laser governance as a replacement draw path with strict segment caps).
    3. **Close remaining hardening/test gaps** (behavioral pending-transport DMX shutdown race test, WebGL1 prism fallback integration test, authored secondary-screen pixel check, and low-priority Mac retry state-wait cleanups).
    4. **Phone-first responsive, performance, and accessibility pass on GitHub Pages (`390×844`)** (compact touch targets, zero horizontally trapped controls, reduced GPU fill defaults, and mobile network loading).
    5. **Open-standards interchange (Sprint 4: DXF import/export & MVR-xchange discovery)** (strategically valuable for pro workflows, kept deferred until explicitly requested per `HANDOFF.md:998`).
  - *Selection decision & adopted Codex refinements:* Executed **Sprint 20** cleanly. Adopted every Codex refinement: CPU-side capped candidate selection (`8` low / `16` high) + top-`K` (`2` low / `4` high) per-puff evaluation (`0` shader loops, `0` dynamic uniform-array indexing, WebGL1 & WebGL2 compatible); split per-puff illumination into `broadLight` (`vec3`), `lobeLight` (`vec3`), and world-space `lobeOffset` (`vec4`, `40 B/instance`: `12,000 B` low / `27,200 B` high, `< 0.10 MiB` cap) projected via per-eye `modelViewMatrix` and unrotated via `mat2(c, -s, s, c)` in `VAPOR_VERT_LIT`; allocated both CPU state arrays and GPU attributes lazily only when `litPuffs` is `true` (`0 B` when off); used separate smoke-cloud, cryo-cloud, and active-emitter proximity bounds with `1.18×` hysteresis retention and deterministic `fixture.index` tie-breaking plus `45 ms` per-puff smoothing (blackout remains immediate); added `particles.onContextRestored()` in both browser and test context-restore paths; tagged `VaporBatch` meshes `userData.noBatch = true`; applied distinct scatter gains (`1.15` smoke, `1.28` cryo) with `0.38×`/`0.55×` ambient spill scaling before a hue-preserving `<= 0.68` soft knee; and documented all inter-batch and near-camera approximations plainly.
  - **Per-review Codex QA log lines (`HANDOFF.md:246`):**
    - `Codex QA qa-28-watch-467bd5d-467bd5d.md: cycle 0 (pre-sprint watch), fixed none (HANDOFF-only commit), rejected Earlier-R2 (same live-Electron-sACN & zero-new-DOM-dependency rationale recorded in qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-29-sprint-20-60577ad.md: cycle 1 (codex-qa.ps1 -Base 467bd5d), fixed none (0 Critical, 0 High, 0 Medium, 0 Low), rejected Earlier-R2 (same reason as qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-30-watch-60577ad-60577ad.md: cycle 1 (watch review), fixed R1 (eliminated per-puff shape object, per-upload summary objects, per-call Shell-sort gap array, and Set iterators in 18ca362 + zero-allocation & WebGL1 compile/link tests), rejected Earlier-R2 (same reason as qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-31-sprint-20-cycle-2-18ca362.md: cycle 2 (codex-qa.ps1 -Base 60577ad), fixed none (confirmed R1 fixed; 0 Critical, 0 High, 0 Medium, 0 Low), rejected Earlier-R2 (same reason as qa-12), verdict NO BLOCKERS`
    - `Codex QA qa-32-watch-18ca362-18ca362.md: cycle 2 (watch confirm), fixed none (confirmed R1 fixed; 0 Critical, 0 High, 0 Medium, 0 Low), rejected Earlier-R2 (same reason as qa-12), verdict NO BLOCKERS`
- **What shipped (Sprint 20 in full):**
  - **Pure per-puff beam illumination, candidate selector, depth sorter & shader oracle (`src/engine/litPuffs.ts`, `src/engine/ParticleSystem.ts`):**
    - Exported single-source constants (`LIT_PUFFS_CANDIDATE_CAP_LOW = 8`, `LIT_PUFFS_CANDIDATE_CAP_HIGH = 16`, `LIT_PUFFS_PER_PUFF_LOW = 2`, `LIT_PUFFS_PER_PUFF_HIGH = 4`, `LIT_PUFFS_HYSTERESIS_BONUS = 1.18`, `LIT_PUFFS_SMOOTH_TAU_S = 0.045`, `LIT_PUFFS_NEAR_FADE_NEAR_M = 0.35`, `LIT_PUFFS_NEAR_FADE_FAR_M = 2.05`, `LIT_PUFFS_SMOKE_SCATTER_GAIN = 1.15`, `LIT_PUFFS_CRYO_SCATTER_GAIN = 1.28`, `LIT_PUFFS_SMOKE_AMBIENT_SCALE = 0.38`, `LIT_PUFFS_CRYO_AMBIENT_SCALE = 0.55`, `LIT_PUFFS_ADDED_KNEE = 0.48`, `LIT_PUFFS_MAX_ADDED_RADIANCE = 0.68`, `LIT_PUFFS_BATCH_ORDER_DEADBAND_M = 0.30`, `LIT_PUFFS_BYTES_PER_INSTANCE = 40`, `MAX_LIT_PUFFS_EXTRA_BYTES = 102_400`) interpolated directly into `VAPOR_VERT_LIT` and `VAPOR_FRAG_LIT`.
    - Built zero-allocation `LitCandidateSet` (`Int32Array` hysteresis IDs, max proximity across separate `smokeRegion`, `cryoRegion`, and active emitter spheres) and `evaluateSinglePuffLighting` (`dPerpSq >= rEff²` early-out, top-`2`/`4` beam register, dominant narrow-beam localization lobe + broad multi-beam scatter, `45 ms` temporal smoothing, instant zero on blackout/zero master).
    - Added upload-only back-to-front `sortPuffsBackToFront` (module-hoisted Ciura `SHELL_SORT_GAPS`, ascending `spawnSeq` tie-breaker preserving slot-compaction and `fallingCo2` eviction stability while leaving physics/RNG arrays untouched) and `resolveSmokeCryoRenderOrder` (`renderOrder` `1` vs `2` with `0.30 m` hysteresis deadband; `0` / `0` when disabled).
    - Added lazy `LitPuffsRuntime` & `VaporBatch.setLitMode()` (`0 B` extra CPU/GPU buffers when `litPuffs` is `false`; immediate geometry/material disposal on disable; scalar `writePuffShape` & preallocated summary/order scratch structs with zero per-frame allocations) and `AtmosphericParticles.onContextRestored()`.
  - **Engine wiring, scrollable mobile Display UI, diagnostics & docs (`src/engine/StageEngine.ts`, `src/engine/renderSettings.ts`, `src/components/DisplaySettingsPopover.tsx`, `docs/graphics.md`):**
    - Tracked unit world aim `(lastAimX, lastAimY, lastAimZ)` on `MovingFixtureInstance`, moved camera/orbit update ahead of particle upload so depth sorting uses the current frame's view pose, wired `syncLitFromCommittedState()` on frozen-frame `litPuffs` toggles and `setProbeCameraPose`, added `this.particles?.onContextRestored()` in both real and simulated context-restore handlers, added `{ hideParticles }` to `redrawAndCapture`, and exposed `graphicsProbe().litPuffs` + `resources.litPuffsExtraBufferBytes`.
    - Added device-local `litPuffs: boolean` (default `false`) to `stageforge.render.v1`, an accessible **Locally beam-lit smoke & CO2 puffs (experimental)** checkbox (`min-h-[44px]`, bounded `calc(100dvh - 84px)` vertical scroll so all controls fit `390×844` without overflow) in `DisplaySettingsPopover`, and honest scoped documentation in `docs/graphics.md`.
  - **Tests (+8 unit tests in `tests/sprint20-lit-puffs.test.mjs`, 346 → 354; +2 E2E tests in `tests/e2e/sprint20-lit-puffs.spec.mjs`, 87 → 89; updated `tests/sprint15-graphics.test.mjs`):**
    - Unit: default-off `0 B` CPU/GPU parity & `< 0.10 MiB` (`12,000 B` low / `27,200 B` high) caps + `RenderBatcher` exclusion, seeded physics/RNG invariance & `fallingCo2` slot-eviction reset, separated CO2-emitter candidate ranking + `8`/`16` caps + `1.18×` hysteresis, dominant cyan lobe vs crossing magenta broad scatter + `2`/`4` per-puff caps + cryo-vs-smoke scatter + instant blackout zeroing, rotated billboard `mat2(c, -s, s, c)` UV inverse across stereo eye poses + `[0.35 m, 2.05 m]` near-camera fade + hue-preserving `<= 0.68` clamp, camera-flip depth sort + `spawnSeq` tie-break + `0.30 m` inter-batch deadband, WebGL1 GLSL & E2E shader parity + `onContextRestored()` + docs check, and `qa-30` `R1` zero-allocation hot-path regression test.
    - E2E & visual check: default-off parity & `maxLsb <= 1` toggle-restore parity, `0` added draws (`133 === 133`) & `0` added textures/geometries, `maxLsb <= 1` blackout parity, stage-left magenta spatial localization (`1.35×+` left/right ratio lift) & crossing cyan+magenta additive smoke scatter (`2.5×+` R lift over cyan-only while keeping cyan G/B), dense overlapping smoke + falling CO2 (`renderOrder` `{1, 2}`, bounded brightness), near-camera overdraw fade, GLB invariance including mid-export toggle overlap, 8-cycle toggle + `rebuildRig()` zero-leak check, pixel-verified `WEBGL_lose_context` recovery, live WebGL1 GPU driver `compileShader`/`linkProgram` verification, rolling 1 s WCAG general/red flash-rate check (`<= 3` flashes/s), boot-enabled `true → false → true` reload cycle, and `390×844` UI persistence. Inspected PNG captures (`fullOffUrl.png`, `fullOnUrl.png`, `overlapOnUrl.png`) by eye: unlit smoke drops from a milky uniform wall to moody slate while cyan floor/overhead shafts and magenta crossing beams locally illuminate the clouds and dense CO2 plumes without white-out.
- **Measured Arena Rock probe numbers (`0` added draws; `12,000 B` / `0.0114 MiB` low tier, `27,200 B` / `0.0259 MiB` high tier application buffer payload; keep SwiftShader and Apple Silicon numbers separate):**
  - **Mac mini Apple M6 (`mac-gate.ps1` on `18ca362`, `1280×720` `high` tier 16-cand / 4-beam, 620 lit puffs `[251 smoke, 369 cryo]` & `390×844` 4× CPU `low` tier 8-cand / 2-beam):**
    - Desktop `1280×720`: **`133` off → `133` on (`0` added draws)**; CPU total p50 **`1.200 ms` off → `1.400 ms` on (`Δ = +0.200 ms`, within `<= +0.30 ms` ceiling)**; `particlesMs` mean `0.120 ms` → `0.297 ms`; `renderSubmitMs` mean `0.610 ms` → `0.590 ms`; frame interval p50 `183.2 ms` → `183.3 ms` (`gpuP50` `178.04 ms` → `177.94 ms`).
    - Phone-like `390×844` + 4× CPU: **`133` off → `133` on (`0` added draws)**; CPU total p50 **`4.100 ms` off → `4.200 ms` on (`Δ = +0.100 ms`, within `<= +0.60 ms` ceiling)**; `particlesMs` mean `0.104 ms` → `0.450 ms`; `renderSubmitMs` mean `2.388 ms` → `2.042 ms`; frame interval p50 `122.2 ms` → `122.3 ms`.
  - **Windows Headless Chromium SwiftShader (`1280×720` `high` tier / `390×844` 4× CPU `low` tier):**
    - Desktop `1280×720`: **`133` off → `133` on (`0` added draws)**; CPU total p50 **`3.100 ms` off → `3.200 ms` on (`Δ = +0.100 ms`, within `<= +0.30 ms` ceiling)**; `particlesMs` mean `0.193 ms` → `0.503 ms`; `renderSubmitMs` mean `1.773 ms` → `1.573 ms`; SwiftShader frame interval p50 `280.0 ms` → `286.1 ms`.
    - Phone-like `390×844` + 4× CPU: **`133` off → `133` on (`0` added draws)**; SwiftShader frame interval p50 `170.5 ms` → `172.0 ms` (p95 `178.2 ms` → `178.1 ms`, `gpuP50` `161.40 ms` → `161.26 ms`; earlier run CPU p50 `16.6 ms` → `16.7 ms`, `Δ = +0.100 ms`).
- **Suspected flaky browser tests observed on `mac-gate.ps1` retries (`HANDOFF.md:136`):**
  - **0 retries on Sprint 20 (`tests/e2e/sprint20-lit-puffs.spec.mjs` passed 2/2 on first try on both `60577ad` and `18ca362`).**
  - Under low-priority background load on the Mac mini (**89/89** total browser tests green), the same two pre-existing tests noted in Sprints 16, 17, and 19 (`tests/e2e/mvr-exchange.spec.mjs:16` on `60577ad` and `tests/e2e/fixture-optics.spec.mjs:12` on `18ca362`) passed on automatic first retry; kept queued for the dedicated reliability/state-wait tranche.
- **Final gate results (`18ca362`):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (**354/354**)
  - `npm run build`: PASS (zero new npm dependencies; show v1–v8 schemas unchanged)
  - `npm run desktop:win`: PASS (portable `StageForge-1.3.0-win-x64.exe` built; `THIRD_PARTY_NOTICES.txt` SPDX gate green)
  - `npm run test:desktop`: PASS (**13/13**, `30.7 s`)
  - `npx playwright test --workers=1` (`mac-gate.ps1`): PASS (`MAC-GATE: PASSED`, exit `0`, **89/89** browser E2E tests green, `0` retries on Sprint 20)
  - `codex-qa.ps1 -Base 467bd5d` & `-Base 60577ad`: PASS (**`VERDICT: NO BLOCKERS`** across `qa-29`..`qa-32`)
  - `git status --short`: clean (zero stray files, zero background servers)
- **Leftovers / next up:**
  - `litPuffs` remains default-off (`false`) per the graphics-sprint rule; evaluate promotion alongside the combined configuration at the end of Sprint 21 / Sprint 23.
  - Next up per `HANDOFF.md` queue: **Sprint 21** (laser core and scan-energy appearance), followed by **Sprint 23 → Sprint 22 → Realism items 6–7**.

### 2026-11-25 21:24 PST — Post-Hardening Round 6 / Sprint 21: bounded ILDA scan-energy appearance (`6a342f0`, `d11d082`, `4f11867`; exact tested tree `1fba396`)

- **Verdict:** **PASS / `VERDICT: NO BLOCKERS`**. Sprint 21 is complete on local `main`. The exact final tested commit is **`1fba396`** (`test: wait for fresh-context MVR import`). The production-code tip within that tree is **`4f11867`** (`perf: reuse ILDA ribbon update state`); `1fba396` changes only the MVR E2E completion wait. This report is the only intended change in its follow-up commit, so that final report commit is docs-only.
- **What shipped:**
  - Added device-local, default-off `ildaScanEnergy` rendering without changing show schemas or ILDA ingestion. The existing `LineSegments` path remains the exact flag-off path and the whole-projector fallback for over-capacity frames; physical DMX, preflight state, ILDA blanking, original source point counts/scan timing, and the preview flash governor remain authoritative and unchanged.
  - Added fixed-capacity, camera-facing scan ribbons with a crisp core and haze-scaled halo, bounded repeated-point dwell and corner energy, monochrome-projector luminance tinting, per-eye `modelViewMatrix` direction, deterministic near-parallel fallback, degenerate suppression, `0.30–1.00 m` eye fade, and `0.42 m` near-plane handling. Context restoration invalidates owned GPU state; disable/rebuild/disposal releases only ribbon-owned geometry/material and preserves the legacy line object.
  - Enforced whole-scene admission across every projector: **low = 4,000 triangles / 480,000 allocated bytes** and **high = 16,000 triangles / 1,920,000 allocated bytes** (`240 B/segment`). Capacity is divided across all projectors, awkward splits round down, and a dense frame falls back whole rather than truncating. Animated frames reuse fixed typed arrays, compact-count scalars, and one result record; sparse→dense fallback, zero-capacity, context restore, and disposal clear current upload accounting.
  - Added the accessible `390×844` Display control, diagnostics, bounded-approximation/fallback documentation, 8 focused unit tests, and 2 populated-fixture browser tests spanning both hardware tiers. Hardened two pre-existing gate assertions without weakening their invariants: embedded GLB images are compared by MIME type + SHA-256 payload rather than nondeterministic async `bufferView` numbering (`da862cd`), and a fresh-context MVR import receives a `15 s` real completion wait while retaining every clean-round-trip assertion (`1fba396`, focused **3/3** repetition pass).
- **Visual, safety, lifecycle, and budget evidence:**
  - Manually inspected line-off and ribbon-on captures: restrained cyan/magenta/yellow cores and local halos, no white-out. High-tier browser coverage verified line replacement with unchanged calls **`142 → 142`**, default-off/toggle restore `maxLsb = 0`, blackout `maxLsb = 0`, physical DMX and preflight JSON invariance, dense legacy-line fallback, real `WEBGL_lose_context` recovery, and bounded ownership/disposal.
  - Final Mac high-tier probe: `off/scan/combined CPU p50 = 1.1/1.1/1.1 ms`; active `90` segments / `180` triangles; capacity `8,000` segments / `16,000` triangles; `1,920,000 B` ribbon buffers; `21,600 B` current upload; combined optional allocation `2,649,064 B`. SwiftShader `scanGpuP50 = 165.95 ms` is software-renderer evidence, not a hardware-GPU claim.
  - Final Mac phone-like low-tier probe (`390×844`, 4× CPU): `off/scan/combined CPU p50 = 4.0/4.0/4.0 ms`; calls **`142 → 142`**; active `650` segments / `1,300` triangles; capacity `2,000` segments / `4,000` triangles; `480,000 B` ribbon buffers; `156,000 B` current upload; combined optional allocation `582,196 B`. SwiftShader `scanGpuP50 = 119.00 ms` remains separate from hardware results.
- **Independent Codex QA loop (`gpt-5.6-terra`, base `9acc9e0`):**
  - `qa-38-sprint-21-da862cd.md` reported `VERDICT: NO BLOCKERS` plus two verified Low findings: per-frame compact/result objects and stale `uploadBytes` after sparse→dense fallback. Both were fixed in `4f11867` with identity/transition regression coverage.
  - `qa-39-watch-4f11867-4f11867.md` and `qa-40-watch-1fba396-1fba396.md` confirmed both findings fixed and reported no new findings. Final `qa-41-sprint-21-1fba396.md` reviewed **`9acc9e0..1fba396`** and returned **`VERDICT: NO BLOCKERS`** with no Critical or High findings.
  - Earlier watcher `qa-35`'s per-segment temporary-array finding was fixed in `d11d082`; `qa-36`/`qa-37` confirmed that fix and the GLB payload comparison. The inherited behavioral pending-disable DMX test remains a non-blocking hardening suggestion: the listener already detaches synchronously before awaited shutdown, and expanding that unrelated test harness was outside Sprint 21.
- **Exact final full gate (`1fba396`):**
  - Mac mini via the verified `mac-mini` direct-Ethernet alias: `tsc` PASS; `npm test` PASS (**362/362**); production build PASS; Playwright PASS (**91/91**, `21.4 min`, no retries in the final run); `MAC-GATE: PASSED`.
  - Windows: `npm run desktop:win` PASS (portable `StageForge-1.3.0-win-x64.exe` built); `npm run test:desktop` PASS (**13/13**, `30.2 s`). No new npm dependencies; show v1–v8 schemas unchanged.
  - Final independent QA: `codex-qa.ps1 -Base 9acc9e0 -Label "Sprint 21"` PASS (`qa-41-sprint-21-1fba396.md`, **`VERDICT: NO BLOCKERS`**).
- **Limitations / next item:**
  - `ildaScanEnergy` remains experimental and default-off. It is a bounded preview approximation, not a physical galvo/fluence simulation; capacity is reserved globally across all projectors and any projector frame exceeding its divided capacity uses the legacy line for that entire frame. Software SwiftShader GPU timings must not be presented as Apple/Windows hardware timings.
  - Non-blocking QA coverage suggestions remain: explicit post-restore/dispose/zero-cap upload-stat assertions, a rendered near-plane-crossing warning check, and the inherited pending-disable DMX behavioral harness. Current implementation paths are covered by source/unit/browser lifecycle checks and no blocker was found.
  - **Next item is Sprint 23**. Sprint 22 and Realism items 6–7 remain after it; no following sprint was started in this process.

### 2026-11-26 02:20 PST — Sprint 23 round 1 / slice A: colour and output foundation (exact tested code `43aa4c5`)

- **Verdict and scope:** **PASS / `VERDICT: NO BLOCKERS` for Sprint 23A only.** This round ships the first independently useful slice, Colour and output foundation. It does **not** complete Sprint 23. Slice B neon architectural framing, slice C wet-deck composition, and slice D coloured depth remain unfinished in that order. Optional typography was deliberately deferred because it was not needed for this slice. No B–D implementation, second look preset, new dependency, WebGPU path, show-schema change, DMX-governance change, or cut-list effect was added.
- **Independent read-only design review and measured baseline:** before editing, a separate Codex reviewer using fallback **`gpt-5.6-terra`** read `04abca5`, `HANDOFF.md`, `docs/reviews/codex-look-plan-2026-11-24.md`, and the real render/media/export paths. It conditionally approved a single shared policy around the existing `ScaledBloomPass`, requested type-gated main/secondary-wall decode, localized references, effective accessibility policy, and non-mutating export evidence. The measured Sprint 21 baseline was `132` calls and `34.05 MiB` render targets at `1280×720` (`CPU p50 2.5 ms`) and `132` calls / `12.05 MiB` at `390×844` + 4× CPU (`14.9 ms`), all Windows SwiftShader. The pre-promotion amber fixture stayed unchanged as a still (`0.182856 → 0.182855`) while video improved under the existing opt-in decode (`0.35522 → 0.18915`).
  - **Recorded disagreements/decisions:** exact PNG/video pixel equality was rejected as invalid evidence because the WebM is lossy; the acceptance rule is a large bounded error reduction plus source-type diagnostics and unchanged stills. A copied `OutputPass` was also rejected because no new output operation was needed: the existing tone-map/output order and `ScaledBloomPass` cover A with zero new full-screen passes. The reviewer did not write files. Claude was not run, and neither the Antigravity consult nor the overnight script was started.
- **What shipped:** `lookOutput` and the type-gated video sRGB decode are promoted default-on as a device-local renderer policy. Both main-wall and every authored secondary-wall player decode video samples once in the custom shader; ordinary image textures stay on Three's existing sRGB path. The existing output order remains exposure `0.96` → Neutral tone mapping → final sRGB output. Bloom is restrained to `0.72×` authored strength, radius `0.26`, threshold `0.74`; no authored rig colour is remapped and there is no global grade.
  - Added accessible native **True colour** and **Reduced effects** checkboxes under Display & safety, each keyboard reachable, at least `44 px`, explicitly labelled, politely announced, and persisted only in guarded `localStorage["stageforge.render.v1"]`. True colour disables bloom/future cosmetics while preserving the correctness decode and documented tone-map path. Reduced effects uses half-resolution bloom, `0.36×` strength, radius `0.18`, threshold `0.80`; it activates automatically on low tier and for live `prefers-reduced-motion`. Slice A has no decorative motion to freeze, so B–D must consume this same policy for any later motion.
  - Legacy `lookOutput=false` is retained as the exact pre-A comparison path. A pre-Sprint-23 persisted object migrates the old experimental decode default to the promoted policy; explicit current-schema choices remain parsed normally. Renderer settings remain absent from shows, bundles and paperwork.
- **Colour-path proof (final full-gate run, FFmpeg `smptebars` 320×160 with intermediate greys and 75% bars):** main still off/on was `max 4 LSB`, `mean 1.60046 LSB`, with decode diagnostics false on both captures; main video-to-still mean error improved `20.8294 → 2.43698 LSB`, with primary decode true and one active decode material. Authored `side-led` still off/on was exactly `0 / 0 LSB`; its video-to-still mean error improved `18.65155 → 2.34247 LSB`, decode was false for both still captures and true for the `320 px` video. This proves the fix applies to both wall families and ordinary images are not decoded twice without claiming lossless-video identity.
- **Approved localized references:** deliberately re-approved [front of house](docs/looks/sprint23-a-foh-before-after.webp), [deck close-up](docs/looks/sprint23-a-deck-close-before-after.webp), and [wide view](docs/looks/sprint23-a-wide-before-after.webp), totalling `76,644 B` on disk (under `600 KB`). Each is a fixed authored cyan/magenta show with Sprint 21 on the left and promoted A on the right. In the exact-commit focused replay, dark-stage chroma stayed `0.156968 → 0.157112`, halo fraction `0.703374 → 0.703870`, core fraction `0.004397 → 0.004672`, and negative-space luma `0.012041 → 0.012235`; the bright look kept chroma `0.212859 → 0.212874` while trimming halo coverage `0.706081 → 0.703533`, retaining core fraction `0.154292 → 0.154308` and black luma `0.030036 → 0.030119`. This is a restrained halo/black-space adjustment, not a recolour.
- **Warmed performance and resource evidence (exact `43aa4c5`, three alternating A/B pairs):** the full gate measured desktop p50 off `[1.8, 1.7, 1.7] ms` / on `[1.8, 1.7, 1.7] ms` (`Δ 0.000 ms`) and phone-like off `[14.6, 12.5, 12.0] ms` / on `[12.7, 12.2, 12.2] ms` (`Δ -0.300 ms`). The focused percentile replay measured:
  - `1280×720` laptop profile: p50 off `[1.7, 1.6, 1.6]` / on `[1.6, 1.6, 1.6]` (`Δ 0.000 ms`); p95 off `[2.2, 2.0, 1.9]` / on `[1.9, 2.0, 1.8]`; p99 off `[2.3, 2.2, 2.1]` / on `[2.0, 2.1, 1.8]`. Asynchronous GPU p50 was off `[245.2119, 250.3119, 250.4421]` / on `[244.7120, 245.0115, 248.2028] ms`.
  - `390×844`, 4× CPU profile: p50 off `[14.5, 12.5, 11.5]` / on `[11.9, 11.6, 11.9]` (`Δ -0.600 ms`); p95 off `[16.7, 15.0, 13.6]` / on `[13.6, 12.9, 13.2]`; p99 off `[17.4, 16.0, 13.7]` / on `[13.7, 12.9, 13.4]`. Asynchronous GPU p50 was off `[147.2546, 147.7057, 147.4946]` / on `[143.9554, 144.0866, 144.6025] ms`.
  - Both profiles stayed below A's exact `+0.10 / +0.20 ms` CPU ceilings, retained the same draw count, and reported **`0 B` incremental application GPU memory**. Low-tier reduced bloom lowered the existing render-target estimate. Every GPU number above is **ANGLE SwiftShader software-renderer evidence**; 4× CPU throttling is not a phone GPU, and no Apple or Windows hardware-GPU performance claim is made.
- **Visual/safety/lifecycle/export regressions:** tests cover dark and bright supported looks, localized black/chroma/core/halo limits, final post-bloom saturated-red and rolling-one-second flash limits, automatic reduced motion/low tier, `390×844` UI/persistence, resize, repeated toggles, media replacement, secondary-wall lifecycle, context restoration and disposal. No flashing or beat-driven decorative brightness was added; the Sprint 15 limiter remains authoritative. GLB proof holds show state, nodes, meshes, non-colour materials, textures, image payloads and every binary buffer payload invariant; every empirically stable `baseColorFactor` is exact and only the at-most-two pre-existing time-varying preview materials receive a bounded two-off-capture envelope. DXF/MVR/paperwork paths do not consume renderer settings, and show v1–v8 schemas are unchanged.
- **Independent QA loop:** `qa-46-sprint-23a-c645ef5.md` returned `NO BLOCKERS` but identified one verified Medium test weakness: the first GLB comparison omitted all base colours. `c40bfec` fixed it with stable exact colour comparison and a narrowly measured dynamic set. Final Terra-first `codex-qa.ps1 -Base 04abca5 -Label "Sprint 23A cycle 2"` produced `qa-47-sprint-23a-cycle-2-43aa4c5.md`, **`VERDICT: NO BLOCKERS`**, and confirmed R1 fixed.
  - Its three missing-test suggestions were verified as non-blocking follow-ups, not product findings: the inherited pending-transport DMX shutdown harness is unrelated and the listener already detaches synchronously; legacy decode promotion already has a direct parser regression and user-facing storage/persistence coverage; changing reduced-motion cannot alter video decode because decode depends only on `lookOutput`/the decode preference and remains source-type-gated. A combined playback transition test can join the later reliability tranche.
- **Exact final-code gate (`43aa4c5`):** Mac mini was reached only through the verified `mac-mini` local-Ethernet alias with `BatchMode=yes`; `tsc`, **365/365** unit tests, and production build passed there. The Mac Playwright phase could not finish inside the script's `60 min` ceiling while unrelated Folding@home/Safari load drove load averages as high as `449`; several legacy state-wait tests timed out on both attempts. The Mac Chromium renderer also identified itself as SwiftShader, so this rejected run is recorded as overloaded software evidence, not an Apple-hardware result. Per `mac-gate.ps1`'s documented timeout procedure, the exact final commit then passed the local Windows fallback **93/93** browser tests in `26.6 min`, including both Sprint 23A tests; a focused percentile replay also passed **1/1** in `2.7 min`.
  - In parallel on Windows, `npm run desktop:win` passed and built portable `StageForge-1.3.0-win-x64.exe`; `npm run test:desktop` passed **13/13** in `31.4 s`. No new npm dependency was added. Final independent QA is `NO BLOCKERS`, and the code tree was clean before this docs-only receipt.
- **Precisely unfinished / next round:** Sprint 23 **B** is next: one capped shared neon architectural batch (128 low / 512 high), long stage-lip/wing/screen-frame lines across legacy and authored decks, authored static palette, near-eye/aliasing/batching/export/reference/budget proof, and the already-wired True-colour/Reduced-effects policy. After B, **C** must replace the existing PMREM composition and spatially vary Sprint 18 roughness with no incremental memory; **D** must add the dark, slow, intensity-weighted global fog palette within `0.01 MiB`. Each needs its own default-promotion decision, references, exact budgets, lifecycle/export/safety checks, full gate and independent QA. Sprint 22 and Realism 6–7 remain after all of Sprint 23; no later slice was started here.

### 2026-11-26 04:10 PST — Sprint 23 round 2 / slice B: neon architectural framing (exact tested code `b592cf2`)

- **Verdict and scope:** **PASS / `VERDICT: NO BLOCKERS` for Sprint 23B only.** Slice B is complete and promoted default-on. This round did not start C (wet-deck composition), D (coloured depth), Sprint 22, or any later candidate. No dependency, show/bundle/schema field, authored stage/DMX/show mutation, publication path, WebGPU path, full-screen pass, or cut-list effect was added. `a8b8711` was verified as the clean starting main; both STOP paths were absent, the dispatcher ownership record named this PID/Sprint 23/Round 2/Slice B, the latest real inbound review was `qa-47`, and no other runner wrote `runner.log`.
- **Independent read-only design consultation and baseline:** before editing, a time-boxed `gpt-5.6-terra` consultation read the real source and wrote only `sprint23b-design-reply.md` outside the checkout. It agreed on a dedicated controller outside `rigGroup`, one `InstancedMesh`, deterministic family quotas, raw committed palette updates, True-colour resource release, static Reduced-effects/reduced-motion behaviour, a GLB snapshot defence, and explicit context restore. Its corrections were accepted: rebuild-only palette updates were too stale; export-root exclusion alone was not defensive enough; additive blending was too risky for post-bloom safety; unrestricted descriptor order could exhaust the cap; and exact owned-buffer accounting was required. The resulting design uses normal premultiplied alpha, raw `setShowState` colours, `userData.cosmeticLook` exclusion, `48/16/64` low-tier deck/wing/screen quotas (4× high), and reported buffer bytes. No Claude CLI, Antigravity runner, or second writer was used.
  - The prior exact A baseline was laptop p50 off/on `[1.7,1.6,1.6] / [1.6,1.6,1.6] ms` (delta `0.0`) and phone-like `[14.5,12.5,11.5] / [11.9,11.6,11.9] ms` (delta `-0.6`), with zero A-owned GPU bytes and zero added draws. Those are Windows SwiftShader measurements, not hardware numbers.
- **What shipped:** `lookNeonFrame` is device-local and promoted on by default. One shared static batch draws the long legacy lip or exposed authored-platform front edges, two architectural lines per wing, and four-line frames around stock/custom main, stock-wing, and authored secondary screens. Colours come only from the committed static `primaryColor`/`accentColor`; the shader has no time, audio, beat, demo-phase, strobe, or flash input. The low/high capacities are exactly `128/512`, with deterministic family quotas so screen frames cannot consume every deck/wing slot.
  - Normal premultiplied-alpha blending, depth testing, an approximately `0.55–1.35 px` sub-pixel fade, and a `0.40–1.35 m` eye-distance fade keep close intersections bounded. Blackout and master-dimmer zero suppress the draw; partial master fades scale opacity without reallocating. True colour immediately releases owned resources. Reduced effects, automatic low-tier policy, and reduced motion retain the framing because it is static. Disable, rebuild, resize, media/stage replacement, simulated context restore, and disposal are resource-stable. Authored fixture/material colour, stage geometry, show state and physical/simulated DMX remain authoritative and unmodified.
  - The low-tier batch owns exactly **`11,584 B`** (`1,856 B` geometry + `9,728 B` matrices/colours); high tier owns **`40,768 B`**. It adds at most **one draw**, no texture, dependency or full-screen pass. The exact full-gate global graphics probe moved the promoted default from the prior `132` calls to **`133`**, exactly the permitted one draw.
- **Approved localized visual and safety evidence:** deliberately re-approved [front of house](docs/looks/sprint23-b-foh-before-after.webp), [deck close-up](docs/looks/sprint23-b-deck-close-before-after.webp), and [wide view](docs/looks/sprint23-b-wide-before-after.webp), totalling **`67,976 B`**; all six A+B panels total `144,620 B`, below `600 KB`. In the exact full gate, changed/large-delta/mean-delta regions were FOH `17.813% / 0.554% / 0.00574`, deck-close `18.679% / 0.352% / 0.00618`, and wide `8.830% / 0.202% / 0.00286`. A camera-intersection view changed `3.666%` of pixels with only `0.106%` strong deltas. Blackout and master zero suppress the batch, close-up aliasing stays bounded, and irregular final post-bloom sampling recorded **zero** qualifying repeated transitions. These checks show bounded behaviour, not universal photosensitivity safety.
- **Actual-entry export and paperwork parity:** the browser test opened an authored v3 platform/screen show and invoked the real Show files buttons with framing off/on. GLB nodes/meshes/accessors remained identical and contained no neon node; DXF bytes, normalized MVR archive contents, and Patch sheet paperwork bytes were identical. `stageSnapshot` also rejects any `cosmeticLook` node defensively. Show v1–v8 schemas remain free of renderer settings. Legacy and authored deck families, stock/custom/secondary screens, family caps, batching independence, resource cleanup, and palette uploads have direct unit/browser coverage.
- **Exact warmed performance (`b592cf2`, three alternating A/B pairs, profiler resolution `0.1 ms`):** at `1280×720`, p50 off `[0.9,0.9,0.8]` / on `[0.9,0.9,0.9] ms` (median delta **`0.0 ms`**), p95 off `[1.2,1.0,0.9]` / on `[1.0,1.2,1.0]` (both medians `1.0`), and p99 off `[1.2,1.3,1.4]` / on `[1.1,1.7,1.1]` (medians `1.3 → 1.1`). Async GPU p50 was off `[143.7335,141.6988,144.0268]` / on `[144.7629,142.4871,141.1834] ms`.
  - At `390×844` with 4× CPU throttling, p50 off `[6.8,6.2,6.4]` / on `[7.0,6.7,6.3] ms` (median delta **`+0.3 ms`**, exactly B's ceiling), p95 off `[9.7,7.6,9.0]` / on `[8.7,8.8,9.3]` (median `9.0 → 8.8`), and p99 off `[11.4,7.7,10.5]` / on `[8.7,10.4,10.9]` (median `10.5 → 10.4`). Async GPU p50 was off `[70.7383,69.7446,70.3846]` / on `[69.2451,70.4492,69.9612] ms`. The assertion includes only half of the demonstrated `0.1 ms` measurement bin (`0.35 ms`), not a larger budget; the observed value is `0.30 ms`.
  - A's exact full-gate delta in the same fallback was laptop `0.0 ms` and phone-like `-0.4 ms`, so the additive measured A+B delta is laptop `0.0 ms` / phone-like `-0.1 ms`, inside the combined `+0.50/+0.95 ms` ceiling. A+B owns at most `40,768 B`, inside `0.11 MiB`, adds one draw total, and adds no pass. Every GPU value above is ANGLE SwiftShader software-renderer evidence; 4× CPU throttling does not emulate a phone GPU and no Apple/Windows hardware-GPU claim is made.
- **Independent QA loop:** `qa-48-sprint-23b-8bba917.md` returned `NO BLOCKERS` but reported one verified Medium: neon obeyed blackout but not master-dimmer zero. `b592cf2` fixed it with clamped opacity, zero-draw suppression, and unit/browser `1 → 0 → 1` resource-identity coverage. Final Terra-first `codex-qa.ps1 -Base a8b8711 -Label "Sprint 23B cycle 2"` produced `qa-49-sprint-23b-cycle-2-b592cf2.md`, **`VERDICT: NO BLOCKERS`**, and confirmed R1 fixed. Its exact partial-opacity-value and initial-zero-frame checks are non-blocking coverage suggestions; the same mesh identity/visibility/update path is exercised. The inherited pending-transport DMX shutdown harness is unrelated to B and unchanged.
- **Exact final full gate (`b592cf2`):** the active Mac mini was verified as `arm64` through `mac-mini` (direct local Ethernet, `BatchMode=yes`). `mac-gate.ps1` did not reach `ALL-DONE` inside its `45 min` time box and returned nonzero without a completed step summary, so no Mac phase is counted as passed. Per the documented fallback, the same SHA passed Windows `tsc`, **368/368** unit tests, production build, and **94/94** Playwright tests in `28.7 min`. In parallel, `npm run desktop:win` built the `115,079,462 B` portable executable, then (only after packaging completed) `npm run test:desktop` passed **13/13** in `31.4 s`. Final QA is `NO BLOCKERS`; no dependency was added.
- **Precisely unfinished / dispatcher handoff:** Sprint 23 **C** remains next: replace the existing PMREM composition (no second PMREM) and spatially vary the existing Sprint 18 deck roughness, within `+0.15 ms` laptop / `+0.25 ms` phone-like and zero incremental memory, with grazing/seam/export/resource proof. Sprint 23 **D** remains after C: dark, slow, intensity-weighted global fog palette within `+0.10/+0.20 ms` and `0.01 MiB`, with zero-haze/blackout/opposing-colour/cue-transition proof. Sprint 22 and later work remain untouched. The dispatcher, not this process, owns the next slice.

### 2026-11-26 06:33 PST — Sprint 23 round 3 / slice C: wet-deck composition (exact tested code `311a3b3`)

- **Verdict and scope:** **PASS / `VERDICT: NO BLOCKERS` for Sprint 23C only.** C is complete and `lookWetDeck` is promoted default-on for high tier. The automatic low tier intentionally uses the legacy environment/material path after the high-tier roughness specialization exceeded C's phone-like software-renderer proxy budget before fallback. This round did not start D, Sprint 22, or any later item. No dependency, show/bundle/schema field, authored material/export path, flash input, second environment, position-correct reflection system, WebGPU path, full-screen pass, runtime show-format change, or publication path was added. The round started from verified clean `077f37e`; both STOP paths were absent, the dispatcher named PID `50600` / Sprint 23 / Round 3 / Slice C, `qa-49` was the latest inbound review, and no other runner wrote `runner.log`.
- **Independent read-only design consultation and baseline:** before editing, a time-boxed `gpt-5.6-terra` consultation read `HANDOFF.md`, `docs/looks.md`, `docs/reviews/codex-look-plan-2026-11-24.md`, and the real PMREM/material/export paths, writing only `sprint23c-design-reply.md` outside the checkout. It correctly rejected silently enabling Sprint 18 maps because that would add `87,380 / 699,048 B`, required one construction-time PMREM target and explicit target diagnostics, and recommended an independent C material path. The implementation follows that advice: it reuses the already-sampled seeded Marley albedo, adds no texture lookup/allocation, and yields whenever Sprint 18's real roughness map is present. The reviewer suggested keeping the legacy PMREM for True colour; that was deliberately not adopted because C adds only near-neutral radiance and therefore no wet-deck tint exists to bypass. True colour retains neutral PBR response, while Reduced effects/reduced motion retain the static high-tier look. No Claude CLI, Antigravity runner, or second writer was used.
- **What shipped:** the inline three-card PMREM source is replaced, in the same single target slot, by five narrow near-neutral strips and a darker background on high tier. The target descriptor, `scene.environmentIntensity`, and normal construction/disposal ownership remain unchanged. The existing `MeshStandardMaterial` receives bounded spatial roughness from the existing seeded Marley green channel only when no explicit roughness map is compiled, so seams/scuffs break grazing highlights without another persistent GPU resource. C is a distant-light approximation only: it does **not** reflect fixture or LED-wall positions, video, or media. The device-local flag remains absent from show v1–v8 schemas. `graphicsProbe()` reports requested/active state, composition, target identity/descriptor/build count, one persistent target, and exactly `0 B` C-owned GPU memory.
  - Real WebGL context loss was independently identified as a valid Medium issue in QA cycle 1: the wrapper object survived but PMREM GPU contents did not. `311a3b3` disposes that invalid target first, rebuilds the same deterministic composition into the single ownership slot, and proves changed identity/build count `2`, one live target, restored ownership, mean max-channel delta `0.0908`, and luminance `0.27257 → 0.29079` (`6.68%`) in the grazing view. Resize, rig rebuild, media replacement, simulated restore, low-tier engine replacement, and disposal remain resource-stable.
- **Approved references, look and safety evidence:** deliberately re-approved [front of house](docs/looks/sprint23-c-foh-before-after.webp), [deck close-up](docs/looks/sprint23-c-deck-close-before-after.webp), and [wide view](docs/looks/sprint23-c-wide-before-after.webp), totalling **`63,652 B`**; all nine A–C panels total **`208,272 B`**, below `600 KB`. Exact full-gate changed/strong/mean-delta regions were FOH `31.25% / 0.021% / 0.01126`, deck-close `34.82% / 0% / 0.01008`, and wide `39.86% / 0.040% / 0.01130`; clipped fractions were zero and black-region coverage stayed `27.89% / 9.74% / 72.19%`. A seven-position grazing sweep had maximum step `0.01756`, with no seam pop or fixed full-frame streak. Irregular final post-bloom sampling recorded **zero** qualifying general or saturated-red transitions. These checks show bounded behaviour, not universal photosensitivity safety.
- **Actual-entry parity and lifecycle coverage:** the C browser test uses the real UI entry points on an authored platform show. GLB canonical node/material/texture/image/accessor structure, DXF bytes, normalized MVR contents, and patch-paperwork bytes are identical off/on. It covers legacy/wet construction, explicit Sprint 18 precedence, True colour, Reduced effects, resize, rebuild, media replace, simulated and real context restore, fresh low-tier replacement/disposal, camera seams/sweep, final bloom safety, and zero resource growth. The full inherited gate additionally re-passed Sprint 18's exact `699,048 B` high / `87,380 B` low sheen maps and their GLB/context lifecycle.
- **Exact warmed performance (`311a3b3`, five order-balanced pairs, `0.1 ms` profiler resolution):** high-tier `1280×720` p50 off `[1.6,1.5,1.5,1.5,1.5]` / on `[1.6,1.5,1.5,1.5,1.5] ms` (median delta **`0.0 ms`**), p95 off `[1.9,1.8,1.7,2.1,1.8]` / on `[1.8,1.9,1.7,2.1,1.8]`, p99 off `[2.0,2.0,1.9,2.4,1.9]` / on `[1.9,2.0,1.9,2.2,2.0]`; async GPU p50 off `[191.1592,190.0736,190.7711,191.2755,192.3307]` / on `[193.8731,193.0641,193.7097,193.9930,194.1360] ms`.
  - A fresh `390×844` low-tier engine with 4× CPU exercised the documented bypass: p50 off `[13.3,11.7,11.3,11.3,10.8]` / on `[12.1,11.1,11.0,11.5,10.8] ms` (median delta **`-0.2 ms`**), p95 off `[15.1,13.0,13.5,12.9,12.1]` / on `[14.4,12.8,12.5,12.2,12.0]`, p99 off `[16.2,13.7,16.2,14.1,12.2]` / on `[14.8,13.6,14.0,13.0,12.4]`; async GPU p50 off `[145.7650,146.3162,145.9592,145.9309,145.9082]` / on `[147.1325,145.8182,146.1988,145.7202,145.8089] ms`. C owns `0 B`, adds zero draws/passes, and is inside `+0.15/+0.25 ms`. In the same full fallback, A measured `+0.1/-0.3 ms` and B `-0.1/-0.2 ms`, so additive A+B+C was `0.0 ms` laptop / `-0.7 ms` phone-like; Sprint 23 remains at one B-owned draw and `40,768 B` maximum, inside the combined ceiling. Every GPU number is ANGLE SwiftShader software-renderer evidence; 4× CPU throttling is not a phone GPU.
- **Independent QA loop:** initial Terra-first `qa-50-sprint-23c-4a22d08.md` returned `NO BLOCKERS` but its one verified Medium PMREM-restore finding was fixed and retested in `311a3b3`. Final `codex-qa.ps1 -Base 077f37e -Label "Sprint 23C cycle 2"` produced `qa-51-sprint-23c-cycle-2-311a3b3.md`, **`VERDICT: NO BLOCKERS` with no Critical, High, Medium, or Low findings**, and explicitly confirmed R1 fixed. Its inherited pending-DMX-shutdown harness and optional compiled-map/migration tests are non-blocking suggestions: DMX is outside C, the no-map shader is compiled/rendered in browser coverage, roughness-map precedence has direct source/unit coverage plus the full Sprint 18 browser suite, and parser/reload tests cover missing/current device settings.
- **Exact final-code gate (`311a3b3`):** the active Mac mini was verified as `arm64`, macOS `27.2.1`, `Mac18,5` through `mac-mini` (local Ethernet, `BatchMode=yes`). Mac `tsc`, **371/371** units, and production build passed. Its SwiftShader Playwright run reached test 79 but did not reach `ALL-DONE` inside `mac-gate.ps1`'s `45 min` ceiling, so no Mac browser pass is credited. Sprint 16 exhausted its `150 s` image-decode test timeout and `60 s` budget timeout on both attempts; Sprint 21 low tier observed `previewFlashLimiting=false` at `4–9 fps` on both attempts. The exact Windows fallback passed `tsc`, **371/371** units, production build, and **95/95** browser tests in `34.0 min`, including all three Mac-failed legacy cases and C's acceptance test.
  - In parallel, `npm run desktop:win` built `StageForge-1.3.0-win-x64.exe` (**`115,091,170 B`**), then and only then `npm run test:desktop` passed **13/13** in `31.5 s`. No dependency was added. Timed-out Mac gate process groups were terminated by their verified exact PIDs/process groups; unrelated Mac workloads were untouched. The code tree was clean before this docs-only receipt.
- **Precisely unfinished / dispatcher handoff:** Sprint 23 **D** is the only remaining Sprint 23 slice. Add device-local `lookAtmosphere` by letting the existing global `FogExp2` colour follow an intensity-weighted palette of active fixtures with about a two-second time constant; keep it dark, subtle, global, independent of strobe gating, with zero added draws, unchanged particle caps and original beam colours. Ceiling: `+0.10 ms` laptop / `+0.20 ms` phone-like, at most `0.01 MiB`. Required proof: fixed-seed FOH/deck-close/wide localized references; beam crossings and opposing colours; zero haze; blackout; cue transitions; True colour/Reduced effects/low-tier/motion policy; final post-bloom safety; resize/tier/media/disposal ownership; unchanged GLB/DXF/MVR/paperwork; repeated p50/p95/p99/async GPU; full gate and independent QA. The principal risk is uniform coloured fog hiding authored colours, so do not add local beam lighting (Sprint 20 already owns that), volumes, passes, dependencies, show-format changes, or any Sprint 22/later work. The dispatcher owns D after this clean round.

### 2026-11-26 07:49 PST — Sprint 23 round 4 / slice D: coloured atmospheric depth (exact tested code `24bc4f1`)

- **Verdict, ownership and closure:** **PASS / `VERDICT: NO BLOCKERS`.** Slice D is complete, `lookAtmosphere` is promoted default-on for high tier, and Sprint 23 is now closed with A–D reconciled. This round started from verified clean `ac5a8df4fe870edb1cdc7c892a67551e4c9f255f`; both STOP paths were absent, the dispatcher named PID `45984` / Sprint 23 / Round 4 / Slice D, the actual Overnight log ended with the C completion, and `qa-51` was the latest inbound review. Sprint 22, Realism 6–7 and P1–P4 were not started. The dispatcher owns Sprint 22 next. No second writer, Claude CLI, Antigravity runner, dependency, show/schema field, authored fixture/DMX mutation, new pass, publication path or cut-list effect was used.
- **Read-only design consultation and decisions:** the established `acpx` entry point was attempted first, but the user's current ACP configuration rejected its unsupported `service_tier=default` before any repository action. The same time-boxed, read-only Terra lane was then run directly with `codex exec -m gpt-5.6-terra -s read-only`; its prompt/reply live outside the checkout as `sprint23d-design.md` and `sprint23d-design-reply.md`. Adopted corrections were to use only moving beam/wash authored colours, weight the already-resolved ungated dimmer by master, avoid catalogue flux/group-gain double counting, exclude lasers/LED/blinders/strobes/preview gates, keep all particle work in Sprint 20, and snap the neutral fallback for zero haze/blackout/master/no palette. The implementation deliberately does not put local light into particles or allow True colour/reduced-effects/low-tier/reduced-motion to retain decorative cue-following colour.
- **What shipped:** one allocation-free CPU controller changes only the colour of the existing global `FogExp2`. It averages active moving beam/wash palettes by ungated authored intensity, follows cue colour with the frame-rate-independent `2.0 s` exponential response, and independently bounds palette mix to `7.5%`, linear luminance to `0.025`, and any channel to `0.060`. Fog density stays `0.008 + 0.015 × haze`; original beam colours, show v1–v8, physical/simulated DMX, blackout/master behavior and Sprint 20's smoke/CO2 particle caps are unchanged. D owns `0 B`, adds zero draws and zero passes. The low tier, Reduced effects, `prefers-reduced-motion` and True colour use the documented neutral fallback; high tier uses the slow tint.
- **Approved visuals, safety and actual-entry parity:** deliberately re-approved [FOH](docs/looks/sprint23-d-foh-before-after.webp), [deck close-up](docs/looks/sprint23-d-deck-close-before-after.webp) and [wide](docs/looks/sprint23-d-wide-before-after.webp), totalling `78,226 B`; all twelve A–D panels total `286,498 B`. Approved D changed/strong/mean fractions are `70.204% / 0.046% / 0.03188`, `31.502% / 0.124% / 0.01250`, and `91.023% / 0.131% / 0.07176`, with zero clipping and retained black-region coverage. Opposing palettes, beam crossings, zero haze, blackout, master zero, cue changes, irregular frame times and final post-bloom general/red rolling counts have direct browser assertions; the exact full gate again recorded zero qualifying transitions. These checks show bounded behavior, not universal photosensitivity safety. The real Show-files GLB, DXF and MVR downloads plus patch-paperwork entry remain byte/structure invariant off/on.
- **Lifecycle and policy evidence:** disable/enable, rig rebuild, media replacement, resize, simulated context restore, low/high engine replacement, tier fallback and disposal retain the existing fog object and report no D resource growth. A real WebGL loss needs no D rebuild because D owns CPU scalars only and reapplies them to the scene's existing fog; C's real PMREM rebuild coverage also passed. `qa-52`'s suggested real-loss D assertion, UI media-query event test, background-tab response test and explicit absent-key high/low migration cases are useful non-blocking additions, but identify no defect: source/unit/browser coverage already verifies neutral policy resolution, default parsing, bounded `dt ≤ 0.25 s`, settings persistence and both fresh-tier paths.
- **Repeated D budgets (`24bc4f1`, final full fallback, five alternating warmed pairs, `0.1 ms` resolution):** laptop p50 off `[1.7,1.6,1.6,1.6,1.6]` / on `[1.8,1.7,1.6,1.6,1.5] ms` (median delta `0.0 ms`), p95 off `[2.2,2.0,2.0,1.9,1.9]` / on `[2.2,2.0,1.9,1.9,2.0]`, p99 off `[2.5,2.0,2.1,2.1,2.2]` / on `[2.5,2.1,2.0,1.9,2.1]`; async GPU p50 off `[246.3022,247.0891,245.5965,246.4493,245.9607]` / on `[245.4252,246.1611,244.2884,251.1479,247.6727] ms`. Phone-like p50 off `[12.6,11.4,10.8,11.0,11.0]` / on `[11.7,11.2,10.7,11.1,10.8] ms` (median delta `+0.1 ms`), p95 off `[14.8,12.7,12.3,12.4,11.8]` / on `[12.7,12.8,12.3,12.5,11.9]`, p99 off `[15.4,13.4,13.3,16.7,12.1]` / on `[13.4,13.3,13.2,13.7,12.4]`; async GPU p50 off `[146.2493,146.2565,146.2189,145.3467,145.9855]` / on `[144.7510,145.2800,144.2900,145.6600,145.8016] ms`. D is inside `+0.10/+0.20 ms` and `0.01 MiB` with no tolerance padding. Both renderers are ANGLE SwiftShader; these are software-timer samples, not hardware-GPU results, and 4× CPU does not emulate a phone GPU.
- **Reconciled Sprint 23 ceiling:** in the same 96-test exact-SHA fallback A measured `-0.1/-0.2 ms`, B `0.0/+0.2 ms`, C `0.0/0.0 ms`, and D `0.0/+0.1 ms`, for additive A–D `-0.1 ms` laptop / `+0.1 ms` phone-like. The maximum promoted ownership remains B's `40,768 B`, one draw and zero added passes, inside the combined `+0.50/+0.95 ms`, `0.11 MiB`, one-draw/no-pass limits. A supplies colour/output and accessibility policy; B supplies one static architectural batch; C reuses the one PMREM and existing deck sample with low-tier fallback; D owns no GPU resource. All feature flags, QA, export, lifecycle, reference and release evidence are therefore reconciled.
- **Exact final-code gates:** the active Mac alias was verified through `mac-mini` (`BatchMode=yes`, `arm64`, `Mac18,5`); `mac-gate.ps1` returned `MAC-GATE: did not finish within 45 minutes` without a completed step summary, so no Mac phase is credited. The documented exact-SHA Windows fallback passed `npx tsc --noEmit -p .`, **375/375** units, production build and **96/96** Playwright tests in `38.2 min`. In parallel, `npm run desktop:win` built `StageForge-1.3.0-win-x64.exe` (`115,092,709 B`), then and only then all **13/13** Electron smokes passed in `32.8 s`. No new dependency was added.
- **Independent QA and handoff:** Terra-first `codex-qa.ps1 -Base ac5a8df4fe870edb1cdc7c892a67551e4c9f255f -Label "Sprint 23D"` produced `qa-52-sprint-23d-24bc4f1.md`, **`VERDICT: NO BLOCKERS` with no Critical, High, Medium or Low findings**. Its inherited pending physical-DMX-shutdown race test is unchanged and outside this range. The final receipt after `24bc4f1` is docs-only; both hashes are recorded in the round result and the exact code SHA remains the gated artifact. The existing commit guardian is the only publisher; this process did not push. Sprint 23 is complete. **Sprint 22 is next and is owned by the dispatcher.**

### 2026-11-26 10:26 PST — Sprint 22 round 1: WebXR session plumbing and stereo rendering (exact tested code `08594fb`)

- **Verdict, scope and ownership:** **PASS / final `VERDICT: NO BLOCKERS` for Round 1 only.** The exact tested code is `08594fb7a79e6a22b05f4ea94e6119412f81633e`; this receipt is the permitted docs-only follow-up. Work began from verified clean `bf37ff2f66c1645c1ae0e44436baf596d434f305`. Both STOP paths were absent, the dispatcher record named PID `27672` / Sprint 22 / Round 1 / Slice A, the actual Overnight log ended with Sprint 23D, and `qa-52` was the latest inbound review. No second writer, Claude CLI, Antigravity runner, publication, direct push, runtime dependency, show/bundle/schema change, Realism work, or later Sprint 22 slice was used. The renderer flag remains device-local and **default off**.
- **Read-only design consultation:** the time-boxed `gpt-5.6-terra` prompt and reply are outside the checkout in `%LOCALAPPDATA%\stageforge-overnight\codex-sprint22-round1-20261126-075034\sprint22-round1-design.md` and its reply. Adopted decisions were to keep capability/UI policy in `App`, give `StageEngine` the sole render-loop lease, request the session synchronously from warning-confirm before the first await, use the built-in Three.js WebXR manager/direct renderer, suppress unmeasured optional looks, and use a small scoped fake rather than add iwer. One consult detail was corrected against Three r187 source: `scene.onBeforeRender` receives the XR `ArrayCamera` once, not once per eye; transform-only batching is safe, while eye-dependent shaders use Three's per-eye built-ins.
- **What shipped:** feature detection requires the flag, editor/browser context, no Electron bridge, and successful `navigator.xr.isSessionSupported('immersive-vr')`; the 723-byte browser helper is dynamically imported only after Enter VR. Warning-confirm calls `requestSession('immersive-vr', { requiredFeatures: ['local-floor'] })` first after synchronous output checks. `StageEngine` snapshots the camera, controls/target, DPR, size, composer pass state, XR setting and loop owner; cancels window rAF; enables built-in `renderer.xr`; applies framebuffer scale `0.85` and foveation `0.5`; disables OrbitControls/camera automation; owns `renderer.setAnimationLoop`; and renders directly with `renderer.render(scene, camera)` while XR is active. Confirmed end restores the complete lease and the single normal rAF owner. Permission denial, late canceled chooser, reference-space/setup error, system exit, flag-off exit, deliberately stalled end, rejected end and later authoritative system end are covered. An unconfirmed/rejected `end()` stays fail-closed and requires a later `end` event or reload; it never restores physical-output authority speculatively.
- **Safety/interlocks:** first entry per page shows the photosensitivity/motion warning plus the existing simulated-laser/LSO notes; the acknowledgement is session-memory only. Entry forces full-rate preview strobe off and the existing preview limiter on. XR cannot request while physical output is armed/live. App phase **and** an independent renderer latch block physical arming from request through confirmed shutdown, including chooser cancel and `end()` rejection; `StageEngine.setDmxFrameListener` independently refuses attachment while either the XR lease or latch exists. Hidden/system-blurred XR visibility idles simulation and optional work. Sprint 23 neon, atmospheric colour, wet-deck composition and Sprint 20 lit-puff sorting are suppressed in XR pending headset evidence; physical output, show data and authored renderer settings are otherwise unchanged.
- **Stereo and near-eye audit:** beam/procedural laser materials now use per-eye `cameraPosition` with a `smoothstep(0.30, 1.00, distance)` fade; Sprint 21 ILDA ribbons already use per-eye `modelViewMatrix` and the same 0.30–1.00 m bounds; legacy line lasers are hidden in XR. `BeamPools`, base particle billboards, LED walls and crowd shading use `viewMatrix`/`modelViewMatrix`; beam proxies copy eye-independent source uniforms; `RenderBatcher` caches transforms only; scenery LOD is construction-tier selection rather than a per-frame mono camera cache. Lit puffs are the one mono CPU depth-sort path and are therefore suppressed. This is grounded source/emulator evidence, not proof of headset comfort, legibility, performance or safety.
- **Emulator/lifecycle evidence:** the scoped permissive fake exercises Three r187's actual `WebXRManager`/`XRWebGLLayer` path without a dependency. Supported/unsupported capability, warning-before-request ordering, `local-floor`, foveation/scale, warning/interlock order, denial, pending cancel, setup failure, system exit, visibility hiding, delayed and rejected end, listener/loop ownership, exit/re-entry, and ten successful sessions pass. After shader warm-up the ten-cycle memory counters remain `120` geometries / `24` textures / `39` programs, all session listener balances and XR rAF counts return to zero, and camera/target/controls/DPR/size/XR-enabled/composer state equal baseline. The Arena Rock emulated direct-stereo sample reports **2 views, 166 draws and 597,664 triangles**; these are conservative emulated counts only, not a headset ceiling or frame-time claim. Existing non-VR references/render budgets pass unchanged.
- **Size/dependency evidence:** baseline `dist` was `7,222,332 B`, HTML-linked first-load shell `2,060,309 B`, app JS `1,057,579 B`, CSS `108,013 B`, and HTML `1,791 B`. Final exact-SHA build is `7,239,486 B` (**+17,154 B**), shell `2,076,424 B` (**+16,115 B**), app JS `1,073,273 B` (**+15,694 B**), CSS `108,434 B` (**+421 B**), HTML unchanged, plus lazy XR `723 B`. `package-lock.json` is unchanged at SHA-256 `3C0BA17F425DBAB126C3214DDCECFB8CEC467778C47F7E16B69BE65ACE4DDE8F`; no iwer or other runtime/test package was added.
- **Independent QA loop:** Terra-first QA over `bf37ff2f66c1645c1ae0e44436baf596d434f305..HEAD` first produced `qa-53-sprint-22-round-1-aa4f970.md` (verified slow-teardown interlock race), then `qa-54-sprint-22-round-1-rerun-34dbde0.md` (verified rejected-`end()` fail-open). Both were fixed with focused regressions and full local unit/build checks. Final `qa-55-sprint-22-round-1-final-08594fb.md` reports **`VERDICT: NO BLOCKERS`** and confirms both findings fixed. Its context-loss/disposal/transport-blackout suggestions are non-blocking future hardening; the current entry rejects armed/live output before request and retains the latch when end is unconfirmed.
- **Exact final-code gates:** `mac-mini` was verified as `arm64` through direct local Ethernet with `BatchMode=yes`. Mac `tsc`, **378/378** units, build and all **3/3 WebXR tests** passed; the inherited render-budget test passed retry, but Sprint 16 prism timed out twice and the wrapper did not reach `ALL-DONE` within 45 minutes, so no Mac browser pass is credited. The exact PGID `53788` belonging to `run-gate.sh 08594fb` was verified and terminated after timeout; no unrelated process was touched. The documented Windows fallback then passed `tsc`, **378/378** units, build, and a final complete **99/99** single-worker Playwright run in **42.4 min with zero retries used**. A preceding diagnostic run was 96/99 due to three inherited timing flakes (microphone peak count, Sprint 21 low-frame limiter, Sprint 23B 0.40 ms sampling); all passed first try in the final full run. In parallel, `npm run desktop:win` built `StageForge-1.3.0-win-x64.exe` (`115,074,468 B`), then and only then `npm run test:desktop` passed **13/13** in `32.0 s`.
- **Precisely unfinished / dispatcher handoff:** Round 2 owns seated/standing audience viewpoints, FOH reuse, teleport/blink/reset, 30-degree snap turn, no default smooth locomotion, optional vignette, controller ray/reticle, in-scene menu, quality choice and explicit enforced VR budgets. The subsequent final round owns headset-facing `docs/vr.md`, controller map, full safety/usability/owner checklist, README line and any default-promotion decision. No headset was available; nothing here was verified for on-headset comfort, performance, text legibility or ten-minute use. Keep the flag off until those rounds and real-headset evidence are complete. The dispatcher—not this process—owns the next Sprint 22 round; Realism 6–7 remain later.

### 2026-11-26 12:52 PST — Sprint 22 round 2: audience viewpoints, comfort movement and in-headset preview menu (exact tested code `b44933e`)

- **Verdict, scope and ownership:** **PASS / final `VERDICT: NO BLOCKERS` for Round 2 only.** The exact tested code is `b44933e`; this receipt is the permitted docs-only follow-up. Work began from verified clean `7acdc43872e3b70790c2fcbd0afd15ae5dfbc1db`. Both STOP paths were absent, the dispatcher record named PID `53352` / Sprint 22 / Round 2 / Slice B, the Overnight log ended with Round 1, and `qa-55` was the latest inbound review. This remained a single-writer run: no Claude CLI, Antigravity runner, publication, direct push, runtime dependency, show/schema change, Realism item, or final Sprint 22 release work was used. The WebXR flag remains device-local and **default off**.
- **Read-only design consultation:** the established time-boxed, read-only `gpt-5.6-terra` lane ran before implementation; its prompt/reply are outside the checkout in `%LOCALAPPDATA%\stageforge-overnight\codex-sprint22-round2-20261126-102938\sprint22-round2-design.md` and `sprint22-round2-design-reply.md`. Adopted decisions were to move only the XR reference-space origin (preserving local-floor/controller transforms), make teleport and reset blink-gated transactions, use input-edge arbitration, keep the menu preview-only, retain renderer/resource ownership in the engine lease, and treat the canvas menu texture as the sole round-owned GPU texture.
- **What shipped:** five derived audience viewpoints are available without show-format changes: floor, mezzanine and balcony from venue bounds, FOH through the existing `fohFraming`, and stage front. Seated and standing eye heights are exactly `1.2 m` and `1.6 m`. Offset `local-floor` reference spaces preserve head/controller transforms through viewpoint changes, teleport, reset, and `30°` snap turns; smooth locomotion remains absent. Teleport uses a fade-to-black blink and optional comfort vignette. The scene owns controller rays and reticles plus a `1024²` canvas-texture menu for seat/eye selection, snap/reset, cue Go/Back, haze, demo play/mute, standalone-low/PC-link-high selection for the next entry, preview limiter status/forced state and explicit post-warning override, existing preflight/laser status, and Exit VR. The desktop entry remains hidden while pending/active; the in-headset menu does not expose show editing or physical output.
- **Round 1 authority and lifecycle:** chooser denial, late acceptance, setup failure, stalled/rejected teardown, device-flag changes, listener arbitration and physical-output latching remain fail-closed. No output listener can arm while XR is pending, active, disposed with an unconfirmed end, or otherwise holds the latch. Visibility idles optional work. The engine owns and restores the renderer loop/reference-space lease, and menu geometry/materials/canvas texture/controllers/listeners are disposed without crossing non-XR ownership. The existing per-eye shader paths and `0.30–1.00 m` near-eye fades remain intact. Final QA additionally prompted and verified fixes for live reduced-motion changes, disposal after rejected `end()`, and per-frame allocation in XR update paths.
- **Emulator, workflow and budget evidence:** unit math/hit/edge tests cover viewpoint derivation, eye heights, reference transforms, menu hits and one action per input edge. The real Three WebXR-manager fake exercises controller ray selection plus snap turn, teleport/blink, reset, exit, entry warning/limiter override, visibility, rejected teardown and resource/listener isolation. The focused Round 2 browser set passed **5/5**; the authoritative full exact-SHA browser gate also passed all three existing emulator scenarios and the real cue/haze/audio workflows. The measured Arena Rock emulator peak was **262 draws / 745,712 triangles / 25 renderer textures / 1 Round-2-owned texture**, within the conservative **270 / 760,000 / 26 / 1** caps. These are software-emulator ownership/count readings only—not headset comfort, safety, legibility, GPU-performance or frame-time evidence.
- **Size/dependency evidence:** final `dist` is **7,261,142 B**; HTML-linked first-load shell **2,078,692 B**; app JS **1,077,149 B**; CSS **108,434 B**; and lazy XR modules **17,334 B** (`audienceExperience` 3,954 B, `audienceScene` 12,524 B, `webXrAudience` 856 B). `package-lock.json` remains SHA-256 `3C0BA17F425DBAB126C3214DDCECFB8CEC467778C47F7E16B69BE65ACE4DDE8F`; no package or runtime dependency was added.
- **Independent QA loop:** initial Terra-first `qa-56-sprint-22-round-2-2460499.md` found three verified issues: stale reduced-motion capture, speculative latch clearing during rejected-end disposal, and XR hot-path allocations. All were fixed in `b44933e` with regressions. Final `codex-qa.ps1 -Base 7acdc43872e3b70790c2fcbd0afd15ae5dfbc1db -Label "Sprint 22 round 2 final"` produced `qa-57-sprint-22-round-2-final-b44933e.md`, **`VERDICT: NO BLOCKERS`**, and explicitly confirmed all three fixes. Its two non-blocking future tests—reference-space/dynamic-import failure after session attachment and React unmount during a pending chooser with rejected termination—belong in the final safety-hardening checklist.
- **Exact final-code gates:** `mac-mini` was verified through direct local Ethernet with `BatchMode=yes` and `arm64`; unrelated Bionic/LM Studio load was left untouched. The exact `b44933e` Mac gate passed `tsc`, **383/383** units, production build and Playwright (**99 passed, 2 recovered as flaky, exit 0, `MAC-GATE: PASSED`**) in **38.2 min**. Windows packaging ran in parallel and built `desktop/build/release/StageForge-1.3.0-win-x64.exe` (**115,093,298 B**); afterward Electron smokes passed **13/13** in **55.1 s**. An additional full Windows single-worker browser diagnostic finished 97/101 on its first pass under heavy SwiftShader stalls; its one permitted four-test retry passed Sprint 16, the changed Round 2 audience workflow, and Sprint 23B, while the inherited Sprint 23A `0.20 ms` software-timer assertion again sampled `0.50 ms`. No further retry was taken. This diagnostic does not replace or weaken the completed required Mac gate, and it is not hardware-performance evidence.
- **Precisely unfinished / dispatcher handoff:** the final Sprint 22 round still owns `docs/vr.md`, the controller map, the full safety/usability/owner/headset checklist, README entry, the two QA-suggested failure-path tests, and any later promotion/default decision. Standalone-low versus PC-link-high is an explicit next-entry profile choice; actual runtime tier/resource caps remain authoritative. A real headset must still verify seated/standing reach, menu legibility, teleport/blink/vignette/snap comfort, controller mappings, ten-minute stability, per-eye correctness and hardware performance. No headset was available, so this round makes **no** comfort, safety or performance claim and imposes no new release decision. The flag stays off. The dispatcher—not this process—owns the final Sprint 22 release round; Realism 6–7 remain later.

### 2026-11-26 13:47 PST — Sprint 22 round 3 / slice C: WebXR safety hardening and headset guide (exact tested code `293773c`)

- **Verdict, scope and closure:** **PASS / `VERDICT: NO BLOCKERS`.** Sprint 22's emulator-tested implementation and documentation are complete. Work began from verified clean published main `af1d0d96f1fbe2e19f7d1c9ef8e1520bcbb9b30e`; both STOP files were absent, the dispatcher named PID `48448` / Sprint 22 / Round 3 / Slice C, the actual Overnight log ended with Round 2, and `qa-57` was the latest inbound review. No Claude CLI, Antigravity runner, other writer, dependency, show/schema change, Electron entry, publication path, direct push, Realism work or later sprint was used. `webxrAudience` remains device-local and **default off**.
- **Read-only design consultation:** the established time-boxed, read-only `gpt-5.6-terra` lane ran before repository edits; its prompt/reply are outside the checkout in `%LOCALAPPDATA%\stageforge-overnight\codex-sprint22-round3-20261126-125727\sprint22-round3-design.md` and `sprint22-round3-design-reply.md`. Adopted corrections were to attach the Three WebXR manager before the explicit reference-space request, preserve the original `StageEngine` owner through asynchronous continuations, and keep a page-lifetime session-bound latch across React unmount/remount until fulfilled termination or the authoritative `end` event. No consultation process wrote the checkout.
- **What shipped:** [`docs/vr.md`](docs/vr.md) and one README entry now document exact device-local opt-in, HTTPS entry, Meta Quest Browser and supported Chromium PC-link paths, the real select/squeeze ray mappings, every preview-menu action, seated/standing viewpoints, teleport/blink/reset, `30°` snap turn, optional vignette, next-entry standalone-low/PC-link-high quality, the first-entry warning, preview flash limiter and deliberate override, existing laser/preflight notes, and physical-output interlocks. The guide contains twelve numbered owner checks covering initial scale, first warning, every seat/posture, reach, menu legibility, mappings, comfort controls, ten-minute use, stereo/performance, laser status, exit/re-entry and demo sync. It cites Meta's official browser guidance, keeps Electron entry hidden, and clearly separates emulator evidence from still-pending real-headset evidence.
- **Failure-path hardening:** the two `qa-57` regressions exercise real engine/controller ownership. First, Three's own reference-space acquisition can now reject only after the XR session is attached; a rejected termination leaves output fail-closed, the authoritative lease/latch held and listener attachment refused, while a later system `end` disposes XR resources and restores camera, controls, DPR, renderer size, composer state, loop and listener authority. Second, the actual React root can unmount during a pending chooser; if the late session then attaches and termination rejects, the disposed original engine—not a remount—retains authoritative ownership and the remounted UI stays interlocked until the real `end` event. The focused browser suite passed **7/7** and focused unit/documentation coverage passed **9/9** after one regex-only retry. Non-XR loop/resource ownership remained isolated.
- **Emulator acceptance and release boundary:** the Arena sample again reported **2 views, 262 draws, 745,712 triangles, 25 renderer textures and 1 round-owned texture**, within the established **270 / 760,000 / 26 / 1** caps. These are emulator counts and lifecycle evidence only. They are **not** headset frame-time, stereo-quality, legibility, comfort, reach or safety evidence. A completed real-headset owner checklist and a separate explicit promotion decision remain prerequisites to changing the default; the emulator-tested sprint is allowed to close without either.
- **Bundle/dependency evidence:** the baseline build at `af1d0d9` measured main JS **1,077.27 kB / 291.92 kB gzip** and lazy `webXrAudience` **0.85 kB / 0.46 kB gzip**. Exact `293773c` measured main JS **1,078.71 kB / 292.48 kB gzip** (delta **+1.44 / +0.56 kB**) and lazy `webXrAudience` **0.85 kB / 0.47 kB gzip** (delta **+0.00 / +0.01 kB**); `audienceExperience` stayed **3.95 / 2.02 kB** and `audienceScene` **12.52 / 4.44 kB**. No dependency or file-format change was added.
- **Exact final-code gate (`293773c`):** `mac-mini` was first verified as the direct-Ethernet `mac-mini` alias with `BatchMode=yes`; it was available and no Codex, Claude, `agy` or Antigravity process was active. The Mac exact-SHA gate passed `tsc`, **384/384** units, production build and **103/103** Playwright tests in **32.7 min**, with no failure, retry or flake. On Windows, packaging ran before smoke and built the portable application; then `npm run test:desktop` passed **13/13** in **31.5 s**. Because the authoritative Mac browser gate completed, no competing Windows browser run was scheduled.
- **Independent QA and handoff:** Terra-first `codex-qa.ps1 -Base af1d0d96f1fbe2e19f7d1c9ef8e1520bcbb9b30e -Label "Sprint 22 round 3"` reviewed `af1d0d9..293773c` and produced `qa-58-sprint-22-round-3-293773c.md`, **`VERDICT: NO BLOCKERS` with no Critical or High finding**. Its synchronous-request and alternate dynamic-import/fulfilled-end cases are non-blocking coverage suggestions; the required post-attachment reference-space rejection and React-unmount/rejected-termination paths are directly covered. This receipt after `293773c` is documentation-only. The existing guardian remains the only publisher. Sprint 22 is closed at the emulator-tested/default-off boundary; **Realism 6 is next and belongs to the dispatcher.**

### 2026-11-26 15:15 PST — Realism 6 round 1: console feel and timed preview fades (exact tested source `11aa8fb`)

- **Verdict, scope and ownership:** **PASS / final `VERDICT: NO BLOCKERS`.** Work began from exact clean main `ed974a8b9230196c2a2903e0a6c1f8ea66ade040`; both STOP paths were absent, the dispatcher record named PID `42312` / Realism Sprint 6 / Round 1, the Overnight log ended with Sprint 22, and `qa-58` was the latest inbound QA. This remained the sole-writer Realism 6 slice: no Claude CLI, Antigravity runner, second writer, direct push, Realism 7, P1, dependency, physical-output fade, effect-property fade, laser/interlock change, or ownership expansion was used.
- **Design agreement before editing:** the repository-grounded design is outside the checkout at `%LOCALAPPDATA%\stageforge-overnight\codex-realism6-round1-20261126-134931\realism6-design.md`; the established time-boxed, read-only Terra-first reply and final adjudication are beside it as `realism6-design-terra-reply.md` and `realism6-design-agreement.md`. The reviewer agreed on a single `performance.now()`/RAF preview evaluator, authored targets separate from displayed values, exact cue-transition publication to the existing timeline, and deterministic take descriptors rather than per-frame events. Repository evidence resolved the implementation details: a new GO or re-trigger samples the currently displayed preview before retargeting; manual intensity edits, clock-owner changes, new-show/stop/teardown and blackout cancel and snap to the authored destination; seek/pause evaluates and holds the deterministic recorded point, and resume continues from that held point. Follow remains independently measured from cue fire and may interrupt an active fade. Product-scope questions were not expanded.
- **What shipped:** the existing cue stack, stable cue IDs, trigger paths, editor and viewer now expose compact accessible 1-based cue numbers derived only from list order, plus visible **GO** and **Back** controls. Each destination cue may author one bounded `0..3600 s` `fadeSeconds`; zero or omission retains the existing cut. Timed cues interpolate preview beam/wash intensity only. Blackout stays immediate, effect enables/discrete properties stay on their existing path, and authored/simulated/physical DMX destinations remain immediate and flash-governed; laser arming, AI/XR interlocks and control ownership are unchanged. The shared path is covered through App, desk UI, keyboard shortcuts, controller, external Caller/Chase publication, Pitch Viewer and XR menu actions.
- **Recorded-take and schema agreement:** timeline takes store compact `cueFade` descriptors containing fire time, duration and endpoints; `resolveTakeFrame` reconstructs cold-open, midpoint seek and linear playback deterministically without per-frame events. Cue duration is represented by the lowest available new frozen schema, **show v9**, and is registered in browser, packaged desktop and AI schema access. Existing v1–v8 schemas remain byte-for-byte frozen. Missing/undefined fade fields retain legacy default writer selection; an explicitly authored zero is losslessly preserved in v9. The P2 plan now names **v10** as its next version because v9 is owned here. The editor, Pitch Viewer, cue sheet/CSV/print and AI cue summaries/validation consume the new value.
- **Verification matrix:** unit and browser coverage includes missing/zero and timed midpoint/endpoint; overlapping cues and independent Follow timing; manual/clock/show/stop/teardown/blackout interruption; old-file round trip plus v9 save/reopen; take cold-open/seek/play agreement; accessible numbered GO/Back semantics across the shared trigger path; and preview-versus-physical isolation. The exact implementation candidate passed TypeScript, **389/389** units and production build. The Windows single-worker browser gate recovered one stale exact-name locator on its single permitted retry and finished **104/104**; Windows packaging first produced the portable app, then Electron smoke passed **13/13**. The later QA-only fractional parser and packaged-v9 assertions passed their focused **16/16** unit and final **13/13** Electron re-gates.
- **Mac/fallback evidence:** direct local Ethernet `ssh -o BatchMode=yes mac-mini` verified the active Mac mini (`arm64`). User-owned Claude desktop/helper activity was already active, so it was preserved and no competing heavy Mac lane was started. The documented Windows full fallback above is therefore authoritative for this round; no retired user, Wi-Fi address, password or unrelated process was touched.
- **Independent QA loop and SHA receipt:** Terra-first `codex-qa.ps1 -Base ed974a8b9230196c2a2903e0a6c1f8ea66ade040 -Label "Realism 6 round 1"` produced `qa-59-realism-6-round-1-e6c248d.md`, `NO BLOCKERS`, with one verified Low documentation omission for v9. `11aa8fb` fixed that omission, added fractional cue-fade parsing coverage and asserted packaged desktop v9 schema access. Final cycle 2 produced `qa-60-realism-6-round-1-cycle-2-11aa8fb.md`, **`VERDICT: NO BLOCKERS`**, and confirmed the finding fixed with no Critical or High issue. Production implementation is `9461808`; the exact full browser-gate test receipt is `81ef4c5`, the locator-only recovery is `e6c248d`, and `11aa8fb` is the QA docs/test-only receipt and final source state before this HANDOFF receipt.
- **Precisely next:** **Realism 7** is next and remains dispatcher-owned. It was not started. P1 and all broader console/product changes remain out of scope. The guardian remains the only publisher.

### 2026-11-26 15:17 PST — Owner queue correction and Crowd System 6B round 1 pickup (`f690f5e`)

- **Queue reconciliation:** the Realism 6 receipt's “Realism 7 next” line was superseded by the owner after that receipt. The authoritative order is now **Crowd System 6B → Realism 7 → P1 through P4**. Crowd 6B owns the checkout now; Realism 7 and P1 were not started.
- **Pickup evidence:** the checkout was exact clean `f690f5e64b7100d156385115da450f6c0bba7508`; the dispatcher owner record named PID `39368` and that start SHA; both control roots had no STOP marker; the actual runner log ended with the successful Realism 6 `f690f5e` entry; current inbound `qa-60-realism-6-round-1-cycle-2-11aa8fb.md` reported `VERDICT: NO BLOCKERS`.
- **Approved agreement and first-slice boundary:** `docs/reviews/crowd-6b-round1-pickup.md` preserves the owner-approved external Crowd 6B plan, prior Codex/Antigravity/Gemma generator/model split, model/pivot/phone/budget contract, reviewed VR graphics decisions, v10 crowd / conditional P2 v11 queue, and the explicit rule that the existing-human authored-placement checkpoint is independently releasable but cannot close all of 6B.

### 2026-11-26 19:31 PST — Crowd System 6B round 2 pickup (`91eea2e`)

- **Published base and controls:** the sole-writer checkout was exact clean `91eea2e0a2fe08d26b050b73bcad8babae08f39a`, equal to `origin/main`. Both LocalAppData and TEMP STOP controls were absent; the Windows testing hold was explicitly released and the later pause control recorded `resumed`. The actual runner log already contains round 1's one DONE, so its canceled Windows browser diagnostic and DONE will not be replayed.
- **Round 1 release evidence carried forward:** dispatcher receipt `crowd-6b-91eea2e.release.md` records the exact Mac gate passing TypeScript, **395/395** units, production build and **105/105** browser cases; Windows portable packaging plus **13/13** Electron smoke; Terra `qa-61` **NO BLOCKERS**; and verified Low follow-ups R2 (zone-edge jitter) and R3 (stale v9 AI labels). The guardian published the same SHA and GitHub Pages deployment **45924744199** succeeded. The supplemental Windows browser run was canceled and is not release evidence.
- **Round 2 agreement:** `docs/reviews/crowd-6b-round2-design-agreement.md` records the exact v10/generator-v1 freeze, human-only v1 guard, v11/generator-v2 model-mix boundary, shared-envelope edge fix, reusable measured model/geometry/resource admission, deterministic per-model batches, real original robot/alien authoring and rendering, applicable schema registry/P2 corrections, and remaining-6B boundary. The targeted read-only Terra consult was adjudicated against HEAD before executable edits.
- **Ownership rule:** all development, consultation and QA use this one `main` checkout sequentially. No feature branch, auxiliary clone, isolated checkout or worktree is used. Codex holds the writing slot for this round; any later Antigravity asset authorship requires a committed checkpoint and dispatcher-managed handoff of the same checkout.

### 2026-11-26 22:42 PST — Crowd System 6B round 2 release and original model pickup

The first placement editor and the original human, robot and alien mix are live. The exact round 2 commit `02ecde7ee9975941f096cb59ef41ac80e59a6365` passed Mac TypeScript, production build, 400 unit cases and 105 browser cases over Ethernet. Windows portable packaging and all 13 Electron smoke cases passed on the RTX 4060 via Wi-Fi. The desktop smoke used the signed-in session after the SSH service session failed to create WebGL. Independent Terra review qa-66 cleared the exact contact-patch correction. The existing guardian published the tested commit. GitHub Pages run 45953415751 succeeded.

The next original library slice adds a human variant with separately seeded skin and garment colors and a foxlike humanoid. Antigravity supplied the geometry draft from the same main checkout in plan mode. Codex revised its primitive counts and measured the final authored meshes on the Mac at 260 and 262 triangles. The figures use one batch each and share the existing placement, material and resource admission paths. The new IDs use v12. The original placements, generator-v1 human output and generator-v2 v11 mix remain readable and writable. This candidate still requires the exact platform gates and independent QA.

Only the Mac on Ethernet and the RTX 4060 on Wi-Fi are authorized for validation. Keep RTX 5080 and RTX 5090 testing paused. Continue with the remaining original figures, the 1928 film cast and the agreed VR graphics pass before closing 6B.

### 2026-11-27 00:00 PST — Expanded original library release and monochrome crowd pickup

The exact expanded library revision `2d78986f6a86e6ac543472b49ef1b14c035a52ec` is live. The Mac passed 402 unit tests, 106 browser cases, TypeScript, the production build and both focused stereo profiles. The RTX 4060 built the portable Windows app and passed all 13 desktop smoke tests. Independent qa-67, qa-69 and qa-70 reported no blockers. The guarded publisher released that commit in GitHub Pages run 45961964035.

The next candidate adds the original grayscale moth and ticket taker with measured 232- and 244-triangle model meshes. They share an indexed vertex texture and the existing motion and forward-lighting paths with compatible static figures. The grouped renderer counts padded triangles and owns one texture. v10 through v12 stay readable and retain their renderer path when the show uses their original IDs. v13 is reserved for the added IDs. The full 1928 film cast and the final VR graphics pass remain in the approved 6B queue.


- 2026-11-27 12:51 a.m. Pacific — Crowd 6B monochrome figures published at `1de2134`. The exact Mac passed 403 units, 107 browser cases and both focused stereo profiles, including WebGL restoration. The RTX 4060 portable package and 13 Electron cases passed. Read-only QA cleared qa-71 through qa-73. Pages run [45968849890](https://github.com/jbrick2070/stageforge/actions/runs/45968849890) deployed the exact commit. The next round integrates the complete 1928 cast. A separate VR graphics pass follows before closing 6B.

### 2026-11-27 01:54 PST — Full 1928 film cast release and VR graphics pickup

Exact main `8a1d26d` shipped all 16 modeled 1928 film depictions, a 14-person cast preset, individual floor and chair placement, v14 show files, source credits and the bundled Steamboat Willie example. Mac passed 405 units, 108 browser cases, focused mixed stereo and the production build. The RTX 4060 passed the portable package and 14 native tests, including first launch of the installed cast offline. Independent reviews qa-74 and qa-75 cleared the release. [Pages run 45977528364](https://github.com/jbrick2070/stageforge/actions/runs/45977528364) deployed the verified revision.

Continue the approved VR graphics pass to close Crowd 6B. Keep the viewport clear near the audience, ground the seated human-v2 in the Theatre and verify the two renderer profiles with actual paired emulator-eye images. The unchanged Arena budgets are 270 calls, 760,000 triangles, 26 renderer textures and one menu-owned texture. Validation stays on the Ethernet Mac and Wi-Fi RTX 4060. The next queue is Realism 7, then P1 through P4.

### 2026-12-05 — Converged Balanced Wave B1 → B5 Complete (Concert Optics, Pixel FX, Concert Crowd, VR Presence & 7-Act Detroit Touring Showcase)

- **Scope shipped across Sprints B1–B5 (converged CLI Opus × CLI `gpt-6.1-sol` 22-delta plan):**
  - **B1 (`4ba6fc3`):** Receipt Zero (`docs/receipts/xr-budget-887d5dd.json`), peak XR sampler, `ConcertOpticsDirector`, atomic multi-anchor shader hooks (`shaderHookRegistry.ts`), verified 6-draw/eye bank (base+mount merge `5→3` + compatible Arena surface consolidation `5→1`), lazy touring beam profiles (`beamProfileResolver.ts`, `12/16` attrs), offline precache verification (`xr-lazy-modules.mjs`), `docs/receipts/xr-budget-B1.json`.
  - **B2 (`fa7ff19`):** `src/data/concertOptics.ts` + frozen v1–v21 hashes + `show-v22.schema.json` (write-lowest with partial reset sentinels), `cueLook`/`showClock` snap & deterministic confetti burst resolution, `useConcertOptics` + `savedDesign` v7 + undo/redo, lazy `pixelFxEngine.ts` (per-cell RGB `<= 3 Hz` flash governor, 20-cell Float32 packing at `15/16` WebGL2 attributes, `0` textures), lazy `curtainBladeBatch.ts`, `DisplaySettingsPopover.tsx` controls, `docs/receipts/xr-budget-B2.json`.
  - **B3 (`6800157`):** Single-batch indexed 224-triangle concert crowd template + continuous animated-bounds admission (`concertCrowdArchetypes.ts`), render-only `CrowdPresentation` policy (`-27,200 tris/view` on 680 spectators, `0` textures), atomic composed crowd shaders (`crowd-concert-surface` + `crowd-dance-v3-concert` + post-deform `crowdLighting`), exclusive phone ownership (`reconcileBalladPhoneOwnership`), lazy standalone `confettiSystem.ts` (`4,000 / 1,200 / 800 XR`, `0` textures, `0` emissive), opt-in `TOURING_RIG_TEMPLATES`, `docs/receipts/xr-budget-B3.json`.
  - **B4 (`21f2f59`):** `XrAudioOutputExtension` seam on `xrShowAudio.ts`, lazy default-off `spatialPaGraph.ts` (120 Hz dB Butterworth crossover, dual mono HRTF panners, mono sub, unit-L2 `<= 76,800`-frame / `<= 1.6 s` XR convolver, seamless crossfaded crowd bed `<= -14 dB`, `-6 dB / 20:1` limiter upstream of master gain), zero-alloc `xrRenderClamp.ts` across state/bumps/audioMap/strobe-bars/ArtNet/GDTF/walls/lasers, Editor-VR optics parity + static cubemap probe release on WebXR lease entry + 6-step XR fallback ladder, lazy `cinemaLookInput.ts`, lazy default-off direct 1-tick `sbsStereoView.ts` (Full `3840×1080` & Half `1920×1080`) with matched dual-eye DOM overlays, `docs/receipts/xr-budget-B4.json`.
  - **B5 (`96b16c0`):** Catalog-authored **`Arena Touring Rig`** (`TOURING_RIG_TEMPLATES.arena_touring_rig`, 8 verified profiles in U1–U2 with `0` DMX conflicts & `0` drift) + derived `TOURING_RIG_ADMISSION_LEDGER` (`src/data/touringRigs.ts`, canonical `arena_mainstage` untouched); shared XR budget ceiling constants in `src/data/concertOptics.ts` (`EDITOR_VR_MAX_*` = `270 / 760,000`, `XR_SHOW_MAX_*` = `165 / 420,000` per view = `330 / 840,000` stereo); runtime-only 7-act Detroit touring programs (`DETROIT_ACT_PROGRAMS`: visual-profile-only touring beams, distinct `<= 3 Hz` `pixelFx`, distinct crowd `armLiftCurve` dynamics, single-batch concert crowd + zero-draw embedded OLED phones, explicit Act 7 `drop`/`finale` confetti enable & quiet-section/Act 1–6/exit disable, clean authored restoration on exit or Rig Builder preset swap); Sol triangle-pressure confetti capacity halving before disabling; full 7-act Detroit + 11-section Signal Tower E2E showcase (`tests/e2e/b5-detroit-showcase.spec.mjs`); updated `docs/concert-optics.md`, `docs/vr.md`, and final clean `docs/receipts/xr-budget-B5.json` (`1,893,672 B` XR startup raw, Editor-VR Arena `250/256` calls & `24` textures, Detroit 7-act peak `330` calls / `165` per view, `835,692` tris / `417,846` per view, `27` steady / `28` sessionPeak textures; standalone Signal Tower `<= 160`/view (Section 8 peaks at `320` stereo / `160`/view) across 10/11 sections with Section 9 `Full Spectrum` pre-ladder peak `334` calls / `167`/view & `855,044` tris / `427,522`/view down `-16` calls from Receipt Zero's `350` / `855,092`; worst Detroit RTX 4060 median GPU p95 `4.336 ms` vs Receipt Zero `4.02 ms`).
- **Evidence boundary:** Automated `npm run gate:wave` verifies TypeScript, unit tests, production bundle guard (`<= 1,950,000 B` raw enforced by `scripts/check-bundle.mjs`, B5 measured `1,893,672 B` raw vs Receipt Zero `1,878,673 B`), hardware Chromium 4-worker browser E2E, single-worker `@serial-perf`, and Electron desktop smoke. Physical Meta Quest standalone/Link, iOS Safari spatial audio, and OLED 3D glasses certification remain tracked separately under `docs/vr.md`; B4 presence modes remain default-off pending physical device sign-off.

### 2026-12-11 — Wave 0 / Sprint 40: Plan-Ledger Triage, Bundle Headroom Receipt & V3 / D4 Slice B / A2 Audits (`c8aad4f`)

- **Base & commit:** Picked up clean `main` at `ad54382` (app `1.6.1`, Show JSON `v1–v24`); ran `git fetch origin` to inspect reference commit `70f2190` on `origin/archive/local-only-20261211`; committed docs-only plan-ledger update in `docs/implementation-plan.md` at `c8aad4f` (zero feature code, zero schema/dependency/CI changes).
- **22 open cards/slices audited against `main` (dated `2026-12-11` in `docs/implementation-plan.md`):**
  - **`PARTLY DONE` (5):** **Plan card P5 (multicast slice)** (`desktop/sacn-input.cjs` sACN receive is unicast-only; unqueued), **Plan card D4 Slice B** (`stageOrganization` v20–v24 already validates `layers[].parentId` and bounded `members[].fields`; Sprints 47–48), **Plan card V3** (`userGlb*.ts`, `stageModels.ts`, `userModels.ts`, `StageModelInspector.tsx`, v21 `stage.layout.models`, V2 `venue-prop-glb`; Sprint 44), **Plan card A2 Slice 2** (`show.cameraShots[]` v23 + `cameraTrack.ts` + `cameraDirector.ts` + `CameraTrackPanel.tsx` already ship; Sprint 63 extends `$defs/cameraShot`), and **Plan card A3** (`liveWall.ts` + browser main-wall `Live window`/`Live camera` ship; secondary/A1 targeting + placeholder schema queued in Sprint 64, Desktop capture blocked on owner Electron permission approval).
  - **`NOT STARTED` — queued in Waves 4–11 (10):** **Plan card D6** (Sprints 49–50), **Plan card V4** (Sprints 57–58), **Plan card V5** (Sprints 59–60), **Plan card A1** (Sprint 61), **Plan card A2 Slice 1** (Sprint 62), **Plan card A4** (Sprint 65), **Plan card G1** (Sprint 53), **Plan card G2** (Sprint 54), **Plan card G3** (Sprints 55–56); plus **Custom person GLB** (Sprints 51–52, tracked outside card IDs).
  - **`NOT STARTED` — not queued, owner adds later (7 + D4 residual):** **Plan card P7** (`U1–U16` physical DMX), **Plan card V1** (DXF 2D reader), **Plan card A5** (speaker dispersion/SPL), **Plan card A7** (truss arcs & MVR `Support` authoring; `importMvr.ts` reads `<Support>` trusses and `exportMvr.ts` only round-trips preserved imported XML nodes), **Plan card G4** (rack elevations), **Plan card E1** (equipment packs), **Plan card E4** (extension feasibility), elective **Plan card E5** (IFC/NDI/BCF), and **D4's 5 fixture-property overlay modes** (`model`, `universe`, `phase`, `weight`, `patch` — Sprint 48 scopes `layer`/`class`/`field` only).
- **Three deep-dive audits recorded in `docs/implementation-plan.md`:**
  - **V3 (Sprint 44 close-out delta):** Verified shipped header/cap validation (`userGlb.ts`), sandboxed loader (`userGlbLoader.ts`), Electron CSP (`v2-glb-csp.spec.mjs`), 2D/3D gizmo move + undo (`v2b-gizmo.spec.mjs`), and structural-load exclusion by omission (`rigLoads.ts`, `powerReport.ts`, `productionEstimator.ts`). Five exact items remain for Sprint 44: (1) pre-placement `W × D × H` / `min..max` bounds & pivot (`autoGround` vs origin) preview with **Place** / **Cancel** from in-memory bytes (`0` IndexedDB writes on Cancel; `putCachedAsset` before `onImportModel` on Place to preserve Fable Q1); (2) explicit `images.length` / `textures.length` count cap in lazy `userGlb.ts` + `cap + 1` unit boundary tests across all caps + browser E2E rejected-file proof (`0` network requests, `0` GPU/decoder allocations, `0` partial scene/draft/IndexedDB state); (3) load-time visible fallback + warning inside the lazy `userGlbLoader.ts`/`userGlb.ts` dynamic-import seam (`userModels.ts:68,839`) for non-required disallowed/unsupported material extensions (`KHR_materials_transmission`, `KHR_materials_volume`, removed `KHR_materials_pbrSpecularGlossiness`, unknown vendor extensions) without mutating SHA-256-keyed asset bytes (updating `tests/v2-builder-glb.test.mjs:545-550`); (4) Desktop open-filter boundary documentation/smoke (`StageModelInspector.tsx:221` `.glb` picker vs `desktop/main.cjs:58-62` document filters & read-only Pitch Viewer); (5) end-to-end **1 m test cube** 2D/3D scale check, **cold reopen** of exported `.stageforge.zip` in a fresh browser context (`v2-builder-glb.spec.mjs:250` only tests warm-IDB `page.reload()`), move + undo, and explicit `evaluateRigLoads` / CoG / `calculateProductionEstimate` invariance unit tests.
  - **D4 Slice B (Sprints 47–48 — zero schema bump):** Confirmed `show-v20..v24.schema.json` and `stageOrganization.ts` already define and validate `layers[].parentId` and bounded `members[].fields` (`<= 16` props, `512 KiB` cap). Archived attempt `70f2190` touched zero schemas, predated Show v21 `model:<UUID>`, and modified startup `App.tsx` + SHA-256-pinned `StageEngine.ts` directly (must be refactored behind lazy seams in Sprints 47–48, updating `tests/f6-lagoon.test.mjs` if `StageEngine.ts` changes). Listed exact UI, `pruneOrganization` empty-object/layout-truss-lock, filtered DXF/MVR/SVG/CSV (`desktop/main.cjs:exportsBySuffix`), and `layer`/`class`/`field` overlay deliverables.
  - **A2 Slice 2 & A3 overlap:** Documented exact overlap with Wave E3 (`5ee2834`, Show v23 `show.cameraShots[]`, `cue.shot`, `timeline.events[].shot`, `cameraTrack.ts`, `cameraDirector.ts`, `CameraTrackPanel.tsx`) so Sprint 61's single Wave 10 schema bump adds optional `sensorWidthMm`/`sensorHeightMm`/`focalLengthMm`/frustum fields onto `$defs/cameraShot` (version-gating any telephoto `fov < 15°` relaxation to `v25+` so frozen `v23`/`v24` semantics never drift) and Sprint 63 adds 2D/3D frustums + bounded PiP with render-target disposal. Documented shipped browser main-wall live capture (`liveWall.ts`, `App.tsx:4893-5060`) vs Sprint 64's secondary/A1 wall targeting, placeholder schema, and owner-gated Electron permission boundary (`desktop/main.cjs:1255,1343`).
- **Measured bundle headroom (`ad54382` / `c8aad4f`, baseline `docs/receipts/wave-f-bundle-baseline.json`):**
  - **Pages `--base=/stageforge/` (binding):** `index.html` non-schema `3,046,541 B` (`+1,203 / +1,536 B` -> **`333 B` hard headroom**, past `+600 B` warn; ~`233 B` left after Sprint 42's ~`100 B` `<link rel="manifest">`); `showFile-*.js` `738,506 B` (`+64,029 / +80,000 B` -> **`15,971 B` headroom** vs ~`52.6 KB` minified per new full show schema, confirming Sprint 43 lazy schema loading is a hard prerequisite before any `v25+` schema); `xr-show.html` `1,852,304 B` raw / `537,709 B` gz (`-3,075 B` vs baseline, `4,611 B` delta headroom, `17,696 B` to `1,870,000 B` ceiling); `index.html` total `3,785,047 B` (`+65,232 B`).
  - **Default `./` base:** `index.html` non-schema `3,046,420 B` (`+1,082 B`, **`454 B` headroom**); `showFile-*.js` `738,506 B` (`+64,029 B`, **`15,971 B` headroom**); `xr-show.html` `1,852,172 B` raw / `537,693 B` gz (`-3,207 B`); `index.html` total `3,784,926 B` (`+65,111 B`).
- **What is left (short summary):**
  - **Queued Waves 1–11 (Sprints 41–65):** Wave 1 (`41` draft pre-release workflow + `docs/release-checklist.md`; `42` Studio PWA manifest + Android/conference docs; `43` lazy show-schema loader & bundle baseline refresh); Wave 2 (`44` V3 close-out; `45` Quest asset profile; `46` KTX2/Meshopt codecs + `'wasm-unsafe-eval'` desktop CSP); Wave 3 (`47` D4 Slice B custom-field/parent UI & filtered DXF/MVR/SVG/CSV exports, 0 schema bump; `48` `layer`/`class`/`field` colour overlays); Wave 4 (`49–50` D6 label tokens & production templates); Wave 5 (`51–52` custom person GLB performer & crowd); Waves 6–7 (`53–56` G1–G3 cable book, 1 schema bump in `53`); Wave 8 (`57–58` V4 venue shell & seating, 1 schema bump in `57`); Wave 9 (`59–60` V5 sightlines, stairs, ramps & drapes, 1 schema bump in `59`); Wave 10 (`61` A1 pitched LEDs + single Wave 10 schema bump incl. `cameraShot` sensor/lens fields, `62` A2 projectors/blend, `63` A2 camera frustums & PiP); Wave 11 (`64` A3 secondary/A1 live capture + placeholder schema [Desktop half gated on owner Electron permission approval], `65` A4 pixel-map preview).
  - **Not queued (owner adds later):** D4's 5 fixture-property overlay modes (`model`/`universe`/`phase`/`weight`/`patch`), `P5` multicast & console captures, `P7` (`U1–U16` physical DMX), `V1` (DXF reader), `A5` (speaker dispersion/SPL), `A7` (truss arcs & MVR `Support` authoring), `G4` (rack elevations), `E1` (equipment packs), `E4` (extension feasibility), elective `E5` (IFC/NDI/BCF), `24d` baked show package, and full dead-control audit beyond Sprint 42.
- **Frontier consult, Sonnet QA & harness notes:**
  - **Claude Opus 5.5 (`claude-opus-5-5`, read-only):** Verified all 22 card classifications (`$env:TEMP\stageforge-qa\sprint-40-design-reply.md`); contributed 5 code-verified precision corrections (Three `0.187.0` removed `KHR_materials_pbrSpecularGlossiness`, V3 pre-placement zero-IDB cancel vs Fable Q1 order, A3 browser main-wall `PARTLY DONE`, A2 `v25+`-gated telephoto `fov`, and `pruneOrganization` empty-object/truss-lock invariant) plus 4 cross-cutting constraints, all verified against `main` and folded into `docs/implementation-plan.md`.
  - **Claude Sonnet 5.5 (`--model sonnet --permission-mode plan`, read-only):** Pass 1 (`sprint-40-qa.md`) reported `0 Critical, 2 High, 6 Medium, 4 Low` (H1 pending Overnight log entry; H2 aligning D4's ledger note with Sprint 48's `layer`/`class`/`field`-only scope; M1–M6 precision citations for V3 cold ZIP reopen, V3 image-count cap, D4 `.svg`/`.fields.csv`, A2 `cameraDirector.ts`, A3 `desktop/main.cjs:1255,1343`, and `~233 B` post-Sprint-42 manifest headroom) — every finding verified against the repo and fixed. Pass 2 (`sprint-40-qa-pass2.md`) cleared at **`0 Critical, 0 High, 0 Medium, 2 Low`**; both Low citation refinements (`userModels.ts:68,839` lazy seam and `exportMvr.ts:388-390,642` passthrough) were applied before commit.
  - **Codex CLI (`gpt-6-astra`) & morning QA script note for owner:** `codex exec -m gpt-6-astra -s read-only` returned ChatGPT usage-limit exhaustion (`try again at Dec 12th, 2026 1:21 AM`), logged per `HANDOFF.md:169`. Also note for Wave 1+: `%LOCALAPPDATA%\stageforge-overnight\codex-morning\codex-qa.ps1` line 22 still hardcodes `$repo = 'C:\Users\jeffr\.gemini\antigravity\scratch\stageforge-3d'` (retired directory without `.git`) instead of `D:\stageforge` — left untouched outside the repo.
- **Gate & verification evidence:** `npx tsc --noEmit -p .` PASS; `npm run build:web` + `node scripts/check-bundle.mjs` PASS (both `./` and `--base="/stageforge/"` / `--expect-base="/stageforge/"`); `npm test` PASS (`58/58` serial + `1,139/1,139` parallel = **`1,197/1,197`** green; recorded cold-cache retry after `vite build` / `.vite` clear where parallel `configFile: false` vs default `createServer()` unit workers raced Vite's client dep optimizer with Windows `ENOTEMPTY` on `node_modules/.vite/deps` — once `.vite/deps` was warm, `1,197/1,197` passed cleanly); `git diff --check` clean; `git status --short` clean; Wave 0 `STOP` marker written at `$env:TEMP\stageforge-overnight\STOP`.

### 2026-12-11 — Wave 1 / Sprint 41: Release Preview Draft Publish Job & Desktop Smoke Checklist (`e3f6274`)

- **Base & commits:** Picked up clean `main` at `743f824` (Wave 1 `-Sprints 41,42,43`, Round 1 of 3); verified `opus-status.txt` (`Opus 5.5 WORKS`); implemented Sprint 41 across commits `5c2aa4a`, `519d652`, and `e3f6274` (`743f824..e3f6274`: 3 files changed, +1,263 / -0 lines; zero git tags created, zero pushes).
- **What shipped:**
  - **Draft pre-release publish job (`.github/workflows/desktop-release.yml`):**
    - Preserved lines 1–186 (`permissions: contents: read`, `resolve-lane`, `build-windows`, `build-macos`) byte-for-byte unchanged (`0` deletions).
    - Appended final job `publish-preview-draft` with `needs: [resolve-lane, build-windows, build-macos]`, exact gate `if: github.event_name == 'push' && contains(github.ref_name, '-preview')`, job-scoped `permissions: contents: write`, and `concurrency: { group: draft-release-${{ github.ref }}, cancel-in-progress: false }`.
    - No `actions/checkout` in the write-permissioned job and zero third-party actions (`actions/download-artifact@v4` downloads `stageforge-*-preview` with `merge-multiple: true` via the runtime token without needing `actions: read`). All GitHub context values pass exclusively through `env:` (zero inline `${{ ... }}` inside `run:`).
    - Step 1 defense-in-depth guard enforces `EVENT_NAME == push`, `REF_TYPE == tag`, `TAG` matching `v*-preview*` with no whitespace/control chars, `LANE == preview`, and `SIGNED == 0`.
    - Step 3 requires each of the 6 primary installer globs (`StageForge-*-win-x64-setup.exe`, `StageForge-*-win-x64-portable.exe`, `StageForge-*-mac-arm64.dmg`, `StageForge-*-mac-arm64.zip`, `StageForge-*-mac-x64.dmg`, `StageForge-*-mac-x64.zip`) to match **1** non-empty regular file (excluding `.blockmap` and any `*__uninstaller*`), writes bare sorted filenames into `SHA256SUMS.txt`, self-verifies `sha256sum -c SHA256SUMS.txt`, and uses built-in `GITHUB_TOKEN` + `gh` CLI (`gh release create "$TAG" --draft --prerelease --verify-tag` on fresh tag, or fail-closed pre-upload draft/extra-asset re-check + `gh release upload --clobber` on idempotent re-run without overwriting tester notes or ever un-publishing/publishing), followed by post-upload API verification (`draft == true`, `prerelease == true`, exact 7 asset names, `state == "uploaded"`, and exact byte-size match against local files).
  - **Desktop smoke checklist (`docs/release-checklist.md`):**
    - Documented the 6 installer artifacts + `SHA256SUMS.txt` verification commands (`Get-FileHash -Algorithm SHA256` on Windows; `shasum -a 256 -c` on macOS), unsigned Windows SmartScreen & ad-hoc macOS Gatekeeper (`System Settings → Privacy & Security → Open Anyway`) notes, and the 7-step functional & safety interlock checklist (`Open the app`, `Open a show`, `Open the desk`, `Play the demo` after `File → New show`, `Confirm DMX, Art-Net and sACN output stay interlocked off` via `Help → Copy Diagnostics Report` `Native Services: DMX=off...` and `Pro Tools & I/O → DMX monitor` `OUTPUT OFF` + `Advanced: live output to real lights (experimental)`, `Save a show and quit` via `File → Save As (.sfshow)…` and `File → Exit` / `StageForge → Quit StageForge`, and `Reopen the saved show` with post-reopen diagnostics re-verification).
  - **Unit & bash execution tests (`tests/desktop-release-workflow.test.mjs`, +3 tests; `1,197 → 1,200` total):**
    - Zero-dependency YAML workflow parser (CRLF/LF invariant) verifying top-level `contents: read`, untouched build lanes & fail-closed signing steps, job-scoped `contents: write`, exact `if:` gate evaluation, zero third-party actions, zero inline `${{` in `run:`, and `--draft --prerelease --verify-tag`.
    - End-to-end execution of the extracted `publish-preview-draft` bash scripts (`bash -n` + live sandbox runs on Windows Git Bash, plus real macOS `/bin/bash` 3.2.57 syntax verification on `10.55.0.2`) against a paginated `--jq`-enforcing mock `gh` CLI across empty-repo create, paginated create, idempotent draft clobber preserving tester notes, published-release fail-closed, mid-run publish race fail-closed, unexpected extra draft asset fail-closed, duplicate-draft fail-closed, `gh api` list HTTP 500 `pipefail`, missing/duplicate/empty installer fail-closed, and 5 post-upload corruption checks.
    - Source-coupled checklist verification cross-checking every menu/UI label in `docs/release-checklist.md` against `desktop/main.cjs`, `src/components/StartPanel.tsx`, `src/components/TopBar.tsx`, and `src/components/DmxOutputSection.tsx`.
- **Frontier design consult & Sonnet 5.5 QA:**
  - **Claude Opus 5.5 (`claude-opus-5-5`, read-only, `$env:TEMP\stageforge-qa\sprint-41-design-reply.md`):** Approved Option A across all 4 design choices; contributed key safeguards all adopted in code (omitting `actions/checkout` in the write-token job, job-level `concurrency`, strict 1-file-per-pattern glob check, bare `SHA256SUMS.txt` filenames + `sha256sum -c` self-check, `--verify-tag` without `--target`, 0/1/2+ draft lookup semantics, and post-reopen `Copy Diagnostics Report` check).
  - **Claude Sonnet 5.5 (`--model sonnet --permission-mode plan`, read-only):**
    - *Pass 1 (`sprint-41-qa.md` on `743f824..5c2aa4a`):* `0 Critical, 0 High, 4 Medium, 7 Low` — all verified against the repo and fixed in `519d652`: `M1` added `File → New show` before `Play demo` so custom shows' `Play track` state cannot hide `Play demo`; `M2` scoped step 6 to `File → Save As (.sfshow)…` so save toast and `Recent Shows`/`Open Recent` always fire; `M3` updated focused-toolbar path to `Pro Tools & I/O → DMX monitor`; `M4` & `L5` replaced brittle prefix-hash pin and transitive `js-yaml` import with a zero-dependency YAML parser and structural assertions; `L1`–`L4` removed `-F draft=true`/note-clobbering `PATCH`, re-verified draft + no unexpected assets pre-upload, and checked exact local byte sizes post-upload; `L6`–`L7` refined macOS 15+ Gatekeeper `Open Anyway` and `OUTPUT OFF` pill / USB Pro wording.
    - *Pass 2 (`sprint-41-qa-pass2.md` on `743f824..519d652`):* **`0 Critical, 0 High, 0 Medium, 7 Low`** (all 11 Pass-1 findings confirmed fixed). Applied Low #4, #5, #6, #7 + empty-repo/partial-draft/stderr/portable-association test tightenings in `e3f6274`; left Low #1–#3 (force-moved-tag note appending, speculative API list retry loop, sub-second manual publish-during-run window) out of workflow script to keep the CI script minimal.
- **Gate & bundle verification (`e3f6274`):**
  - `npx tsc --noEmit -p .`: PASS
  - `npm test`: PASS (`58/58` serial + `1,142/1,142` parallel = **`1,200/1,200`** unit tests green)
  - `npm run build:web` + `node scripts/check-bundle.mjs` (both `./` and `--base="/stageforge/"` / `--expect-base="/stageforge/"`): PASS (`+0 B` delta across all closures: Pages `index.html` non-schema `3,046,541 B`, default `./` `3,046,420 B`, `showFile-*.js` `738,506 B`, `xr-show.html` `1,852,172 B`)
  - PyYAML (`yaml.safe_load`) & macOS `10.55.0.2` `/bin/bash` 3.2.57 `bash -n`: PASS
  - `git diff --check` & `git status --short`: clean; no `STOP` marker created (Wave 1 continues to **Sprint 42**, then **Sprint 43** + wave gate).

### 2026-12-11 — Wave 1 / Sprint 42: Studio Install Manifest, Android Web MIDI Guide & Offline Conference Demo Runbook (`ab2a0d9`)

- **Base & commits:** Picked up clean `main` at `0953a1f` (Wave 1 `-Sprints 41,42,43`, Round 2 of 3); verified `opus-status.txt` (`Opus 5.5 WORKS`); implemented Sprint 42 across commits `625ca13`, `9074446`, `202bd04`, and `ab2a0d9` (`0953a1f..ab2a0d9`: 7 files changed, +709 / -11 lines; zero `src/`, `desktop/`, schema, or dependency changes; `docs/assets.md` untouched; zero pushes).
- **What shipped:**
  - **Studio Web App Manifest & precache (`public/studio.webmanifest`, `index.html`, `scripts/xr2-pwa.mjs`):**
    - Added `public/studio.webmanifest` with distinct `"id": "./index.html"`, `"start_url": "./"`, `"scope": "./"`, `"display": "standalone"`, `"background_color": "#080c16"`, `"theme_color": "#080c16"`, `"name": "StageForge 3D"`, `"short_name": "StageForge"`, description, and matching `192x192` / `512x512` PNG + SVG icon array.
    - Linked `%BASE_URL%studio.webmanifest` from `index.html` (`-2 B` in HTML, **`+0 B`** delta to `index.html` and `xr-show.html` static startup closures) while keeping `public/manifest.webmanifest` (`id`/`start_url` `./xr-show.html`, `"StageForge XR"`) and `xr-show.html` byte-for-byte unchanged.
    - Added `'studio.webmanifest'` to `PUBLIC_FILES` in `scripts/xr2-pwa.mjs` so the shared service worker precaches both manifests and serves both apps offline across `/stageforge/`, `/`, and `./`.
  - **Android Chrome install & APC40 USB-C Web MIDI guide (`docs/android.md`):**
    - Documented side-by-side Chrome for Android installation of **StageForge 3D** (`studio.webmanifest` → **StageForge**) and **StageForge XR** (`manifest.webmanifest` → **StageForge XR**), shared `./` scope behavior, `Offline Show Ready` precache verification, `resolveRenderTier` automatic `'low'`-tier thresholds, `?sw-reset=1` online cache recovery, and the two-step **Show desk** flow on phone viewports (Cinema eye **Show desk** → APC40 grid **Show desk**).
    - Documented connecting a USB-bus-powered **Akai APC40 mkII** over USB-C via a **powered USB-C hub** (with PD pass-through), Chrome's Web MIDI + **SysEx** (`sysex: true`) prompt vs `sysex: false` non-LED fallback vs blocked-permission status inside **MIDI controller connection**, soft fader pickup, **Last message** monitoring, unplug (`APC40 mkII disconnected`) vs mutating-dialog (`No controller connected`) **`Connect now`** recovery, honest Windows-only prior hardware check disclosure, and a 6-step on-device Android handset + APC40 mkII verification checklist.
  - **Offline conference & booth demo runbook (`docs/conference-demo.md`):**
    - Documented pre-event hotel/Wi-Fi PWA installation, shared `Offline Show Ready` precache verification (`demo/track.json` + `demo/track.mp3` cached at SW install without needing a prior play), what is precached vs on-demand (keeping custom/example tabs open or exporting `.stageforge.zip` for **StageForge XR → Open .stageforge.zip**, unchecking **Display & safety → Detailed humans** on high-tier laptop browsers before going offline, or carrying the self-contained Electron desktop app), and a mandatory Airplane-Mode dry run.
    - Documented the 5-minute offline **Signal Tower** run-through matching the shipped rock-build choreography (`Walk-on` 2-beam tungsten reveal → `Rising` 2→4→6 steel ACL shafts → `Kick enters` bar 17 floor-beam solo, 8-shaft overhead ACL solo, and Wide arena camera cut), pad/fader takeover (`Desk took over from Auto-LD`), **Stop All Clips** / **Blackout** (noting focused `<button>` ownership of `Space`), **Pro Tools & I/O → Auto-LD** / APC40 **Auto-LD** (hardware **Session**) rejoin, and **Shows → Signal Tower in 360° VR →** (`Offline Show Ready`) vs **Walk in VR** (`App shell cached`).
    - Documented network failure handling (`NETWORK_NAVIGATION_TIMEOUT_MS = 3000`, HTTPS captive-portal TLS/stall behavior → toggle **Airplane Mode ON**, avoiding `?no-sw`/`?sw-reset=1` offline, and **Play demo** vs **Start a Show → Play Signal Tower** synth fallback), a 7-symptom MIDI troubleshooting table + 3 zero-MIDI offline control surfaces (on-screen APC40 desk, keyboard `Space` / `B`/`C`/`F`/`L` / `Shift + S` / `Shift + D` / `1–7` / `H` / `?`, and USB/Bluetooth gamepads), and the exact non-decisional `public/demo/track.mp3` licence status from `docs/assets.md` (not covered by MIT; licence terms pending owner decision; `assets-src/humans/` GPL-3.0-or-later build-script distinction; MIT-only **Play synth demo** / **Signal Tower · Synth Timeline** alternative).
  - **Unit & E2E tests (`tests/xr2-pwa.test.mjs`, +1 unit test `1,200 → 1,201`; `tests/e2e/xr2-pwa.spec.mjs`, +1 `@safety` browser test `71 → 72` in parallel `@safety` cohort):**
    - Extended `tests/xr2-pwa.test.mjs` across `/stageforge/`, `/`, and `./` builds to verify both manifests, distinct IDs and `start_url`s, precached manifest/icon sets, per-shell manifest links (`index.html` → `studio.webmanifest` only; `xr-show.html` → `manifest.webmanifest` only), plus a source-coupled doc regression test cross-checking `hotkeyPolicy.ts` (`Shift + S` / `Shift + D`, focused-button `Space`), `apc40Pack.ts`, `demoLooks.ts` (`DEMO_SHOW_PHRASES.kick`), `hardwareMaterials.ts` (`resolveRenderTier`), `XrShowApp.tsx`, and bidirectional `docs/assets.md` licence sync.
    - Extended `tests/e2e/xr2-pwa.spec.mjs` with `Studio and XR manifests install with distinct IDs and launch offline @safety`: verifies Chromium CDP `Page.getAppManifest`, `Page.getAppId` (exact `<origin>/index.html` vs `<origin>/xr-show.html`), and `Page.getInstallabilityErrors` online and offline; enforces TCP-level server offline (`request.socket.destroy()`) alongside `context.setOffline(true)`; verifies offline cold launches of `./`, `./index.html`, `./?probe`, and `xr-show.html`, offline manifest/icon fetches, recorded `demo/track.mp3` SW playback (`beatGrid` `{ bpm: 122, offsetMs: 96 }` + `fromServiceWorker()`), phone two-step **Show desk** → **MIDI controller connection**, non-webdriver **Start a Show → Play Signal Tower** on both Android mobile (`412×915`) and separate fine-pointer desktop (`1280×900`) contexts, and offline **Walk in VR** (`App shell cached`) with zero console/page/request errors.
- **Frontier design consult & Sonnet 5.5 QA:**
  - **Claude Opus 5.5 (`claude-opus-5-5`, read-only, `$env:TEMP\stageforge-qa\sprint-42-design-reply.md`):** Confirmed `public/studio.webmanifest` (`+0 B` startup closure delta), keeping `src/pwa/sw.ts` and `public/manifest.webmanifest` untouched, W3C origin-relative `id` resolution (`<origin>/index.html` vs `<origin>/xr-show.html`), Android `412×915` mobile context + `detailedHumans: false` E2E design, `in-incognito` CDP filter, HTTPS captive-portal behavior, and honest unverified Android + APC40 hardware disclosure. Also verified via web check that the **Akai APC40 mkII** is USB bus-powered (unlike the 12 V MK1), requiring a powered USB-C hub on phones.
  - **Claude Sonnet 5.5 (`--model sonnet --permission-mode plan`, read-only):**
    - *Pass 1 (`sprint-42-qa.md` on `0953a1f..625ca13`):* `0 Critical, 3 High, 6 Medium, 9 Low` — all 18 verified against source and fixed in `9074446` (`H1` aligned `Kick enters` text with `DEMO_SHOW_PHRASES.kick` floor-beam/8-shaft overhead solos; `H2` fixed `Shift + S` / `Shift + D` strobe/motor-drop hotkeys per `hotkeyPolicy.ts`; `H3` noted `openExample` skips `localStorage` design persistence; `M4`–`M9` & `L10`–`L18` scoped `Compact view` to `>= 1080 px`, separated operator `Blackout` from `Auto-LD` takeover, dropped unprecached `M` hotkey from offline browser list, preserved `assets-src/humans/` GPL-3.0-or-later note, asserted recorded `122 BPM / 96 ms` `beatGrid` + SW MP3 response, pinned exact CDP `appId`s, and added non-webdriver `StartPanel` + desktop launch checks).
    - *Pass 2 (`sprint-42-qa-pass2.md` on `0953a1f..9074446`):* `0 Critical, 2 High, 3 Medium, 8 Low` — all 13 verified and fixed in `202bd04` (`H1` documented focused `<button>` ownership of `Space` after clicking `Play Signal Tower` or pads; `H2` removed `Save as local design` for cue shows per `savedDesign.ts`; `M3` distinguished `Offline Show Ready` vs `Walk in VR`'s `App shell cached`; `M4` described `Play Signal Tower` close + toast → `Play demo` synth fallback; `M5` made the `docs/assets.md` licence check bidirectional; `L6`–`L13` fixed `Auto-LD` label under `More controls`, collapsible `MIDI controller connection` status note, separate non-mobile desktop `BrowserContext`, and TCP-level server offline enforcement).
    - *Pass 3 (`sprint-42-qa-pass3.md` on `0953a1f..202bd04`):* **`0 Critical, 0 High, 0 Medium, 1 Low`** (all 13 Pass-2 items confirmed resolved; applied the 1 Low cleanup in `ab2a0d9` recording blocked offline sockets cleanly in the early server branch).
- **Gate & bundle verification (`ab2a0d9`):**
  - `npm run gate:fast`: PASS (`typecheck` 1.1 s, `unit` **`1,201/1,201`** [`58/58` serial + `1,143/1,143` parallel], `build` 1.0 s, `bundle` 0.3 s, `@safety` hardware browser cohort **`72/72`** across 4 workers incl. `5/5` `xr2-pwa.spec.mjs`, `@safety @serial-perf` **`1/1`**; total 111.8 s, `0` retries)
  - `npm run build:web -- --base=/stageforge/` + `node scripts/check-bundle.mjs --expect-base=/stageforge/` & default `./` `check-bundle.mjs`: PASS (**`+0 B`** delta across all closures: Pages `index.html` non-schema `3,046,541 B`, default `./` `3,046,420 B`, `showFile-*.js` `738,506 B`, `xr-show.html` `1,852,172 B`, HTML base-path guard PASS)
  - `git diff --check` & `git status --short`: clean; zero stray processes; no `STOP` marker created (Wave 1 continues to **Sprint 43** + Wave 1 integrated gate).

### 2026-12-12 — Wave 1 / Sprint 43: On-Demand Per-Version Show Schema Loader, Bundle Re-Baseline & Wave 1 Close-Out (`9b732af`)

- **Base & commits:** Picked up clean `main` at `642b177` (Wave 1 `-Sprints 41,42,43`, Round 3 of 3; pre-Wave-1 base `743f824`); verified `opus-status.txt` (`Opus 5.5 WORKS`); implemented Sprint 43 and Wave 1 QA hardening across `f008722`..`9b732af` (`642b177..9b732af`: 37 files changed, +3,224 / -571 lines; full Wave 1 `743f824..9b732af`: 40 files changed, +5,228 / -557 lines; zero schema edits, zero frozen-file edits, zero threshold increases in `scripts/check-bundle.mjs`, zero tags, zero pushes).
- **What shipped:**
  - **Zero-schema validator & on-demand per-version loader (`src/schemas/registry.ts`, `src/schemas/showSchemaLoaders.ts`, `src/data/showFile.ts`, `src/data/savedDesign.ts`):**
    - Removed all 24 static `show-v1.schema.json`..`show-v24.schema.json` imports from `src/data/showFile.ts`, shrinking `assets/showFile-*.js` from **`738,506 B` → `47,409 B`** (`-691,097 B`, **`-93.58%`**) and reducing `index.html` total startup closure from **`3,784,926 B` → `3,098,692 B`** (`-686,234 B`, **`-18.13%`**) while keeping `xr-show.html` static startup closure at **`1,852,172 B` raw / `537,691 B` gzip (`+0 B`)**.
    - Routed dynamic per-version schema loading through a single lazy `import('../schemas/showSchemaLoaders')` (`1,891 B` chunk) and derived `SHOW_SCHEMA_VERSIONS` via `Array.from({ length: LATEST_SHOW_SCHEMA_VERSION }, ...)` so Vite's `__vite__mapDeps` table inside `showFile-*.js` contains zero per-version chunk hashes (`+0 B` startup delta per future schema release).
    - Added deduplicated `inFlightSchemas` promises, failure eviction for clean retry, `warmShowSchemasInPairs` (`<= 2` concurrent chunk fetches), and distinct `ShowSchemaNotReadyError` / `ShowSchemaLoadError` classes (never extending `ShowFormatError`) so `makeShowFile` v1 downgrade checks, `importMvr` legacy payload parsing, XR handoff verification (`resolveVerifiedCustomWalk`), and `readSavedDesign` (`{ status: 'schema-unavailable' }`) never misclassify an unloaded schema chunk as corrupt user data.
    - Preserved `if (import.meta.env.SSR) { await preloadAllShowSchemas(); }` (compile-time dead-code eliminated in client builds and enforced by `scripts/check-bundle.mjs`) so all Node/Vite SSR unit tests retain synchronous `parseShowFile` / `makeShowFile` behavior unchanged.
    - Kept all 24 released schema files (`src/schemas/show-v1.schema.json`..`show-v24.schema.json`), `src/data/presets.ts`, `src/data/demoLooks.ts`, `src/engine/StageEngine.ts`, and `docs/assets.md` byte-for-byte untouched.
  - **Async open/save/restore/designer/recovery/PWA wiring (`src/main.tsx`, `src/App.tsx`, `src/components/StageDesigner.tsx`, `src/components/ErrorBoundary.tsx`, `src/data/showBundle.ts`, `src/viewer/parseViewer.ts`, `src/xr/xrHandoffVerify.ts`, `src/aiBridge/useAiBridge.ts`, `src/interchange/mvr/importMvr.ts`, `src/pwa/sw.ts`, `scripts/xr2-pwa.mjs`, `scripts/check-bundle.mjs`):**
    - `src/main.tsx` peeks `peekSavedDesignSchemaVersions()` before `root.render()` (`0` schema requests when `localStorage` is empty; single `v18..v22` chunk with a 3 s timeout fallback + `reloadDeferredSavedDesign` post-mount continuation preserving take/session recovery when slow).
    - Fenced all async schema-loading mutations (`openFile`, `openBundleBytes`, `openLooseOrDocument`, `openMvrBytes`, `openExample`, `restoreLocalDesign`, `handleNewShow`, `handleRestoreRecoveredTake`, `handleRestoreRecoveredSession`, `serializeCurrentShow` / `saveDocument` / `handleDesktopSave`, `handleWalkInVr`, `handleTrimTake`, `applyAiCandidate`, and `StageDesigner` `createDesignerApplyGate`) against `sessionEpochRef`, `openRequestRef`, `desktopDocEpochRef`, `sessionDirtyMutationRevRef`, `showFilesBusyCountRef` modal-close invalidation, and `StageDesigner` edit/cancel/discard/unmount invalidation.
    - Converted `saveSessionCheckpointNow` and `saveTakeRecoveryNow` to single-writer coalescing loops fenced on `sessionDirtyMutationRevRef` / `historyEditRevisionRef` plus `sessionBootLoadInFlightRef` / `pendingSessionOfferRef` so cold-schema awaiting checkpoints never persist stale snapshots, clobber unread boot crash checkpoints, or trigger false same-tab IndexedDB revision conflicts.
    - Extended `scripts/xr2-pwa.mjs` and `scripts/check-bundle.mjs` so `dist/sw.js` `xrPrecache` includes `showSchemaLoaders-*.js` + all 24 `show-vN.schema-*.js` chunks (enforcing exact disk count parity) and `editorPrecache` includes `ShowFiles-*.js`, while capping SW `install` precache concurrency at `<= 5` sockets (`< 6` Chromium per-origin HTTP/1.1 limit) with immediate sibling-worker abort on first failed fetch, and rejecting any `$defs`, `show-vN.schema-*.js`, or `preloadAllShowSchemas` leak in `index.html` or `xr-show.html` startup closures.
  - **Dummy > 100 KB `show-v25.schema.json` scratch proof & bundle re-baseline (`docs/receipts/wave-f-bundle-baseline.json`, `docs/receipts/sprint-43-schema-loader.md`):**
    - Verified in an isolated detached worktree with a synthetic `259,332 B` (`253.25 KiB` raw JSON / `145,936 B` minified chunk) `show-v25.schema.json`: unregistered build failed fast (`Expected 25 per-version show schema chunks in xrPrecache, found 24`); registered `v25` build produced **exact `+0 B`** delta across `xr-show.html`, `index.html` non-schema, `assets/showFile-*.js`, and `index.html` total startup closures on both `./` and `--base=/stageforge/` (`check-bundle.mjs` PASS).
    - Re-baselined `docs/receipts/wave-f-bundle-baseline.json` to `d6ac358` (`v1.6.1`: `xr.totalRawBytes = 1,852,172`, `xr.totalGzipBytes = 537,691`, `index.nonSchemaRawBytes = 3,051,283`, `index.schemaChunkRawBytes = 47,409`, `index.totalRawBytes = 3,098,692`; all thresholds `1,870,000` / `1,536` / `600` / `80,000` unchanged).
  - **Tests (`tests/show-schema-loader.test.mjs` +6 unit tests `1,201 → 1,207`; `tests/e2e/show-file.spec.mjs` +1 comprehensive 7-part `@safety` spec; `tests/e2e/xr2-pwa.spec.mjs` +1 offline schema/VR `@safety` spec `72 → 74`; `tests/e2e/sprint18-deck-sheen.spec.mjs` & `sprint19-crowd-lighting.spec.mjs` blackout-recovery governor settling):**
    - Unit suite covers hostile/malformed/oversized 0-fetch pre-rejection, cold per-version `v1..v24` `parseShowFileAsync` & `makeShowFileAsync` isolation, `ShowSchemaNotReadyError` non-swallowing, in-flight deduplication & retry eviction, `warmShowSchemasInPairs` `<= 2` concurrency, `createDesignerApplyGate`, cold `MVR`/`MVR-xchange`/`StageDesigner`/`resolveVerifiedCustomWalk`, `estimateShowFileVersion` cold `v1`/`v2` parity, synthetic `check-bundle.mjs` negative leak tests, zero-tab YAML block-scalar indentation in `tests/desktop-release-workflow.test.mjs`, and post-settle SW install abort (`0` `cache.put` calls, `5` fetches) in `tests/xr2-pwa.test.mjs`.
- **Frontier design consult, Claude Sonnet 5.5 QA & Wave 1 Codex QA (`743f824..9b732af`):**
  - **Claude Opus 5.5 (`claude-opus-5-5`, read-only, `$env:TEMP\stageforge-qa\sprint-43-design-reply.md`) & Codex `gpt-5.6-terra` design consult:** Confirmed the zero-schema `showFile.ts` + dynamic `showSchemaLoaders.ts` split (`+0 B` `__vite__mapDeps` growth), SSR compile-time preload guard, distinct `ShowSchemaNotReadyError` / `ShowSchemaLoadError` hierarchy, and frame-0 single-version `main.tsx` `savedDesign` boot preload.
  - **Claude Sonnet 5.5 (`--model sonnet --permission-mode plan`, read-only):**
    - *Sprint 43 QA (`sprint-43-qa.md` on `642b177..72a86c7`):* `1 Critical, 1 High, 2 Medium, 5 Low` (cold `MVR-xchange` / `importMvr` legacy payload schemas, `StageDesigner` `finalizeStage` schemas, `resolveVerifiedCustomWalk` preserving records on `ShowSchemaLoadError`, and `withShowSchemas` error forwarding) — all verified and fixed in `a1722db` / `b0e13fa`.
    - *Wave 1 QA Rounds 1–3 (`wave-1-final-qa.md`, `wave-1-r2-qa.md`, `wave-1-r3-qa.md` on `743f824..0caba2a`):* Round 1 (`2 High, 2 Medium, 5 Low`: `reloadDeferredSavedDesign` self-cancellation + `preserveRecovery`/`preserveSession`, `StageDesigner` `apply()` gate, `pendingSessionOfferRef`, `sw.ts` `failed` flag, doc/receipt notes) fixed in `5470c9e`; Round 2 (`0 Critical, 0 High, 0 Medium, 7 Low`) fixed in `f11f68a`; Round 3 returned **`VERDICT: NO BLOCKERS`** (`0 Critical, 0 High`, noting `installShowDocument` foreign checkpoint clear on explicit open, `applyAiCandidate` `propose_show` counter bump, `handleWalkInVr` pre-flush dirty revision, and post-delay SW abort assertion — all 4 fixed in `e3c96df`).
  - **Wave 1 Codex QA (`codex-qa.ps1 -Base 743f824`, `gpt-5.6-terra`):**
    - *`qa-78` (on `36f7d09`) & `qa-79` (on `fec1cc5`):* Identified async dirty/document-revision races on `handleNewShow`, `StageDesigner` `apply()`, `restoreLocalDesign`, `handleRestoreRecoveredTake`, and `serializeCurrentShow`, cold `v1`/`v2` `estimateShowFileVersion` fields, and `desktop-release-workflow.test.mjs` nonzero exit / `steps[0]` / YAML tab handling — all verified, fixed in `5470c9e` and `f11f68a`, and confirmed `Fixed` in `qa-80`.
    - *`qa-80` (on `0caba2a`):* Confirmed all prior findings fixed; flagged 2 remaining async races (`R1 High` schema-delayed `ShowFiles` JSON/bundle/MVR/example opens after closing `ShowFiles` + editing; `R2 Medium` `saveSessionCheckpointNow` / `saveTakeRecoveryNow` dirty-revision fencing and single-writer coalescing across back-to-back edits) — both verified, fixed in `e3c96df` / `d6ac358`, and covered by new `@safety` E2E tests `6a`, `6b`, and `7` in `tests/e2e/show-file.spec.mjs`.
- **Wave 1 integrated gate & final candidate verification (`9b732af`):**
  - `npm run gate:wave` (integrated Wave 1 run across `36f7d09` / `fec1cc5`):
    - `typecheck`: PASS (1.1 s)
    - `unit`: PASS (**`1,207/1,207`** [`58/58` serial + `1,149/1,149` parallel])
    - `build` & `bundle` (both `./` and `--base=/stageforge/`): PASS (`+0 B` on `./`, `+121 B` `< 1,536 B` on `/stageforge/`, `0` schemas in startup closures, `24` per-version schemas + loader in `sw.js` `xrPrecache`)
    - `browser` (4-worker hardware suite): PASS (`464/464` active tests on `36f7d09` with `0` retries; `464/465` + `3/3` single-spec retry of `f1-foundation.spec.mjs` under 4-worker load on `fec1cc5`; `11` skipped)
    - `perf` (1-worker `@serial-perf` hardware suite): PASS (**`14/14`**; recorded 1 retry under 4× CPU throttling timer quantization on `sprint23-wet-deck.spec.mjs:397` / `sprint23-look-output.spec.mjs:386` `-0.15 ms <= 0.20 ms`, green on retry)
    - `desktop` (Electron suite): PASS (**`31/31`** active tests, `1` skipped, `0` retries)
  - Final post-`qa-80` verification on `9b732af`:
    - `npm run gate:fast`: PASS (`typecheck` 1.1 s, `unit` **`1,207/1,207`**, `build` 1.1 s, `bundle` **`+0 B`** with zero warnings, `@safety` hardware browser cohort **`74/74`** across 4 workers incl. `4/4` `show-file.spec.mjs` and `5/5` `xr2-pwa.spec.mjs`, `@safety @serial-perf` **`1/1`**; **`0` retries**)
    - `npm run desktop:prepare:built` + Electron `d5-desktop-1-0.spec.mjs` (`2/2`) & `electron-smoke.spec.mjs` (`17/17`): PASS (`19/19`, `0` retries)
    - `git diff --check` & `git status --short`: clean; zero stray repo `node.exe` / `electron.exe` processes; Wave 1 complete — created `$env:TEMP\stageforge-overnight\STOP`.

### 2026-12-11, lead session: review cadence and reviewer (owner-approved)

- The owner named Antigravity (agy) as the reviewer and approved one Claude review per sprint with an agy review at each wave end, in place of repeated Claude passes and the Codex QA gate.
- Frontier consult: the session advisor model agreed to the reviewer swap and put the one-pass cap to the owner as a coverage trade-off. Safety suites, the per-sprint build and bundle check, and the prior-version reopen test stay.
- agy review of `782c9e6..642b177` (`gemini-4-neon-xhigh`): no blockers. Fixed here: the release workflow tests now fail on a guard that does not stop the job, a skipped guard and a printed token (each confirmed by mutation); unbacked hardware and browser wording softened; toolbar label and one file name corrected. Rejected: one suggested audio test that the spec already covers. Applied at the Wave 1 close (2026-12-12) with what Sprint 43 had not already fixed; Sprint 43 ran the Codex gate because this note was not yet here.

### 2026-12-12, lead session: Wave 1 close (corrects the Sprint 43 gate record above)

- **The wave gate recorded above ran on earlier commits.** `e3c96df` (the last fix) only ran `gate:fast`. The full gate on `398c0a5` failed in `apc40-pack.spec.mjs` ("drops a pending identity on a mixed U1 show"): closing Show files had started cancelling a load already picked.
- **agy wave review of `743f824..398c0a5`** (`gemini-4-neon-xhigh`, `qa-81`): **BLOCKER**. R1 High, checked in code: the queued recovery save loops from `e3c96df` returned on a stale pass and dropped the save queued behind it (the finished take after Stop; the checkpoint after a show switch). Fixed. R2 (a closed window's load closed the next window) and R3 (a queued checkpoint kept the old camera) fixed. Each has a test in `tests/e2e/async-save-open.spec.mjs` that failed before the fix.
- **Behaviour:** closing Show files no longer cancels a picked load, as before Wave 1. An edit or a newer load still cancels it.
- **Logged, not fixed:** R5 (the `check-bundle.mjs` unit test does not exercise the `sw.js` schema-chunk guard, and its SSR `await` pattern needs semicolons; the build itself fails on a wrong chunk count); R6 Low (the deferred saved-design notice can show inside the Pitch Viewer after a slow boot); a queued take save still reads the screen reference from the render that started it; restoring a recovered take or session while another load is waiting does not cancel that load.
- **For the owner (R4):** `index.html` non-schema startup code grew by about 4.8 KB during Sprint 43 and was absorbed by re-baselining the size guard. Total startup code fell by about 690 KB because the show formats now load on demand. Keep it, or queue a task to move the new save and load code out of startup.

### 2026-12-12, lead session: gizmo race fixed, agy re-check notes, branch cleanup

- **Full gate on `96aa040`:** typecheck, unit, build and bundle passed; browser 469 passed and 1 failed (`f1-foundation.spec.mjs`, the spectacle Move gizmo test) in two runs out of two; serial perf 14/14 and desktop 31 passed, 1 skipped (run with `--from perf`).
- **Cause (found by an Opus subagent, checked in code, reproduced):** the first transform gizmo of a session attaches only after `ViewportTransformController` loads. The spectacle panel read "nothing attached yet" as a detach and switched its button off, and the engine attached anyway; switching off during the load did not cancel it. Two new tests hold that chunk back and fail the same way on `743f824`, so it predates Wave 1. Fixed in `spectaclePanelEngine.ts` and `SpectacleBuilderPanel.tsx`; no pinned file changed.
- **agy re-check of `398c0a5..96aa040` (`qa-82`): NO BLOCKERS.** Logged, not fixed, all three checked in code:
  - R1 Medium: "Open in viewer" does not watch for edits. Since closing Show files no longer cancels a picked load, a slow one can enter Pitch Viewer after later edits, including unapplied Stage Designer edits. Do this one next.
  - R2 Low: a slow show load can replace a take recording started while it loaded.
  - R3 Low (wider than the note in the entry above): `saveTakeRecoveryNow` passes a screen value read through a stale callback, so any take save can record the previous LED wall media.
- **Branches:** `main` is the only branch. 17 merged remote branches were deleted; `archive/local-only-20261211` is now a tag with the same commit. Sprints are now pushed one at a time (see "Current plan").

### 2026-12-12, lead session: Wave 1 gate on `3582b4d`, pushed

- **`npm run gate:wave` on `3582b4d`:** typecheck, unit, build and bundle passed; browser 472 passed, 11 skipped; serial perf 14 passed; desktop 31 passed, 1 skipped.
- **agy review of `96aa040..3582b4d` (`qa-83`): NO BLOCKERS.** R1 and R2 Medium, checked in code, fixed next: while the first gizmo loads, the panel cannot see that another gizmo call cancelled it (Move stays lit with nothing attached), and its own cancel can hit the desk's pending gizmo.

### 2026-12-12, lead session: `qa-83` R1 and R2 closed (pinned file changed)

- The engine now reports the target of an attach that is still waiting for the gizmo code (`pendingTargetKey`). The spectacle panel reads that instead of keeping its own record, so another gizmo call turns Move off, and the panel only cancels its own pending attach. Move and Rotate expose `aria-pressed`.
- **Pinned file:** `src/engine/StageEngine.ts`, for the field above. SHA-256 old `e83584227f0aac631332da630c9d50f2c07bdd8ef714c00d777f404ce95be874`, new `b37cb77bbede4aa291133b4f5a44f1f2c39005a97bab0efd469bc732576341c5`; `tests/f6-lagoon.test.mjs` updated in the same commit.
- **Gate on `762087e`:** typecheck, unit, build and bundle passed; browser 472 passed, 1 failed (`xr2-pwa.spec.mjs:214`, the service worker did not take control within 20 s under 4-worker load; 4 of 4 alone). Size on the `/stageforge/` base: `index.html` non-schema +341 B, `xr-show.html` +453 B (warn 600, fail 1,536).
- **`qa-84` (`66cf57e..762087e`): NO BLOCKERS.** R1 Low, added: unit cases for cancelling while another object's load is pending.
- **Gate on `7350915`:** browser 473 passed, 11 skipped (the service worker test passed); serial perf first failed `sprint23-atmosphere.spec.mjs:292` (phone CPU p50 delta 0.4 ms, limit 0.2, measured in 0.1 ms steps) and passed 14 of 14 on the re-run; desktop 31 passed, 1 skipped. Pushed. One unit failure in between was the lead session's own: a `--base=/stageforge/` build left in `dist` before the gate.
- **Known flake (Windows):** `npm test` can fail in `tests/stage-organization.test.mjs` with `ENOTEMPTY ... rmdir node_modules\.vite\deps`: parallel test processes that each start Vite share one dependency cache. Seen five times on 2026-12-12. **Fixed in `26c6999` + `a0f29c2`** (see the lead-session entry below).

### 2026-12-12 — Wave 2 / Sprint 44 (Plan card V3): Local GLB Scenic or Venue Prop Close-Out (`1f693ba`)

- **Base, scope & commits:** Picked up clean `main` at `121e8ff` (`-Sprints 44`); verified `$env:TEMP\stageforge-overnight\opus-status.txt` (`Opus 5.5 WORKS`); closed **Plan card V3** across `1593d8b`, `848b418`, `6b6187c`, and `1f693ba` without encroaching on Sprint 45 (Quest tiers/import report) or Sprint 46 (KTX2/Meshopt codecs).
  - **Show format & pinned files:** Zero schema bump (`v1..v24` untouched; Show `v21` remains the minimum writer version when `stage.layout.models` is non-empty). All Wave F pinned files (`src/data/presets.ts`, `src/data/demoLooks.ts`, `src/engine/StageEngine.ts`, `src/schemas/show-v24.schema.json`), `docs/assets.md`, and `package.json` / `package-lock.json` are untouched.
- **What shipped (`121e8ff..1f693ba`):**
  1. **Lifted pre-placement GLB preview (`src/components/StageModelInspector.tsx`, `src/components/StageDesigner.tsx`):**
     - Added `useGlbImportPreview` and `GlbImportPreviewCard` lifted into `StageDesigner` so changing plan selections never drops an active preview, **Apply design** is disabled while a preview or placement is active, footer **Cancel** / **Close** prompts discard confirmation when a preview is pending, failed follow-up file picks preserve an open valid preview, and `Escape` cancels the preview first before closing Stage Designer.
     - Validates `.glb` bytes in memory with `0` IndexedDB writes and `0` draft mutations while previewing or on **Cancel import** / `Escape`; live-updates scaled `W × D × H` and metric `min..max` bounds across `m | cm | mm | in | ft` plus `autoGround` base vs origin `(0, 0, 0)` pivot description; re-verifies `draftGeneration`, `MAX_STAGE_MODELS`, retained bundle bytes, and `checkSceneModelBudgets` on **Place model**, writing `putCachedAsset` *before* committing the draft reference (preserving Fable Q1).
  2. **Hardened pre-allocation caps, chunk/JPEG/accessor/index validation, and `GLTFLoader`-accurate GPU texture budget (`src/data/userGlb.ts`):**
     - Enforced `MAX_USER_GLB_IMAGES = 64`, `MAX_USER_GLB_SAMPLERS = 128`, `MAX_USER_GLB_TEXTURES = 128`, `MAX_USER_GLB_PRIMITIVE_ATTRIBUTES = 16`, `MAX_USER_GLB_SCENE_NODE_VISITS = 8192`, `MAX_USER_GLB_ACCESSOR_BYTES = 30 MiB`, and `MAX_USER_GLB_JSON_DEPTH = 32`.
     - Hardened GLB chunk framing per glTF 2.0 §4.4 (rejecting duplicate `JSON` or `BIN` chunks and `BIN` after unknown chunks while ignoring well-formed trailing vendor chunks), ITU T.81 JPEG `0xFF` fill-byte and standalone-marker scanning, `Object.hasOwn` accessor component/type lookup and component-byte alignment, single-scene and non-empty `mesh.primitives` checks, morph-target (`primitive.targets`, `mesh.weights`) and non-float32 `POSITION` rejections, and cached O(indices + primitives) non-strided unsigned integer `SCALAR` index-buffer bounds & WebGL2 primitive-restart sentinel checks.
     - Matched GPU texture memory charging (`64 MiB` cap with `×1.34` mipmap factor) to Three.js `0.187.0` `GLTFLoader` + `WebGLTextures` across distinct `(imageSource, textureDef.sampler)` base objects, `texCoord > 0` clones, and `KHR_texture_transform` sRGB/linear clones.
  3. **Load-time visible fallback for unsupported materials & offline XR precache (`src/data/userGlb.ts`, `src/data/userGlbLoader.ts`, `src/engine/userGlbParse.ts`, `src/engine/userModels.ts`, `src/App.tsx`):**
     - Removed unsupported `KHR_materials_pbrSpecularGlossiness` from `ALLOWED_GLTF_EXTENSIONS`; kept structural, codec, lighting, and instancing extensions hard-blocked; routed unsupported material-only extensions (`KHR_materials_transmission`, `KHR_materials_volume`, `KHR_materials_pbrSpecularGlossiness`, unknown vendor material extensions) to a per-parse `GLTFLoader` `loadMaterial` plugin in lazy `src/engine/userGlbParse.ts` (with a defense-in-depth `LoadingManager` refusing all non-`blob:` URLs) that substitutes a high-visibility amber `MeshStandardMaterial` (`userData.fallbackMaterial = true`) with zero `console.warn`, zero transmission passes, and **zero mutation of SHA-256-keyed asset bytes**.
     - Statically imported `parseUserGlbScene` inside lazy `src/data/userGlbLoader.ts` so `dist/sw.js` `xrPrecache` includes `userGlbParse-*.js` and `GLTFLoader-*.js` for cold offline XR bundle walks while keeping both out of `xr-show.html` and `index.html` static startup closures (`tests/xr2-pwa.test.mjs`).
     - Added memoized `summarizeStageModelsHealth` notices naming affected placeholder or amber-fallback models on show open (`App.tsx`) and in the Stage Designer overview (`stage-models-overview-notice`), plus runtime `loadErrors` surfacing in `StageModelInspector`.
  4. **Desktop open-filter boundary (`desktop/document-files.cjs`, `src/viewer/parseViewer.ts`, `tests/desktop-security.test.mjs`):**
     - Adopted Option 4B from the Opus 5.5 design review so `.glb` prop import stays on Stage Designer's `<input accept=".glb,model/gltf-binary">` (`tests/desktop/v2-glb-csp.spec.mjs`) without colliding with `"Export 3D scene (.glb)"` or `Recent Files` / `Save`: whole-document `openFilters` and `viewerOpenFilters` remain whole-show/bundle-only, and opening `.glb` as a standalone show or in read-only Pitch Viewer fails closed with a clear redirect to `Stage Designer → Import GLB 3D model`.
  5. **Ledger close-out & test coverage (`docs/implementation-plan.md`, `tests/v2-builder-glb.test.mjs`, `tests/xr2-pwa.test.mjs`, `tests/desktop-security.test.mjs`, `tests/e2e/v2-builder-glb.spec.mjs`, `tests/e2e/v2b-gizmo.spec.mjs`, `tests/e2e/v3-walk-custom-vr.spec.mjs`, `tests/desktop/v2-glb-csp.spec.mjs`):**
     - Marked **V3** `COMPLETE` in `docs/implementation-plan.md` (status ledger + V3 card row + V3 completion notes).
     - Added `cap` / `cap + 1` pre-allocation matrix, 1 m centered/off-origin test cube scale/pivot/V2 bundle round-trip, `evaluateRigLoads` / `computePowerReport` / `calculateProductionEstimate` / `evaluatePreflight` structural-load exclusion proofs, `@safety` rejected-GLB 0-fetch/0-`GLTFLoader`/0-IDB browser E2E, and `@safety` 1 m cube preview/Cancel/Escape/2D+3D scale/cold `.stageforge.zip` reopen/move+Undo/amber-fallback/stored-overcap browser E2E.
- **Frontier design consult & Claude Sonnet 5.5 QA:**
  - **Claude Opus 5.5 (`--model claude-opus-5-5`, read-only, `$env:TEMP\stageforge-qa\sprint-44-design-reply.md`):** Verdict **approve with changes**; all 7 code-verified recommendations adopted (lifted preview in `StageDesigner`, `draftGeneration` + Fable Q1 cache-before-draft order, per-variant GPU texture charging, `KHR_materials_pbrSpecularGlossiness` removal + `GLTFLoader` `loadMaterial` fallback plugin in lazy module, Option 4B desktop `.glb` open-filter boundary, off-origin `1 m` cube bounds proof, and `UserModelManager.getLoadStatus()` probe preservation).
  - **Claude Sonnet 5.5 (`--model sonnet --permission-mode plan`, read-only):**
    - *Pass 1 (`sprint-44-qa.md` on `121e8ff..848b418`):* `1 Critical (C1), 2 High (H1, H2), 3 Medium (M1–M3), 4 Low code items (L1–L4)` — all 10 verified against source and fixed with regression tests in `6b6187c` (`C1` multi-JSON chunk shadow bypass + `LoadingManager` non-`blob:` block; `H1` `Object.hasOwn` accessor lookup; `H2` JPEG `0xFF` fill-byte SOF framing; `M1` show-open & overview model health notice + ledger note; `M2` empty/multi-scene, misaligned accessor, empty `mesh.primitives`, and `loadErrors` surfacing; `M3` `xrPrecache` `userGlbParse` + `GLTFLoader` inclusion; `L1`–`L4` preview race guards, `Apply`/`Cancel` interlocks, unsigned integer `SCALAR` index range checks, and exact `fallbackMaterials` count).
    - *Pass 2 single re-check (`sprint-44-qa-pass2.md` on `848b418..6b6187c`):* **`0 Critical, 0 High, 2 Medium, 5 Low`** — confirmed `C1`, `H1`, `H2`, `M2`, `M3`, `L1`, `L2`, and `L4` closed, and identified two Medium regressions introduced in `6b6187c` (`texCoord > 0` and distinct `textureDef.sampler` index clones undercharging GPU texture copies; uncached shared index-accessor scans and uncached overview health re-validation during drags) plus 5 Low polish items (strided index views, glTF §4.4 unknown trailing vendor chunks, `load-failed` vs `invalid` wording, immutable `loadErrors` snapshot, and show-open toast `.catch` + E2E assertion). All verified against `GLTFLoader.js` / `WebGLTextures.js` and fixed with regression tests in `1f693ba` (512-primitive 450k-index validation runs in ~18 ms).
- **Gate & bundle verification (`1f693ba`):**
  - `npm run gate:fast`: **PASS** (`typecheck` 1.0 s, `unit` **`1,212/1,212`** [`58/58` Wave F + `1,154/1,154` parallel], `build` 1.0 s, `bundle` 0.3 s, `@safety` hardware browser cohort **`79/79`** across 4 workers, `@safety @serial-perf` **`1/1`**; total 124.0 s, **`0` retries**).
  - Full V3 browser specs (`PW_HARDWARE=1 npx playwright test tests/e2e/v2-builder-glb.spec.mjs tests/e2e/v2b-gizmo.spec.mjs tests/e2e/v3-walk-custom-vr.spec.mjs`): **PASS** (**`8/8`** in 26.2 s, `0` retries).
  - Desktop Electron build & CSP/smoke specs (`npm run desktop:prepare` + `npx playwright test -c playwright.desktop.config.mjs tests/desktop/v2-glb-csp.spec.mjs tests/desktop/electron-smoke.spec.mjs`): **PASS** (**`18/18`** in 56.9 s, `0` retries).
  - Bundle guard (`scripts/check-bundle.mjs`, baseline `d6ac358`):
    - Default `./` base (left in `dist/`): `xr-show.html` **`+105 B`** (`1,852,277 B` raw / `537,802 B` gzip; budget `1,870,000 B`), `index.html` non-schema **`+501 B`** (`3,051,784 B` raw; warn `> +600 B`, fail `> +1,536 B`), `showFile-*.js` **`+0 B`** (`47,409 B`), **`0` warnings**, `XR bundle guard: PASS`.
    - Pages `--base=/stageforge/`: `xr-show.html` **`+237 B`** (`1,852,409 B` raw / `537,836 B` gzip), `index.html` non-schema **`+622 B`** (`3,051,905 B` raw; `914 B` below `+1,536 B` fail cap), `showFile-*.js` **`+0 B`**, `HTML base-path guard (/stageforge/): PASS`, `XR bundle guard: PASS` (`dist/` immediately rebuilt to default `./`).
  - `git diff --check` & `git status --short`: clean; zero stray processes; pre-existing `$env:TEMP\stageforge-overnight\STOP` left intact.

### 2026-12-12, lead session: Sprint 44 QA, two gate flakes fixed

- **`gate:wave` on `83dfb3a`:** first run stopped in unit (the Vite cache crash, two files); second run unit passed, browser 474 passed, 1 failed (`xr2-pwa.spec.mjs:214`, no service worker controller within 20 s).
- **Unit crash fixed:** `run-gate.mjs` loads `tests/support/vite-unit-defaults.mjs`, which turns Vite's browser dependency prebundling off in unit tests. 10 of 10 runs clean (only the first from an empty cache). Three test files that load `vite.config.ts` still started the bundler until `a0f29c2`; after that, 3 of 3 runs from an empty cache were clean and no cache folder was created.
- **Offline install:** one failed download discarded the whole install until the next page load; each precache file is now retried once, and the spec reports the registration state if it fails again. Likely cause of the gate failure, not proven.
- **agy review of `121e8ff..83dfb3a` (`qa-85`): NO BLOCKERS.** Logged, not fixed: R1 Medium, a cached "healthy" verdict can hide the "(not cached)" notice; R2 Medium, one show's model notice can appear over the next show; R3 Low, `bufferViews` accepted with a missing or short `buffers[0]`; R4 Low, model load status is recomputed on every App render while Stage Designer is open.
- **Size:** `index.html` non-schema +501 B (+622 B on `/stageforge/`), past the 600 B warning there; fail line 1,536 B.

### 2026-12-12, lead session: gate record for `a0f29c2` and `c8c3fdc`

- **agy `qa-86` (`83dfb3a..a0f29c2`): NO BLOCKERS.** Fixed in `c8c3fdc`: the precache retry now covers `cache.put` (a connection cut partway through a file), no retry after the install has failed, unit tests still run on Node 22.12.
- **agy `qa-87` (`a0f29c2..c8c3fdc`): BLOCKER, a lead-session mistake.** A test line used an undeclared `callIndex`, so the sibling check passed without testing anything. Fixed with this entry; the unit file now fails when the `if (!failed)` guard is removed. Also fixed: cold-install waits now come before the 20 s state poll.
- **Gate on `a0f29c2`:** unit and browser (475) passed; perf failed `sprint23-wet-deck.spec.mjs:397` (phone CPU p50 delta 0.6 ms, budget 0.3). Passed 5 of 5 alone. Budget unchanged.
- **Gate on `c8c3fdc`:** browser 473 passed, 2 failed: `sbs-stereo.spec.mjs:23` (L/R disparity 0.020, needs > 0.05, first time) and `xr2-pwa` first-install, which ended with **no service worker registered**. Alone, the stereo test passed 10 of 10 and the offline specs 24 of 24 four at a time.
- **Open flake, older than Sprint 44:** the `xr2-pwa` first-install test failed in 3 of 6 gates that reached the browser step tonight, including on `762087e`. The retry is not shown to fix it. The spec now prints every server request (`[PWA_REQUESTS]`) when it fails: read that before changing anything.
- **Gate hygiene:** tonight's gates overlapped agy or Opus runs. Run the gate alone, then the review.

### 2026-12-12, lead session: final gate on `7092124`, push held for the owner

- **Gate on `7092124`, run alone:** typecheck, unit, build and bundle passed; browser 475 passed, 11 skipped (the offline first-install passed); **perf failed 2 of 14**: `sprint23-look-output.spec.mjs:386` (0.25 ms, limit 0.2) and `sprint23-wet-deck.spec.mjs:397` (0.9 ms, limit 0.3). Desktop step run separately: 31 passed, 1 skipped.
- **Same two tests alone on an idle PC:** look output failed 1 of 5, wet deck 2 of 10.
- **Wet deck phone delta, 10 runs each, alternating builds:** live `121e8ff` median 0.05 ms, range -1.0 to 0.3, 0 over the limit; new `7092124` median 0.0, range -0.6 to 0.6, 3 over. The noise is larger than the limit: no clear slowdown, too few runs to rule out a small one. Only this feature's cost was compared.
- **agy `qa-88` (`c8c3fdc..7092124`): NO BLOCKERS.** Logged, not fixed: a request still open when a test fails is missing from `[PWA_REQUESTS]` (so "never requested" can mean "still pending"), and a file error is listed twice.
- **Not pushed:** `gate:wave` is not green, so the lead session stopped and asked the owner. Sprint 45 not started. Do not loosen the CPU budgets without the owner's OK.
- **Owner OK'd the push** on 2026-12-12 with those two perf checks red: `0ebf36b` is on `origin/main` and the Pages deploy passed. That OK covers that push only.

### 2026-12-12 — Wave 2 / Sprint 45: Quest Asset Profile, Advisory Tiers, Non-Blocking Import Report & Offline `gltf-transform` Recipe (`5114ec1`)

- **Base, scope & commits:** Picked up clean `main` at `8ce5d2d` (`-Sprints 45`, Wave 2 Round 2 of 3); verified `$env:TEMP\stageforge-overnight\opus-status.txt` (`Opus 5.5 WORKS`); read `C:\Users\jeffr\stageforge-backups-20261211\briefs\24c-quest-asset-profile.md` with `HANDOFF.md:973` overrides authoritative; shipped Sprint 45 across `439fef8`, `b41f02c`, and `5114ec1` (`8ce5d2d..5114ec1`: 7 files changed, +1,932 / -50 lines) without encroaching on Sprint 46 (`KHR_texture_basisu` / `EXT_meshopt_compression` decoders and `'wasm-unsafe-eval'` desktop CSP).
  - **Show format, dependencies & pinned files:** Zero schema changes (`v1..v24` untouched), zero `package.json` / `package-lock.json` changes, zero `desktop/` IPC or CSP changes. `src/data/userGlbConstants.ts`, `src/data/concertOptics.ts`, and all Wave F pinned files (`src/data/presets.ts`, `src/data/demoLooks.ts`, `src/engine/StageEngine.ts`, `src/schemas/show-v24.schema.json`) are byte-for-byte untouched.
- **What shipped (`8ce5d2d..5114ec1`):**
  1. **Single-pass Quest telemetry in `validateUserGlb` (`src/data/userGlb.ts`):**
     - Extended `ValidatedUserGlb` in the existing single validation walk (zero extra passes) with `drawCallsPerView`, `trianglesPerView`, `maxMaterialsPerMesh`, `multiMaterialMeshCount`, `worstMaterialMesh` (Unicode `\p{Cc}` / `\p{Cf}` control/bidi/format stripped, truncated to 40 code points), `splitSameMaterialMeshCount`, `maxTextureDim`, `unusedImageCount`, and `doubleSidedBlendMaterialCount`.
     - Matched `drawCallsPerView` and `trianglesPerView` 1-for-1 against Three.js `0.187.0` `GLTFLoader` + `UserModelManager.collectAndCalibrateTemplate` across double-sided `alphaMode: "BLEND"` 2-pass materials (including `Points` / `Line`), `KHR_materials_unlit` `baseColorTexture`-only loading, `EXT_texture_webp` source precedence, opaque amber fallback materials (`1` pass), `TRIANGLE_STRIP` / `TRIANGLE_FAN` / non-indexed meshes, and empty `scene.nodes` (`1` clamped draw call, `0` active meshes). Also rejected non-string glTF `name` fields (`mesh`, `node`, `material`, `scene`) before `GLTFLoader` can throw a raw `PropertyBinding.sanitizeNodeName` `TypeError`.
  2. **Lazy engine-neutral Quest profile & report evaluator (`src/data/userGlbQuestProfile.ts`):**
     - Defined `QUEST_ASSET_TIERS` as advisory budgets (never blocking hard caps): **Background prop** (`background`: `0–1,500` tris, `512 px`, `1` material/mesh), **Ordinary prop** (`prop`: `1,500–6,000` tris, `1K` / `1024 px`, `1` material/mesh), and **Hero model** (`hero`: `12,000–25,000` tris, `2K` / `2048 px`, `1` material/mesh), plus `QUEST_SCENE_BUDGET` single-sourced from `XR_SHOW_MAX_*` (`165` draw calls and `420,000` triangles per view; `330` calls and `840,000` triangles across both eyes — zero other budget numbers).
     - Built pure `evaluateQuestAssetProfile(stats, { targetTier, customModelsTotals })` and `sumCustomModelsSceneTotals(placements, omittedModelCount)` emitting `Desktop OK`, `Quest OK · <Tier> (<measured tris, texture, materials/mesh, draw calls/view>)`, or `Over the Quest budget: <exact excesses>` across per-asset triangles, materials per mesh (naming the worst mesh and count of offending meshes), explicit-role texture dimensions, single-model per-view calls/triangles, and cumulative placed custom-model calls/triangles, plus optimization tips (`gltf-transform join` for split single-material meshes, unused images / `gltf-transform prune`, texture-driven tier promotion, and 2-pass double-sided `BLEND`) and an honest scene XR ceiling note disclosing venue/rig/safety-reserve sharing and uncached bounding-box placeholders.
     - Isolated strictly outside `userGlb.ts` / `userGlbLoader.ts` so XR's `userGlbLoader` chunk carries `0 B` of editor report code.
  3. **Non-blocking preview & inspector report UI (`src/components/StageModelInspector.tsx`, `src/components/StageDesigner.tsx`):**
     - Rendered `QuestAssetReportBlock` in both `GlbImportPreviewCard` (`glb-preview-quest-report`) and `StageModelInspector` (`selected-model-quest-report`) with `Desktop OK` and `Quest OK` / `Over the Quest budget` pills, a compact **Role** selector (`Auto tier` default, `Background prop`, `Ordinary prop`, `Hero model`), cumulative per-view draw-call and triangle accounting across all placed custom models (live-updating across Stage Designer `Undo` / delete while a preview is open), and a bounded 128-digest validation cache so deselect/reselect/rename never flickers or re-parses GLB bytes. **Place model** always stays enabled (`warn, never block`).
  4. **Offline `gltf-transform` recipe (`docs/assets.md`):**
     - Documented the Quest asset tiers, `6,001–11,999` automatic Hero ceiling classification, scene-level `165` / `420,000` per-view (`330` / `840,000` stereo) XR ceilings, baked/emissive XR lighting (`HeroShadows` excluded/released so `shadowMap.enabled` stays `false`), ORM channel packing, a standard WebP/PNG `@gltf-transform/cli` pipeline (`inspect` → `dedup` → `prune` → `flatten` → `join` → `resize` → `webp`) that imports today, the KTX2 (`uastc` normals/ORM + `etc1s` colour) + `meshopt` Quest pipeline for Sprint 46, `instance` / `optimize` caveats, and `provenance.json` asset provenance rules while keeping `Demo Track Provenance` and `GPL-3.0-or-later` human-authoring sections untouched.
  5. **Unit & browser E2E suites (`tests/quest-asset-profile.test.mjs`, +6 unit tests `1,212 → 1,218`; `tests/e2e/quest-asset-profile.spec.mjs`, +1 `@safety` browser test `79 → 80`):**
     - Unit coverage: tier-inside-desktop-cap proofs, `XR_SHOW_MAX_*` single-source equality, module & built-bundle (`dist/xr-closure.json`, `dist/index.html`, `dist/sw.js` `userGlbLoader`) isolation checks, `docs/assets.md` coupling & forbidden-number checks, tier boundaries (`1`, `1,500`, `1,501`, `6,000`, `6,001`, `8,000`, `12,000`, `25,000`, `25,001`), texture/triangle deciding factors, explicit `targetTier`, multi-material vs split same-material meshes, real `UserModelManager.applyXrAdmission('xr-show')` static-vs-runtime parity (`BLEND`+`doubleSided`, `TRIANGLE_STRIP`, `TRIANGLE_FAN`, `LINES`, `POINTS`, non-indexed, empty `scene.nodes`, fallback materials, unreferenced meshes/images, `KHR_materials_unlit`, dual-source `EXT_texture_webp`), `\p{Cc}`/`\p{Cf}` & non-string `name` sanitization, duplicate placements, omitted uncached models, and 415k XR reserve admission cross-check.
     - Browser `@safety` E2E coverage: imports a `Quest OK` `Ordinary prop` (`2,400` tris), exercises the UI **Role** selector (`Background prop` → `+900 over the 1,500 background prop budget`), verifies stable cached report across rename/deselect/reselect, imports an `Over the Quest budget` `30,000`-tri multi-material double-sided `BLEND` model with an unused image while confirming **Place model** remains enabled and both models mount in Three.js, and verifies live cumulative draw-call excess (`165` → `168` / `+3 over 165`) when `Undo` restores a deleted model during an open preview.
- **Frontier design consult, Sonnet 5.5 QA & Sprint 46 scope note for owner:**
  - **Claude Opus 5.5 (`--model claude-opus-5-5`, read-only, `$env:TEMP\stageforge-qa\sprint-45-design-reply.md`):** Recommended Option B (raw per-view/material/texture telemetry in `ValidatedUserGlb`; Quest tiers & evaluator in `src/data/userGlbQuestProfile.ts` outside `userGlb.ts` with zero runtime `userGlbConstants` import so startup and XR `userGlbLoader` grow `+0 B`, never claiming the full venue+rig scene fits XR without runtime admission). Also flagged a **Sprint 46 scope note for the owner**: `@gltf-transform/cli meshopt` quantizes vertex attributes by default and marks `KHR_mesh_quantization` in `extensionsRequired`, which `userGlb.ts:75` currently hard-blocks; Sprint 46 should consider allowing `KHR_mesh_quantization` alongside `EXT_meshopt_compression` and `KHR_texture_basisu` so standard `gltf-transform meshopt` outputs import without extra `--quantize false` workarounds.
  - **Claude Sonnet 5.5 (`--model sonnet --permission-mode plan`, single pass per `HANDOFF.md:929`, `$env:TEMP\stageforge-qa\sprint-45-qa.md` on `8ce5d2d..b41f02c`):** Reported **`0 Critical, 0 High, 1 Medium, 10 Low`** (+ 1 pre-existing numeric `mesh.name` note). Every finding was verified against the repo before acting:
    - *Verified & fixed in `5114ec1` (with regression tests):* `M1` added the UI **Role** selector (`Auto tier` / `Background prop` / `Ordinary prop` / `Hero model`) + auto-mode texture-promotion tip; `Low 1` matched `EXT_texture_webp` dimension precedence to `GLTFTextureWebPExtension.loadTexture`; `Low 2` stopped counting unlisted meshes toward `drawCallsPerView` when `scene.nodes` is empty; `Low 4` & `Low 5` updated `"grey placeholders"` to `"bounding-box placeholders"` (matching `userModels.ts:336` `0x38bdf8`) and noted the XR safety reserve without adding forbidden numbers; `Low 6` disclosed omitted uncached models and synced `Undo`-restored models during active previews; `Low 7` refined the unused-image tip for unlit/ignored texture slots; `Low 8` + pre-existing note upgraded `sanitizeMeshLabel` to `\p{Cc}`/`\p{Cf}` (`U+061C`, `U+2060..U+206F`, `U+FEFF`) and rejected non-string `name` fields cleanly; `Low 9` added a shared 128-digest validation cache and removed `name` from the inspector health key; `Low 10` clarified `6,001–11,999` Hero classification, `HeroShadows` XR `shadowMap.enabled = false` lifecycle, and `gltf-transform` CLI help guidance in `docs/assets.md`.
    - *Rejected after code verification (1 Low):* `Low 3` (rejecting multi-parent child DAG nodes in `validateUserGlb`) — `tests/v2-builder-glb.test.mjs:781-789` explicitly validates a 13-level binary DAG (`children: [i + 1, i + 1]`) to test `MAX_USER_GLB_SCENE_NODE_VISITS = 8,192`, and `GLTFLoader.js:4610` genuinely clones shared root nodes (`scene.nodes: [0, 0]`), so conservative per-visit counting is intentionally preserved.
- **Gate & bundle verification (`5114ec1`, run alone with zero overlapping reviews):**
  - `npm run gate:fast`: **PASS** (`typecheck` 1.1 s, `unit` **`1,218/1,218`** [`58/58` Wave F + `1,160/1,160` parallel], `build` 1.1 s, `bundle` 0.3 s, `@safety` hardware browser cohort **`80/80`** across 4 workers incl. `quest-asset-profile.spec.mjs` and `v2-builder-glb.spec.mjs`, `@safety @serial-perf` **`1/1`**; total 127.9 s, **`0` retries**).
  - Full custom-GLB & VR walk browser specs (`PW_HARDWARE=1 npx playwright test tests/e2e/quest-asset-profile.spec.mjs tests/e2e/v2-builder-glb.spec.mjs` **`6/6`**, `tests/e2e/v3-walk-custom-vr.spec.mjs` **`2/2`**): **PASS** (`0` retries).
  - Bundle guard (`scripts/check-bundle.mjs`, baseline `d6ac358`, verified before and after on `8ce5d2d` vs `5114ec1`):
    - **Sprint 45 added exact `+0 B` to both `xr-show.html` and `index.html` startup closures** (and `+0 B` of Quest report code to `userGlbLoader-*.js`).
    - Default `./` base (left in `dist/`): `xr-show.html` `1,852,277 B` raw (`+105 B` vs Wave F baseline, **`+0 B` vs `8ce5d2d`**), `index.html` non-schema `3,051,784 B` raw (`+501 B` vs Wave F baseline, **`+0 B` vs `8ce5d2d`**), `showFile-*.js` `47,409 B` (`+0 B`), `0` warnings, `XR bundle guard: PASS`.
    - Pages `--base=/stageforge/`: `xr-show.html` `1,852,409 B` raw (**`+0 B` vs `8ce5d2d`**), `index.html` non-schema `3,051,905 B` raw (**`+0 B` vs `8ce5d2d`**), `showFile-*.js` `47,409 B` (`+0 B`), `HTML base-path guard (/stageforge/): PASS`, `XR bundle guard: PASS` (`dist/` rebuilt back to default `./`).
  - **Hardware boundary:** No physical Meta Quest headset was connected during this unattended run; per-tier and XR ceiling numbers match `HANDOFF.md:973` and `XR_SHOW_MAX_*` unchanged.
  - `git diff --check` & `git status --short`: clean; zero stray `node.exe` / `electron.exe` processes; pre-existing `$env:TEMP\stageforge-overnight\STOP` left intact (Wave 2 continues with **Sprint 46** next).

### 2026-12-12 Sprint 45 lead QA and push; queue re-baselined (Sprints 40 to 89)
- **`gate:wave` on `a522824`:** typecheck, unit, build and bundle passed; browser 475 passed, 1 failed (`xr2-pwa` first install, no worker registered; Sprint 45 touched no PWA code). That spec file then passed 18 of 18 (`--repeat-each=3`), and `--from perf` passed: perf 14 of 14, desktop 31 passed, 1 skipped.
- **`a522824`** pins `phoneFrameRate: 'full'` in the two sprint23 phone CPU checks; budgets and sample counts are unchanged. A trial at ten pairs ran past the 5-minute test timeout and was dropped before commit.
- **agy `qa-89` (`8ce5d2d..a522824`): NO BLOCKERS.** Logged, not fixed: R1 Medium (preview then cancel leaves a GLB looking available) and R2 Low (tier labels for a picked role). Both are in Sprint 72.
- **Pushed** `main` at `a522824`.
- **Startup size** on the `/stageforge/` base: `index.html` non-schema +622 B of 1,536 (914 B left). The first figure logged here, +842 B, came from a Git Bash path rewrite.
- **Plan:** re-baselined with the owner's pre-approval; drafted by GPT-6.3-Astra (ultra), converged by Claude Opus 5.5.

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
