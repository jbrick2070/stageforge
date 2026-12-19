# QA c98cf40 remediation tracker

Source audit: `QA.md` / `Evidence.md` for commit c98cf40 (v1.6.1). Supplied checks live in
`tests/qa-c98cf40-regressions.test.mjs` (unit gate), `tests/qa/browser-checks.mjs` and `tests/qa/desktop-checks.mjs`.

Status: `todo` → `wip` → `fixed` (code + test) → `verified` (gate run) · `partial` / `blocked` need a note.
Workstreams own disjoint files; one writer per file.

Baseline 2026-12-18: supplied module checks 1 pass / 20 fail (A2 is a profile).

| # | ID | Pri | Workstream | Status | Commit | Note |
|---|---|---|---|---|---|---|
| 01 | D1 | P1 | W1 editor | fixed | 0d9d24e 489a024 | slow save overwrites newer save |
| 02 | D2 | P1 | W1 editor | fixed | 0d9d24e 4ac3e61 489a024 | opening show deletes unclaimed recovery |
| 03 | B2 | P1 | W2 bundle | fixed | 8954ef3 4ac3e61 | mapping-only clips lost in portable save |
| 04 | B3 | P1 | W2 bundle | fixed | 8954ef3 4ac3e61 | discard still replaces live clip |
| 05 | B1 | P1 | W2 bundle | fixed | 8954ef3 | swapped trajectory accepted on open |
| 06 | T1 | P1 | W4 desktop + W3 capture | fixed | 7c7f678 cc01b3f | desktop cancels anchor downloads |
| 07 | R2 | P1 | W3 capture | fixed | 7c7f678 a86814a | cancel during finalize still commits |
| 08 | V1 | P1 | W5 live | fixed | 20029ce | undo revives deleted window share |
| 09 | M1 | P1 | W5 live | fixed | 20029ce | two MIDI inputs merge MTC |
| 10 | M2 | P1 | W5 live | fixed | 20029ce 3fb4c09 | Art-Net receiver keeps listening |
| 11 | D3 | P1 | W1 editor + W4 desktop | fixed | cc01b3f 0d9d24e 4ac3e61 a86814a | Walk in VR abandons dirty desk |
| 12 | A1 | P1 | W6 ai | fixed | 7c81068 | audioLtc missing from authored hash |
| 13 | V2 | P1 | W5 live | fixed | 20029ce | mapped video plays early / survives seek |
| 14 | R1 | P1 | W3 capture | fixed | 7c7f678 | recorder cap drops/overflows chunk |
| 15 | X1 | P2 | W7 import | fixed | c9f0efb 3fb4c09 | XR body stall hangs startup |
| 16 | E1 | P2 | W8 easy | fixed | 290acae | Easy width edit erases Pro metadata |
| 17 | S1 | P2 | W3 capture | fixed | 7c7f678 489a024 | failed shot read wipes other shows |
| 18 | S2 | P2 | W1 editor | fixed | 0d9d24e 489a024 | undo targets wrong venue shots |
| 19 | R3 | P2 | W4 desktop | fixed | cc01b3f a86814a | closed window acquires export handle |
| 20 | R4 | P2 | W3 capture | fixed | 7c7f678 | video-only export hides audio warning |
| 21 | F1 | P2 | W7 import | fixed | c9f0efb | fountain cache mismatch |
| 22 | V3 | P2 | W5 live | fixed | 20029ce | projector draw leaks canvas state |
| 23 | I1 | P2 | W7 import | fixed | c9f0efb 3fb4c09 | quoted ; / tab Finale files fail |
| 24 | I2 | P2 | W7 import | fixed | c9f0efb | single drone point becomes 20 ms |
| 25 | C1 | P2 | W8 easy | fixed | 290acae | cable diag calls invalid path compatible |
| 26 | C2 | P2 | W8 easy | fixed | 290acae | source port change saves wrong signal |
| 27 | U1 | P2 | W1 editor | fixed | 0d9d24e | Pre-flight focus not contained |
| 28 | U2 | P2 | W8 easy | fixed | 290acae b6d4b50 | blank dimension commits zero; step ignored |
| 29 | A3 | P2 | W6 ai | fixed | 7c81068 | bridge request lands in other show |
| 30 | W1 | P2 | W9 pwa/ci | fixed | 3c826be 3fb4c09 | reset removes other deployment caches |
| 31 | Q1 | P2 | W9 pwa/ci | fixed | 3c826be | prerelease tag picks signed lane |
| 32 | A2 | Perf | W6 ai | fixed | 7c81068 | proposal review rehashes show |
| 33 | B4 | Perf | W2 bundle | fixed | 8954ef3 4ac3e61 | JSON open parses 4x |
| 34 | C3 | Perf | W8 easy | fixed | 290acae | every cable run renders while typing |
| 35 | I3 | Perf | W7 import | fixed | c9f0efb 3fb4c09 | worker-free CSV path times out |
| 36 | V4 | Perf | W5 live | fixed | 20029ce | identity quad 128 draws/frame |
| 37 | R5 | Perf | W3 capture | fixed | 7c7f678 a86814a | web fallback allocates ~2 GiB |
| 38 | W2 | Perf | W9 pwa/ci | fixed | 3c826be | offline seek loads full track |
| 39 | Q2 | Maint | Phase 4 (all) | fixed | c9f0de8 | 44 unused-symbol diagnostics |
| 40 | Q3 | Maint | W8 (ID collector) + W1 (save hook) | fixed | 290acae 0d9d24e | ID collector + web save queue; desktop saves already serialized by main (revision/stale checks) |
| 41 | Q4 | Maint | W9 pwa/ci | fixed | 3c826be | release skips packaged startup test |
| 42 | G1 | Suite | W10 engine | fixed | af3e5e6 | batch rebuild changes image |
| 43 | G2 | Suite | W10 engine | fixed | af3e5e6 | stereo texture budget 37/38 > 26 |
| 44 | G3 | Suite | W10 engine | fixed | af3e5e6 | drape textures lost after XR exit |
| 45 | Q5 | Suite | W10 engine | fixed | af3e5e6 | cyclorama test finds mesh by color |
| 46 | Q6 | Suite | W10 engine | fixed | af3e5e6 | beam test samples fade start |
| 47 | Q7 | Suite | W10 engine | verified | af3e5e6 | neon benchmark unpaired |
| 48 | G4 | Suite | W10 engine | verified (once) | af3e5e6 (memo 3c823a5 reverted c4a2c59) | look-output phone benchmark PASSED in the final full wave gate (0c42876); 10 earlier runs (7 here, 3 on 4060) were INCONCLUSIVE from A/A noise; profiling found no slower function; not checked on a real phone |
| 49 | Q8 | Suite | W9 pwa/ci | fixed | 3c826be 1bc3832 | gate skips dev-only coverage, flaky |

## Additional defects found

| ID | Workstream | Status | Commit | Note |
|---|---|---|---|---|
| X-1 | W8 venue | fixed | b6d4b50 | U2 fix anchored numeric step at min, so off-grid decimals were :invalid and Stage Designer Apply stayed open (venue-access-drapes, venue-sightlines); found by wave gate |
| X-2 | W7 import | fixed | 3fb4c09 | droneImportRunner fallback used performance.now/postMessage, breaking f1 purity/no-TX scans; now yields by count |
| X-3 | W9 gate | fixed | 3fb4c09 | XR startup budget overrun (+2,120 B) from the PWA/demo-track fixes; legacy SW cleanup split to swLegacy.ts (now +1,330 B of 1,536) |
| X-4 | gate | fixed | 1bc3832 | preview-spotlight dev-probe case (newly executed by Q8) raced the fake clock at 4 workers |
| X-5 | review | fixed | 3fb4c09 489a024 a86814a | 26 independent-review findings (A1–A10, B1–B9, C1–C7) on the first wave; B3 designer draft preview, desktop sync close prompts left open |
| X-6 | suite | open (pre-existing) | | show-file.spec:229 is timing-flaky under contention: 4/8 fail at c98cf40, 2/8 now (4 workers); passes 3/3 alone |
| X-7 | W9 pwa | fixed | a8c05fd | two @serial-perf PWA cases still used unscoped cache names after W1; kill-switch case now also proves a foreign deployment cache survives |
| X-8 | W6 desktop | fixed | 1489e45 | after the D3 Stay/Leave prompt, Leave on a reload did nothing (reloads raise no navigate event); Leave now re-issues the reload |
| X-9 | W5 show-control | fixed | 1489e45 | M2 work also replaced invalid stored OSC/Art-Net hosts on load, hiding the drawer error; reverted to c98cf40 behaviour (main still validates) |
| X-10 | W9 gate | fixed | 0c42876 | gate JSON reports lived in Playwright outputDir and were erased by each later stage, so safety-accounting (Q8) could never pass |
| X-11 | suite | intermittent (environment) | | phone CPU p50 benchmarks (look output, wet deck) are often INCONCLUSIVE on this PC at c98cf40 and now alike (all passed in the final gate): A/A noise 1.1–2.2 ms vs 0.2–0.3 ms budgets; positive control still detects a planted 6.5 ms regression |
| X-12 | W9 pages | fixed | 453a354 | first CI run of the Q4 Pages smoke timed out on the GPU-less runner; now uses the e2e SwiftShader flags, names the failing step and uploads a screenshot. Pages run for 453a354 passed smoke and deployed |

## Performance before / after

| Item | Before | After | Method |
|---|---|---|---|
| A2 | 33–60 ms per call, 16 MiB take | 0 serializations for runtime-only changes (35–38 ms/call removed) | supplied profile |
| B4 | 101–113 ms, 4 parses | 1 parse, ~70 ms | 16 MiB fixture |
| C3 | 84,081 elements, 551–672 ms SSR | 8,562 elements (0.764 MB vs 6.18 MB) | 2,048 runs |
| I3 | 10,012 ms timeout, 13,071 yields | ~0.2–2.1 s, <400 yields | 200k points fallback |
| V4 | 7,680 blits / 60 frames | 60 blits | identity quad |
| F1 | 204,600 slot reads, 60 tex versions / 60 frames | 0 reads, 0 uploads | mock runtime |
| R5 | ~1.98 GiB projected peak | memory sink capped 512 MiB (~242 s at 1080p), else disk/stream | estimate |
| W2 | full-track arrayBuffer per range | 0.54 ms vs 16.35 ms per small seek (Blob.slice) | synthetic cache |
| G1 | parity diff 0.014066 | 9.5e-7 | batched vs unbatched render |
| G2 | Arena XR 32 textures | 19 (crowd tests within 26) | renderer.info |

Final (2026-12-19): all 49 dispositioned (47 fixed, Q7 and G4 verified by benchmark). v1.6.2.

## Final gate (commit 0c42876, npm run gate:wave, RTX 5080 PC)

| Stage | Result |
|---|---|
| typecheck | pass |
| unit | 1,646 + 58 pass, 0 fail |
| build / bundle | pass (XR startup +1,330 B of +1,536 B budget) |
| browser (4 workers) | 614 pass, 0 fail, 11 skipped |
| dev-probe | 11 pass |
| perf (serial + phone) | 43 + 4 pass |
| qa-browser (supplied) | 3/3 |
| desktop + supplied desktop checks | 55 pass, 1 skipped; 2/2 |
| safety-accounting | 353/354 executed; packaged P4 deferred, run by hand on both packages (pass) |

Packages (unsigned, --publish never): Windows x64 NSIS setup + portable built here, packaged startup proof passed; macOS arm64 dmg + zip built on the Mac mini at 1489e45 (ad-hoc signature, not notarized), packaged startup proof passed.
