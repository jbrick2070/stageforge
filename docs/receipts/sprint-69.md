# Sprint 69 verification

## Safety coverage

[Reviewed test names by cohort](sprint-69-safety.txt) come from Playwright discovery on the production configuration. Run `node scripts/check-safety-inventory.mjs` to compare the fast gate's two filters with all browser safety titles, reject duplicates, and check the focused Desktop list. Review title changes and new assertions before updating the list with `--write`. Discovery proves selection. The wave log records skips and execution.

- 310 ordinary and 12 serial browser cases cover flash governors including post-processing and offline export, APC40 holds and releases, laser and CO2 effects, blackout, pre-flight, output stops, Viewer and XR isolation, and recovery. Mixed-purpose tests run in full. Five performance cases, six PWA cases and the cold-start XR activation test run with one worker. The PWA fixture builds three releases and primes their caches. Keeping it out of the parallel wave avoids competition with XR startup. The same six cases remain mandatory.
- 22 built Desktop cases cover live-output shutdown, renderer crash, Viewer, CSP, AI bridge, network input, controller, exchange, offline export and XR boundaries. Only loopback and simulated devices are used.

Use the following from PowerShell on ordinary sprints. Keep shared browser-source preparation and serial unit isolation in the gate. For wave ends run `scripts/check-sprint.ps1 -Gate wave` alone.

```powershell
$env:PW_PRODUCTION = '1'
$env:PW_HARDWARE = '1'
npm run gate:fast
# Supply affected spec paths as arrays. Omit empty selections.
npx playwright test @browserSpecs --workers=4 --grep-invert '@safety|@serial-perf'
npx playwright test @browserSpecs --workers=1 --grep '@serial-perf' --grep-invert '@safety'
npm run desktop:prepare:built
npx playwright test --config=playwright.desktop.config.mjs --workers=1 --grep '@safety'
npx playwright test --config=playwright.desktop.config.mjs @desktopSpecs --workers=1 --grep-invert '@safety'
# Finish with the PowerShell Pages check and restore default dist as in check-sprint.ps1.
```

## Phone evidence on the 5080

Production Chrome, one worker, 390 × 844, full pacing, low tier and 4× CDP throttle. The two original CPU tests took 31.3 s at 9f32eef. Look output measured −0.15 ms and wet deck −1.50 ms. Wet deck compared independent medians and had no identical-setting controls.

The first controlled pass was inconclusive. A/A median absolute differences were 3.7 and 2.5 ms. Even a quiet repeat measured 0.6 and 1.7 ms. Restricting the test shell and children to the 275HX performance cores (local mask `0xC03C03`, machine-specific) reduced drift. The first restricted run still flagged 0.35 ms pair dispersion on look output. No thresholds changed. The five focused checks including rendering, structural bypass and positive control then passed in 53.3 s.

| Path | Pairs × frames per arm | On minus off in ms, alternating AB and BA | A/A second minus first in ms | Median / limit in ms |
|---|---|---|---|---|
| Look output | 4 × 90 after 20 warmup | −0.2, −0.1, 0, −1.6 | −0.1, 0, 0.2 | −0.15 / 0.20 |
| Wet deck | 5 × 40 after 10 warmup | −1.9, −1.4, 0.1, 0.1, 0.2 | 0.1, −0.3, 0.2 | 0.10 / 0.30 |

The synthetic 6 ms WebGL delay produced a 7.1 ms regression and was correctly rejected. The initial 1.1 ms control was obscured by noise. Both inconclusive and regression outcomes fail the gate. Inspect the attached JSON for per-window probes and timings. Negative deltas alone do not establish a speedup.

The two CPU cases took 15.6 and 8.9 s in the 17:14 serial cohort. The separate audio mapping comparison straddled the automatic pacing transition (8 to 33 ms despite only 1.5 ms of CPU difference). With both arms pinned to full rate, three focused runs passed the original 8 ms limit using 36 samples at 4× throttle.

The wet-deck structural probes use one frozen simulation instant. The extra pixel comparison uses five predetermined samples per arm with a per-channel median because the same setting can differ by one byte between draws. The single-sample non-bloom pass requires exact identity. Atmosphere reference captures reseed particles and step four fixed ticks per view. Both visual checks passed three consecutive focused runs.

The fast and wave gates check the reviewed manifest and reject statically skipped or expected-failure safety tests. Discovery cannot detect every runtime condition. Seven selected cases require development probes in the production run and one packaged Desktop case requires the installed app. Record these skips separately. Broad tags include UI, paperwork and controller cases that check the output stays off or simulated state remains isolated.

On iDream's 24-thread 275HX only, the runner applies mask 0xC03C03 to serial Playwright children. Both the 17:14 and 17:38 measurements used that mask. The parallel browser workers use normal scheduling.

Cold XR preload, chooser recovery and standalone take upload run with one worker because their readiness depends on shared asset preparation. Their existing conditions and timeouts apply.
