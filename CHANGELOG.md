# Changelog

All notable releases of StageForge 3D are documented here.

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
