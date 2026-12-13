# Sprint 69 verification

## Safety coverage

[Reviewed test names by cohort](sprint-69-safety.txt) come from Playwright discovery on the production configuration. Run `node scripts/check-safety-inventory.mjs` to compare the fast gate's two filters with all browser safety titles, reject duplicates, and check the focused Desktop list. Review title changes and new assertions before updating the list with `--write`. Discovery proves selection. The wave log records skips and execution.

- 312 ordinary and 12 serial browser cases cover flash governors including post-processing and offline export, APC40 holds and releases, laser and CO2 effects, blackout, pre-flight, output stops, Viewer and XR isolation, and recovery. Mixed-purpose tests run in full. Five performance cases, six PWA cases and the cold-start XR activation test run with one worker. The PWA fixture builds three releases and primes their caches. Keeping it out of the parallel wave avoids competition with XR startup. The same six cases remain mandatory.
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


## Wave gates and review

The 17:57 wave run at the Sprint 69 candidate passed 475 ordinary browser cases with 11 skips, 21 serial cases and 31 Desktop cases with one skip. Pages startup deltas were −59 B Studio and +237 B XR. The helper rebuilt default-base dist afterward. The review follow-up automated the inventory and the serial CPU affinity, tightened pixel evidence and moved four cold-start cases into the serial group. The extra prewarm uses 60 warmup and 60 discarded frames. The measured windows and all budgets remain as recorded above.

Sonnet found no Critical or High issues on the Sprint 69 candidate. It found three Medium issues covering inventory enforcement, performance affinity and stderr handling. All were addressed. Gemini's `f0e27e6..f978126` wave review reported no blockers but identified two reproducible recovery regressions. In `8a13749` the desk checkpoint flushes before Viewer switches modes, returning to an active desk ignores its own checkpoint, and confirmed document replacement clears a queued checkpoint for the outgoing document. Browser and Electron dirty-close state accounts for a suspended editor. The two tests failed on the earlier build and passed on the fix in a 12-case run covering Viewer and recovery.

Sonnet follow-up on `f978126..8a13749` gave a clean verdict. Three lower-priority cases remain for Sprint 67: Desktop open can miss a new edit while its main process reads a file after consent, and a Viewer flush that times out can leave an older recovery snapshot or stale media relink metadata. Dirty-close protection remains active for a suspended editor in those cases.

The 19:04 wave run for `8a13749` passed typecheck, units, build and default bundle. Its ordinary browser stage returned 458 passes, 11 skips and 15 failures. The earlier 18:57 serial run passed 23 of 25 after the warmer setup. Look output's +0.40 ms was inconclusive inside the measured noise band. Wet deck's −0.40 ms was inconclusive due to paired dispersion. That evidence is separate from the passing controlled samples above. Do not treat isolated successes as a green final wave. Keep the release held until validated.


For the recovery build, the 19:20 focused selection passed 22 cases, including every test from the four-worker failure list. Built Desktop passed 31 with one skip. The PowerShell Pages build passed at +7 B Studio, +237 B XR and +0 B schema bytes. The default HTML asset base was restored and checked.

The 19:24 final serial run on `8a13749` passed 24 of 25. Look output measured −0.10 ms against 0.20 ms and wet deck measured 0.00 ms against 0.30 ms. The deliberate regression was rejected. Atmosphere measured +0.50 ms against its 0.20 ms limit. Retain the raw AB/BA window evidence in `gate-wave-20261212-192456.log`. Validate atmosphere separately from the look-output and wet-deck cases during Wave A follow-through. The final gate and push are pending.


## 19:30 scheduled follow-through

Atmosphere passed three focused runs on the unchanged recovery build at +0.10, −0.20 and +0.20 ms. The next four-worker wave run had one browser failure. The SBS screenshot sampled a dim transition. Commit `261a270` seeks three seconds into Main drop and waits for fresh full-SBS frames before capturing. The four-worker focused repeat passed four matches, and Sonnet returned CLEAN. Sonnet noted that an upper time bound would additionally detect a broken seek if the show had already reached the same section. The test currently validates the expected section, minimum time and two fresh frames, and all existing stereo assertions apply.

The resumed four-worker browser stage passed 473 tests with 11 skips (`gate-wave-20261212-194106.log`). An Astra-recommended four-block CPU affinity diagnostic confirmed the renderer and GPU child processes inherited the eight performance-core mask, verified using Windows CPU-set efficiency classes. Both pinned blocks passed both phone tests. Unrestricted blocks each had one inconclusive result. This supports the existing mask on this host and also shows why isolated passes cannot substitute for the full serial stage.

| Affinity block | Look output median / A/A / MAD in ms | Wet-deck median / A/A / MAD in ms |
|---|---|---|
| Unrestricted 1 | +0.10 / 0.30 / 0.20 | +0.10 / 0.20 / 0.50, inconclusive |
| Performance cores 2 | 0.00 / 0.30 / 0.05 | −0.10 / 0.00 / 0.20 |
| Performance cores 3 | +0.20 / 0.10 / 0.15 | 0.00 / 0.20 / 0.20 |
| Unrestricted 4 | +0.10 / 0.40 / 0.25, inconclusive | +0.20 / 0.20 / 0.10 |

The latest serial stage (`gate-wave-20261212-195626.log`) passed 24 of 25. Atmosphere passed at −0.30 ms. Look output passed at +0.05 ms. Wet deck measured −0.20 ms against the +0.30 ms budget, with A/A median absolute drift of 0.50 ms above its 0.45 ms ceiling. The deliberate regression was detected at +6.80 ms. The remaining blocker is wet-deck measurement repeatability in the serial cohort. Keep the collected JSON at `%TEMP%/wave-a-affinity-*.json` and the failure artifacts at `%TEMP%/wave-a-failed-195626` for diagnosis. Push and Sprint 83 remain pending.


## Final validation

A diagnostic kept the 22 other serial cases together, then relaunched Chrome for the two paired phone checks. All passed. The fresh-process check measured −0.15 ms for look output and 0.00 ms for wet deck, with wet-deck A/A at 0.30 ms. That supports a fresh browser boundary after the heavier serial cases. It does not establish which resource in the reused browser contributed the earlier noise.

`7381db6` puts the two paired tests and their deliberate regression in a second one-worker invocation with a fresh Chrome process. Both invocations share the same prepared fixtures. The inventory verifies that every serial test runs once, and Sonnet cleared the selection and failure propagation. The 19:41 browser pass remains applicable because the change only partitions cases already excluded from that stage.

The 20:38 gate log `gate-wave-20261212-203815.log` recorded 22 other serial passes and three phone passes, then 31 Desktop passes and one packaged-only skip. Atmosphere measured +0.10 ms. Both paired phone medians were −0.10 ms, with identical-setting medians 0.20 ms for look output and 0.30 ms for wet deck. The +6.30 ms synthetic regression was rejected. The PowerShell Pages check passed at +7 B for Studio, +237 B for XR and +0 B for schema. The default build was restored. Combined with the preceding clean typecheck, units and build on the same application source, the 473-pass four-worker run and the Wave A review plus Sonnet follow-ups, this clears Wave A for release.
