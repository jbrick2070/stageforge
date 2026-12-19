# QA c98cf40 remediation tracker

Source audit: `QA.md` / `Evidence.md` for commit c98cf40 (v1.6.1). Supplied checks live in
`tests/qa-c98cf40-regressions.test.mjs` (unit gate), `tests/qa/browser-checks.mjs` and `tests/qa/desktop-checks.mjs`.

Status: `todo` → `wip` → `fixed` (code + test) → `verified` (gate run) · `partial` / `blocked` need a note.
Workstreams own disjoint files; one writer per file.

Baseline 2026-12-18: supplied module checks 1 pass / 20 fail (A2 is a profile).

| # | ID | Pri | Workstream | Status | Commit | Note |
|---|---|---|---|---|---|---|
| 01 | D1 | P1 | W1 editor | fixed | | slow save overwrites newer save |
| 02 | D2 | P1 | W1 editor | fixed | | opening show deletes unclaimed recovery |
| 03 | B2 | P1 | W2 bundle | fixed | | mapping-only clips lost in portable save |
| 04 | B3 | P1 | W2 bundle | fixed | | discard still replaces live clip |
| 05 | B1 | P1 | W2 bundle | fixed | | swapped trajectory accepted on open |
| 06 | T1 | P1 | W4 desktop + W3 capture | fixed | | desktop cancels anchor downloads |
| 07 | R2 | P1 | W3 capture | fixed | | cancel during finalize still commits |
| 08 | V1 | P1 | W5 live | fixed | | undo revives deleted window share |
| 09 | M1 | P1 | W5 live | fixed | | two MIDI inputs merge MTC |
| 10 | M2 | P1 | W5 live | fixed | | Art-Net receiver keeps listening |
| 11 | D3 | P1 | W1 editor + W4 desktop | fixed | | Walk in VR abandons dirty desk |
| 12 | A1 | P1 | W6 ai | fixed | | audioLtc missing from authored hash |
| 13 | V2 | P1 | W5 live | fixed | | mapped video plays early / survives seek |
| 14 | R1 | P1 | W3 capture | fixed | | recorder cap drops/overflows chunk |
| 15 | X1 | P2 | W7 import | fixed | | XR body stall hangs startup |
| 16 | E1 | P2 | W8 easy | fixed | | Easy width edit erases Pro metadata |
| 17 | S1 | P2 | W3 capture | fixed | | failed shot read wipes other shows |
| 18 | S2 | P2 | W1 editor | fixed | | undo targets wrong venue shots |
| 19 | R3 | P2 | W4 desktop | fixed | | closed window acquires export handle |
| 20 | R4 | P2 | W3 capture | fixed | | video-only export hides audio warning |
| 21 | F1 | P2 | W7 import | fixed | | fountain cache mismatch |
| 22 | V3 | P2 | W5 live | fixed | | projector draw leaks canvas state |
| 23 | I1 | P2 | W7 import | fixed | | quoted ; / tab Finale files fail |
| 24 | I2 | P2 | W7 import | fixed | | single drone point becomes 20 ms |
| 25 | C1 | P2 | W8 easy | fixed | | cable diag calls invalid path compatible |
| 26 | C2 | P2 | W8 easy | fixed | | source port change saves wrong signal |
| 27 | U1 | P2 | W1 editor | fixed | | Pre-flight focus not contained |
| 28 | U2 | P2 | W8 easy | fixed | | blank dimension commits zero; step ignored |
| 29 | A3 | P2 | W6 ai | fixed | | bridge request lands in other show |
| 30 | W1 | P2 | W9 pwa/ci | fixed | | reset removes other deployment caches |
| 31 | Q1 | P2 | W9 pwa/ci | fixed | | prerelease tag picks signed lane |
| 32 | A2 | Perf | W6 ai | fixed | | proposal review rehashes show |
| 33 | B4 | Perf | W2 bundle | fixed | | JSON open parses 4x |
| 34 | C3 | Perf | W8 easy | fixed | | every cable run renders while typing |
| 35 | I3 | Perf | W7 import | fixed | | worker-free CSV path times out |
| 36 | V4 | Perf | W5 live | fixed | | identity quad 128 draws/frame |
| 37 | R5 | Perf | W3 capture | fixed | | web fallback allocates ~2 GiB |
| 38 | W2 | Perf | W9 pwa/ci | fixed | | offline seek loads full track |
| 39 | Q2 | Maint | Phase 4 (all) | fixed | | 44 unused-symbol diagnostics |
| 40 | Q3 | Maint | W8 (ID collector) + W1 (save hook) | fixed | | ID collector + web save queue; desktop saves already serialized by main (revision/stale checks) |
| 41 | Q4 | Maint | W9 pwa/ci | fixed | | release skips packaged startup test |
| 42 | G1 | Suite | W10 engine | fixed | | batch rebuild changes image |
| 43 | G2 | Suite | W10 engine | fixed | | stereo texture budget 37/38 > 26 |
| 44 | G3 | Suite | W10 engine | fixed | | drape textures lost after XR exit |
| 45 | Q5 | Suite | W10 engine | fixed | | cyclorama test finds mesh by color |
| 46 | Q6 | Suite | W10 engine | fixed | | beam test samples fade start |
| 47 | Q7 | Suite | W10 engine | verified | | neon benchmark unpaired |
| 48 | G4 | Suite | W10 engine | unverified | | profiled: no function slower with look output on; benchmark INCONCLUSIVE from machine noise (7 runs here, 3 on 4060); memo reverted (budget) |
| 49 | Q8 | Suite | W9 pwa/ci | fixed | | gate skips dev-only coverage, flaky |

## Additional defects found

| ID | Workstream | Status | Commit | Note |
|---|---|---|---|---|

## Performance before / after

| Item | Before | After | Method |
|---|---|---|---|
| A2 | 33–60 ms per call, 16 MiB take | | supplied profile |
| B4 | 101–113 ms, 4 parses | | 16 MiB fixture |
| C3 | 84,081 elements, 551–672 ms SSR | | 2,048 runs |
| I3 | 10,012 ms timeout, 13,071 yields | | 200k points fallback |
| V4 | 7,680 blits / 60 frames | | identity quad |
| F1 | 204,600 slot reads, 60 tex versions / 60 frames | | mock runtime |
| R5 | ~1.98 GiB projected peak | | estimate |
| W2 | full-track arrayBuffer per range | | synthetic cache |

Resume here: wave gate run 3 (after G4 memo revert for XR budget); then fix gate failures, desktop packaging, CHANGELOG/1.6.2, report. Local commits only.
