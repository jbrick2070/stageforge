# Changelog

All notable releases of StageForge 3D are documented here.

## [1.6.2] — QA c98cf40 remediation (reliability, data safety, performance)

Fixes the 49 findings of the c98cf40 audit (see `docs/qa-c98cf40-tracker.md` for per-finding status, tests and commits). No schema changes; v1–v24 show files and older bundles still open.

### Fixed — data loss and wrong output
- **Saves (D1):** browser saves to the same file are serialized; an older slow save can no longer overwrite a newer one, and only the current successful commit clears the unsaved flag. Editing during a save still writes the earlier version and keeps the show marked unsaved.
- **Recovery (D2, D3):** opening another show no longer deletes an unclaimed recovery from a closed tab, and the new show keeps checkpointing. Walk in VR from a dirty desk needs a matching checkpoint or an explicit discard; the desktop app asks Stay/Leave without freezing output.
- **Bundles (B1–B4):** opening a bundle verifies drone trajectory assets (role, ID, SHA-256, size); clips used only by AV mappings are carried, reported missing and relinkable; Discard in the designer no longer replaces a live clip; plain JSON opens parse once.
- **Desktop exports (T1, R2, R3, R4):** PNG stills, recordings and controller presets are saved through confirmed routes and report success only after completion; Cancel during finalization cannot commit a file; closed windows cannot acquire export handles; video-only exports show the missing-audio notice and saved filenames.
- **Live inputs (M1, M2, V1, V2):** MIDI timecode is decoded per input with source locking; turning off Art-Net timecode always releases the receiver; Undo cannot revive a deleted window share; mapped video holds at zero until its first cue, including after seeks.
- **AI bridge (A1, A3):** Audio LTC edits stale pending proposals; requests stay pinned to the show they arrived in.
- **Recorder (R1):** the hard size cap covers every chunk including the final flush.

### Fixed — reliability
- XR startup times out on a stalled demo-track body (X1); Easy Build refuses rigs whose Pro metadata it would erase (E1); camera-shot storage survives failed reads and follows Undo (S1, S2); drape textures resolving in XR survive exit (G3); fountain history is preserved (F1); projector draw failures restore canvas state (V3); Finale CSV with quoted `;`/tab delimiters imports (I1); single-sample drones keep their time (I2); cable diagnostics and new-run signals are correct (C1, C2); Pre-flight traps focus and closes on Escape (U1); Leave after the desktop unsaved-changes prompt now completes a reload; numeric venue fields no longer commit zero when cleared and honour their step (U2); offline caches are scoped per deployment (W1); release tags are parsed strictly (Q1).

### Performance
- Proposal review no longer reserializes the show on render (A2: 35–38 ms per call → 0 serializations for runtime-only changes).
- Identity projector quads draw once per frame (V4: 7,680 → 60 blits per 60 frames).
- Worker-free drone CSV fallback completes 200,000 points in ~0.2–2 s instead of timing out at 10 s (I3).
- Fountain idle frames: 204,600 slot reads and 60 texture uploads per 60 frames → 0 (F1).
- Cable book renders 50 runs per page (C3: 84,081 → 8,562 SSR elements for 2,048 runs).
- Offline seeks slice a Blob instead of copying the track (W2: 16.35 → 0.54 ms per small seek, 16 MiB entry).
- Web export memory sink is chosen by projected size and paged (R5); batched render parity restored (G1: 0.014066 → 9.5e-7); XR renderer textures within budget (G2).

### Tests and tooling
- Supplied audit checks live in `tests/qa/` and run in the wave/ship gates; ~100 new unit tests and new Playwright/desktop cases.
- `noUnusedLocals` and `noUnusedParameters` enabled (Q2: 42 diagnostics → 0).
- Gate: `@dev-probe` coverage step, executed-safety accounting, 4-vs-1 worker parity mode, JSON reports kept in `gate-reports/` (Q8). Release workflow proves the packaged app starts before upload; Pages runs a base-path smoke (Q4).

### Known open items
- G4 (phone look-output CPU budget): the controlled benchmark passed in the final wave gate but was inconclusive in 10 earlier runs from machine noise; not checked on a real phone.
- `show-file.spec:229` (Sprint 43 async schema guards) stays timing-flaky under 4-worker load; it fails as often at c98cf40 and passes alone.
- Signing, notarization, store submission and physical headset/phone/MIDI/DMX checks were not performed.

## [1.6.1] — Wave G (Gate Reliability & Shared Studio Timeline Overview)

### Changed
- **Shared Lazy Studio Timeline Overview (`G2`):**
  - Extracted presentation-only [TimelineOverview.tsx](src/components/TimelineOverview.tsx) (`TIMELINE_OVERVIEW_SENTINEL`) shared exclusively by the already-lazy Camera Track (`src/components/CameraTrackPanel.tsx`) and Spectacle (`src/components/spectacle/SpectacleBuilderPanel.tsx`) console panels, eliminating duplicated visual timeline rail code while preserving each panel's native time formatting (`65.0s` vs `01:05`), inert empty-rail behavior, and existing Studio seek callbacks.
  - Added explicit accessible marker names (`aria-label`) and unclipped keyboard `:focus-visible` outlines (`overflow: visible`) using pure inline styles (`+0 B` startup JS and `+0 B` startup CSS across both `/` and `/stageforge/` builds; guarded against startup leakage in `scripts/check-bundle.mjs`).
- **Gate Reliability & Deterministic Test Hygiene (`G1`):**
  - Partitioned `npm test` via `scripts/run-gate.mjs unit` to run the two strict sub-second CPU-budget suites (`tests/f4-drones.test.mjs` and `tests/f6-lagoon.test.mjs`) serially (`--test-concurrency=1`) before the parallel unit cohort without weakening any correctness or timing threshold across local gates or CI.
  - Split `gate:fast` in `scripts/run-gate.mjs` into parallel `@safety` (`--grep-invert @serial-perf --workers=4`) and isolated `safety-serial` (`@safety` ∩ `@serial-perf`, `--workers=1`) so `d7-lux-overlay.spec.mjs` never runs contended.
  - Replaced refresh-rate-dependent 6-frame waits in `tests/e2e/e1-cinematic-depth.spec.mjs` with bounded graphics-preset readiness polling plus deterministic `stepAndReadLuminance(250)` steps, and wrapped CDP 4× CPU throttling in `tests/e2e/sprint23-atmosphere.spec.mjs` inside `try / finally` after page load with all original numerical thresholds preserved.

### Guardrails
- Zero changes to all 4 frozen files (`src/data/presets.ts`, `src/data/demoLooks.ts`, `src/engine/StageEngine.ts`, `src/schemas/show-v24.schema.json`), `src/App.tsx`, `src/components/BottomConsole.tsx`, `src/index.css`, `src/data/showFile.ts`, `src/spectacle/`, `src/capture/`, `src/xr/`, or `desktop/` runtime/IPC code; Wave F (`v1.6.0`) real-hardware XR, 3-GPU, and 360 s export receipts remain authoritative for the untouched renderer/governor/export pipeline.
- Startup closures unchanged (`+0 B` vs `v1.6.0`): `/` `index.html` non-schema **`+1,082 B`** / `xr-show.html` **`1,852,172 B`** (`-3,207 B`); `/stageforge/` `index.html` non-schema **`+1,203 B`** / `xr-show.html` **`1,852,304 B`** (`-3,075 B`).

---

## [1.6.0] — Desktop 1.2 / Wave F (Full-Show Spectacular: Flames, Fountains, Fireworks, Drones, Audio LTC & Lagoon Nocturne)

> **VIRTUAL PREVIEW — NOT A FIRING / FLIGHT SYSTEM.** All Wave F spectacle systems are strictly preview-only with structural zero-TX import-graph enforcement (`FL1`), receive-only DMX preview (off by default), and permanent preview disclaimers.

### Added
- **Show `v24` Spectacle Foundation & Consistent Studio Authoring (`F1`):**
  - Additive frozen schema `show-v24.schema.json` with strict write-lowest (`v1..v23` byte-identical when no spectacle/LTC content is authored), bundle asset role `'drone-trajectory'`, semantic validator, Undo/Redo, clipboard remapping, show merge, recovery, AI validator, and XR handoff integration.
  - Planet Coaster / Planet Zoo-style authoring infrastructure (`src/data/spectacleEdit.ts`, lazy `SpectacleBuilderPanel.tsx`): unified dark-glass studio palette matching StageForge's TopBar, Rig Builder, and Console; 5-tile color-coded Build Catalog, single-row Placed Fixture Browser with name search, unified Inspector (`Identity · Transform · Actions` + 3D Transform Gizmo Move/Rotate + Duplicate/Delete/Undo/Redo), clickable visual Show Timeline marker bars in both Spectacle & Camera Track panels, and responsive 2-column subsystem editors on **any** venue.
  - Planet Zoo–style hands-free 3D viewport flight in Studio (`src/engine/viewportNav3d.ts`): direct `WASD` / `↑↓` horizontal movement and `Q` / `E` straight vertical descent/ascent in 3D space (with `Shift` 2.5× fast fly and no mouse-button hold required), while preserving `Shift+S` Strobe, `Shift+D` Motor Drop, and `←`/`→` cue navigation.
  - Detroit 7-Act Concert rigs (`src/data/concertSetlist.ts`) now carry complete verified `(catalogId, dmxMode, dmxChannels)` metadata with conflict-free U1–U2 first-fit-decreasing packed DMX universes across all 7 acts so session recovery autosave, Show JSON save, and default 2-universe `parseRigJson` round-trip cleanly with 0 conflicts or drift, plus a **Dismiss** control on the recovery alert banner; 360° XR landing (`src/xr/XrShowApp.tsx`) no longer exposes or advertises offline audio download controls.
  - Shared single room flash governor (`FL5`, `<= 3 Hz`, forced protected preview while Wave F active), authoritative blackout gate (`FL4`, exact `0.00` pixels), pre-draw WebXR per-eye admission guard (`FL3`), and purity/no-TX structural test suites.
- **Stage Flames & Dancing Fountains (`F2`):**
  - Single flame projectors & multi-nozzle bars (`<= 64` expanded nozzles) with warm crowd spill integrated into existing crowd lighting (`0` new `THREE.Light`s) and optional RX-only 2-channel arm+fire DMX preview.
  - Dancing fountain jets (`arc`, `shooter`, `fan`, `mist`, `<= 96` expanded jets) with valve-lag wave propagation, choreography pattern library (`unison`, `chase`, `wave`, `pulse`), and up to `32` underwater RGBW lights matching fixture color parity, plus XR-lite pools (`<= 2` draws / `<= 384` tris).
- **Fireworks, Finale3D CSV & Acoustic Speed-of-Sound Delay (`F3`):**
  - All 9 procedural shell families (`peony`, `chrysanthemum`, `willow`, `brocade`, `crossette`, `mine`, `comet`, `ring`, `palm`) in a `24,576`-star GPU pool (`<= 4,000` shells/show), plus XR-lite (`<= 1` draw / `<= 1,024` tris).
  - Worker-isolated streaming RFC 4180 CSV importer supporting StageForge Simple & Finale3D Generic CSV (ignition-time and effect-time, UTF-8/UTF-16LE) with atomic commit and explicit report.
  - Deterministic 16-grain procedural boom bank (`8.79 MiB` / `9,216,000 B`) with speed-of-sound delay (`t_sound = burst + d/c`, live `±10 ms` + deterministic offline mix `<= 256 MiB` preflight).
- **Drone Swarm, Procedural Formations & Skybrush (`F4`):**
  - Up to `2,048` light drones (`<= 1.0 ms` CPU/frame, `<= 32 KiB`/frame upload, XR-lite `<= 1` draw / `<= 512` tris) with validated v1 `.sf-trajectory` binary format and `sf-formations-1` planner (`grid`, `ring`, `sphere`, `heart`, `star`, `arch`, `text`).
  - Worker-isolated continuous analytical clearance QA (`FL8`, `Preview QA only — not flight certification`) and Skybrush `.skyc` / `.skyb` v1–v2 / CSV ZIP importers with bounded inflate guards and atomic reports.
- **Audio LTC Timecode Decode & Chase (`F5`):**
  - Studio/Desktop-only (`0 B` in `xr-show.html`) bi-phase mark LTC decoder (`24 / 25 / 29.97 DF / 30 fps` @ `44.1 / 48 / 96 kHz`), live AudioWorklet chase (RX-only, off by default, first-locked source pinning, `300 ms` FREEWHEEL / `1,000 ms` STOPPED), LTC channel exclusion from audio output/FFT/exported mix, and frame-exact (`±0` frame) offline `ltcTrackMap` export.
- **Outdoor Lagoon Waterfront Venue, Blank Lagoon Canvas & Flagship Show "Lagoon Nocturne" (`F6`):**
  - Lazy deterministic `180 × 120 m` Lagoon waterfront venue (`src/spectacle/venue/lagoonVenue.ts`: analytic ripple water, shoreline promenade, floating barge & pontoons, 45 m castle/arch backdrop, instanced trees & horizon skyline, 1,800-star seeded night sky; `0` new lights, `0` new RTs, `farClipM: 690 m`, restoring the prior camera far clip when disabled — `220 m` on standard venues).
  - **Blank Lagoon Canvas** sandbox & **Lagoon Nocturne** 360 s / 5-act flagship show (`48` moving heads, `6` overhead lasers `audienceScan: false`, `3` LED screens [`1` main + `2` side wings], `48` flame nozzles, `64` fountain jets, `32` underwater lights, `5` shore firework racks, `600` shells across all 9 families, `1,000` drones morphing `grid → heart → star → "LAGOON"` in Act 4 with `arch` arriving at `352 s` in Act 5, exact blackout `358–360 s`), wired into both Studio and `xr-show.html` Walk in VR.
  - Full documentation (`docs/spectacle.md`) and real-hardware qualification receipts bound to full recursive built `dist/` manifest `d4d2508e8f82d9d57f28938e0f3b214e7d406c350dc85805bc515a341d1edade` and `servedEntrySha256` `bd7bc40af006baa82a5d65874620f172e897337e129e019d4d4e95e5b71430dc`: stereo WebXR per-eye budget (`docs/receipts/xr-budget-F6.json`: Lagoon peak `109` calls / `258,392` tris per eye vs real effects-suppressed measured base `106` / `257,548` across all 5 acts, existing Signal Tower `141` / `398,930` & real Detroit Act 5 `detroit-act-5` / `actIndex: 4` / Hart Plaza Waterfront Festival Rig `129` / `411,620` verified pre- and post-sample against authoritative `resolveConcertActStage(DETROIT_CONCERT_ACTS[4])` `<= 165 / 420,000`, all 5 spectacle subsystems, `xrLevel: 0`, and expected `activePrograms` verified on every act with unmasked `WEBGL_debug_renderer_info` read directly from the XR stereo page), audio-on double consecutive 360 s / 60 fps (`21,600 × 2` frames @ `640×360`) deterministic export & Float64 canonical 8×8 `renderProbe` flash receipt (`docs/receipts/wave-f-export-qualification.json`: `0` mismatched frames, `21,480 / 21,480` lit frames, `600 / 600` firework booms mixed across both passes, `3 Hz` general / `3 Hz` red / `1 Hz` whole-frame `<= 3 Hz`, `0/0` authored blackout across `120 / 120` frames, `2,911,301 B` ordinary-host Act 5 finale `282–285 s` WebCodecs `mp4`/`avc1.640028`/`aac` `1280×720` `180`-frame smoke spanning audible DemoScore steps `16..40` at `volume: 0.72` & `14` booms), and 3-machine GPU matrix (`docs/receipts/wave-f-gpu-matrix.json`: RTX 5080, RTX 4060, Apple M6 across exact WebGL `gl.drawingBufferWidth/Height` `1920×1080` / `2560×1440` / `3840×2160` buffers on verified authored Act 5 `starburst`/`tunnel`/`prog-act5-grand-finale` with cross-machine `servedEntrySha256` `bd7bc40af006baa82a5d65874620f172e897337e129e019d4d4e95e5b71430dc`; all 9 Cinematic rows `<= 221.5 MiB` `EL8 <= 256 MiB`, `venueGeometryBytes = 308,116 B <= 8 MiB`, Balanced rows reporting legacy EffectComposer RT memory separately with `el8BudgetApplicable: false`).

### Bundle & Packaging Guardrails
- `index.html` non-schema startup delta: **`+1,082 B`** root / **`+1,203 B`** `/stageforge/` (within `<= +1,536 B` cap).
- `xr-show.html` static startup closure: **`1,852,172 B`** (`-3,207 B` root) / **`1,852,304 B`** (`-3,075 B` `/stageforge/`, well below `1,870,000 B` ceiling and `<= +1,536 B` delta cap; `0 B` of Wave F runtime/importers/LTC/Lagoon in startup closure).
- Desktop 1.2 (`v1.6.0`) rebuilt from the qualified source tree with zero runtime `node_modules` in `app.asar` and permissive SPDX licenses only (full recursive web `dist/` manifest SHA-256 `d4d2508e8f82d9d57f28938e0f3b214e7d406c350dc85805bc515a341d1edade`):
  - **Windows (`win-x64`):** full recursive renderer manifest `422dca3e1b11410933770f8887aa5e17b51e80eab52eb712097cf0bc662c8900`, `app.asar` `2849969e520e6a09575c2bf41eb558c7e1a97419954820661896f350b95a1a74` (`85,665,443 B`), `StageForge-1.6.0-win-x64-setup.exe` `2edaa4611b3f623fd64fc20d1dd51895f240f5ef431a512698e366dca8af046a` (`193,279,419 B`), `StageForge-1.6.0-win-x64-portable.exe` `365ff73e818d7e8d0845cdd733c3915ef31e64380081329d6280c1db63a756a4` (`181,872,940 B`).
  - **macOS (`mac-arm64`):** full recursive renderer manifest `2feefce8c6fda173ad637fa627c0f05e8e8cec30ac906fa4b4dd6addda1f34d4`, `app.asar` `c6fdea60693f96b8cdf23509db3ef316408196e5f9eb436fdc3a58409a98645b` (`85,669,254 B`), `StageForge-1.6.0-mac-arm64.dmg` `545c3cde0ffb1071e08975b8ee08f82189980e309d8c9270913f10f39f3325ae` (`193,725,917 B`), `StageForge-1.6.0-mac-arm64.zip` `792875cda56ec2c56f56a6cd4676481e282f020522287d52ebd1e8d2b17df32c` (`189,709,878 B`).

---

## [1.5.0] — Desktop 1.1 / Wave E (Cinematic Depth, `v23` Camera Track & Deterministic Offline Exporter)

### Added
- **Cinematic Display Preset (`EL1`–`EL8`, `EL13`):**
  - Strictly lazy-loaded WebGL2 Cinematic depth pipeline (`src/engine/cinematicPipeline.ts`) with unified `<= 256 MiB` render-target memory ledger and deterministic VRAM downgrade ladder (`Contact AO → Depth-Aware FX → MSAA → FXAA → Bloom half → Bloom off → Hero Shadows`).
  - Depth-aware volumetric beam & smoke/CO2 puff intersection softening via Layer 30 FX split (`src/engine/fxLayerSplit.ts`, `src/engine/depthAwareFx.ts`).
  - Depth-only ½-resolution Contact AO with IGN dither & bilateral blur composited strictly before additive FX (`0.00` blackout lift).
  - Dual `2048×2048` `PCFShadowMap` Hero Shadows on stage side-fills with post-batch caster tagging, analytic contact-shadow dimming, dark-frame shadow skip, and synchronous Studio Enter-XR shadow downgrade (`<= 165` calls / `<= 420k` tris per eye on frame 0).
  - Real per-pass GPU/CPU pass timings (`opaque`, `depth/AO`, `fx`, `shadows`, `post`) in Display Settings & Desktop Diagnostics reports.
- **`v23` Show Camera Track & Director View (`EL9`):**
  - New additive schema `show-v23.schema.json` with strict write-lowest (`v1..v22` unchanged when no camera shots are authored).
  - Pure allocation-free camera pose solver (`src/data/cameraTrack.ts`) supporting `cut`, `linear`, and `smooth` transitions, live Studio Director View with instant manual orbit exit/resume (`src/engine/cameraDirector.ts`), Camera Track panel (`src/components/CameraTrackPanel.tsx`), and one-click promotion from device-local D4 shots.
  - `xr-show.html` loads `v23` shows cleanly while keeping headset 6DoF pose authoritative.
- **Deterministic Offline WebCodecs Video Exporter (`EL10`, `EL11`):**
  - Rational `OfflineClock` (`24/1`, `30000/1001`, `30/1`, `60/1`), pure-JS Web Audio-spec Blackman/512-FFT offline audio analyzer (`<= 256 MiB` decoded PCM cap), seeded offline `DemoScore` synthesis, and isolated `OfflineRenderSession` with full governor/fixture/pod/viewport restoration.
  - Pure `isConfigSupported` WebCodecs probing (H.264 High Profile Levels 4.0/4.2/5.1/5.2 + AAC → VP9 + Opus WebM → video-only + WAV sidecar), interleaved frame+audio encoding, `<= 3` video queue backpressure, 2 s keyframes, LED-wall `requestVideoFrameCallback` seeking, live-input refusal, DMX/timecode interlock, and authoritative `<= 3 Hz` flash governor on media time.
  - Vendored pure-MIT `mp4-muxer@5.2.2` and `webm-muxer@5.1.4` (`src/capture/vendor/`, `THIRD_PARTY_NOTICES.md`) verified by SHA-256 & permissive SPDX manifest gates in both `desktop/prepare.mjs` and `scripts/check-bundle.mjs`.
  - Bounded Desktop positional-write streaming disk IPC (`desktop/export-stream.cjs`) with exclusive `.sfpart-*` temp files (`0o600`), `fsync` + safe atomic replace, WAV sidecar streaming, and crash/window-close/quit cleanup.
  - Capture modal **Offline Video Export** tab with Web `showSaveFilePicker` streaming and capped in-memory Blob fallback.
- **Wave E Hardening & Quest Prep (`E5`):**
  - `tests/e2e/wave-e-hardening.spec.mjs` covering isolated Cinematic features ON/OFF golden-frame deltas (matched AA & Bloom), unconfounded Measure overlay & 3D Transform Gizmo pixel visibility on a rendered dark Cinematic frame, exact `0.00` blackout, in-page Enter-XR transition latency + frame-0 XR draw budget, live `3840×2160` RT ledger downgrade order, and 24-case seeded offline ledger fuzzing.
  - 3-machine real hardware GPU performance matrix receipt (`docs/receipts/wave-e-gpu-matrix.json`, ABBA-paired exact `1920×1080` / `2560×1440` / `3840×2160` canvases) across RTX 5080 Laptop GPU, RTX 4060 Laptop GPU, and Apple M6.
  - Meta Quest on-device verification checklist (`docs/quest-prep-checklist.md`; Quest Store `.apk` packaging held pending on-headset sign-off).

### Bundle & Packaging Guardrails
- `xr-show.html` static startup closure: **`1,855,379 B`** (`+1,491 B` net Wave E total above `4311669` post-diet baseline, `14,621 B` headroom under `1,870,000 B`).
- Zero runtime `node_modules` in Electron `app.asar`; fresh Desktop 1.1 builds verified for Windows (`x64` NSIS + portable) and macOS (`arm64` DMG + ZIP).

---

## [1.4.0] — Desktop 1.0 / Wave D
- Planet Zoo-style 3D navigation in Studio & Non-VR 360° Cinema Show, live Steamboat Willie 1928 cast crowd sync, per-dancer FFT staggered jumping, safe hotkeys, and IndexedDB session recovery (`D1`–`D2`).
- Quality Policy (`Performance` / `Balanced` / `High` / `Custom`), Capture Deliverables (Saved Camera Shots, 1080p/4K PNG Stills, Real-Time WebM/MP4 Recording under DMX interlock, `D3`–`D4`).
- StageForge Desktop 1.0 (`D5`): native `.sfshow` / `.mvr` file associations, queued open-path handling, Recent Files, atomic Save, persisted clamped window bounds, diagnostics report, local crash reporter, and Windows/macOS installer packaging.
