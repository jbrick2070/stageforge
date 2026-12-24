# Meta Quest On-Device Verification Checklist (Wave E Prep)

> Start with [First visit on a headset](./vr.md#first-visit-on-a-headset). Use this list only if the headset report shows a problem.

> **Scope note:** This document prepares StageForge 3D for physical on-headset Meta Quest verification over HTTPS (`https://jbrick2070.github.io/stageforge/xr-show.html` and Studio Enter-XR). **Meta Quest Store `.apk` / TWA packaging remains explicitly deferred** until every item below is completed and signed off on real Quest hardware.

## Pre-Test Setup & Build Metadata

Record the exact environment before testing:

- [ ] **Headset model & OS:** e.g. Meta Quest 3 / 3S, Horizon OS version
- [ ] **Browser & build:** Meta Quest Browser version (standalone) or Chromium version + Link / Air Link / Virtual Desktop runtime (PC Link)
- [ ] **StageForge commit SHA & version:** `v1.5.0` (exact git SHA from Diagnostics / footer)
- [ ] **Network mode:** Online HTTPS first, then Airplane Mode / offline PWA reload test
- [ ] **Starting battery & ambient thermal state:** `%` and room temp

---

## 1. Cold Startup, Offline Precache & Dedicated XR Entry (`xr-show.html`)

- [ ] Navigate directly to `https://jbrick2070.github.io/stageforge/xr-show.html` on a clean browser profile.
- [ ] Verify the XR landing shell loads without blank screens, WebGL warnings, or Studio editor bundle stalls (`xr-show.html` static startup closure `<= 1,870,000 B`, zero Cinematic/Capture/Offline-Export chunks loaded).
- [ ] Confirm Service Worker installs and caches `xr-show.html`, `xrHandoff`, and core XR assets.
- [ ] Optional: send a custom Easy Build stage straight to the headset from **Easy Build → Share → Stand on it in VR**.
- [ ] Enable Airplane Mode / disconnect Wi-Fi, reload `xr-show.html`, and confirm the standalone show launches cleanly offline.

## 2. XR Draw Budget, Visual Parity & Stereo Comfort

- [ ] Enter immersive VR via the one-tap confirmation flow (verify photosensitivity, motion-sickness, and simulated-laser disclaimer appears **before** `navigator.xr.requestSession('immersive-vr')`).
- [ ] Verify **Standalone Low** (`0.75` framebuffer scale, `0.65` foveation) is selected by default on Quest Browser, and confirm smooth stereo tracking with no left/right eye divergence or double-vision shimmer.
- [ ] Confirm steady frame pacing across Arena Rock, Steamboat Willie 1928 cast, and Detroit Act 1–7 scenes (target `<= 165` draw calls/eye and `<= 420,000` tris/eye; check OVR Metrics Tool / Meta Quest Developer Hub for dropped frames and ASW engagement).
- [ ] Verify zero shadow-map artifacts or Cinematic post-processing overhead inside XR (`Contact AO`, `Hero Shadows`, and `Depth-Aware FX` remain off inside WebXR).
- [ ] Verify beams and simulated laser ribbons fade smoothly before crossing near the eye (`1.0 m -> 0.3 m`, zero white-out).

## 3. Studio Enter-XR From Cinematic Mode (`EL7` / `EL12`)

- [ ] Open full Studio (`https://jbrick2070.github.io/stageforge/`) in Desktop / PC Link Chromium and enable the **Cinematic** display preset (`Depth-Aware FX` + `Contact AO` + `Hero Shadows` active).
- [ ] Click **Enter VR** and confirm:
  - [ ] Pre-entry synchronous downgrade releases Hero Shadows (`shadowMap.enabled = false`) and Cinematic post passes cleanly before entering stereo rendering.
  - [ ] Entry hitch feels brief (no multi-second shader stutter on frame 0).
  - [ ] Physical DMX / Art-Net / sACN / OSC output stays interlocked OFF throughout chooser, session, and teardown.
  - [ ] Exiting VR restores desktop Studio viewport, camera, and Cinematic settings cleanly across 5 consecutive Enter/Exit cycles.

## 4. `v23` Show Camera Track Isolation & Navigation

- [ ] Load a `v23` show containing authored `cameraShots` and timeline/cue camera bindings (`v23` Show Camera Track).
- [ ] Confirm `xr-show.html` loads the `v23` show cleanly with zero schema errors and **ignores authored camera poses** inside the headset (headset 6DoF pose remains authoritative at all times; zero forced camera motion).
- [ ] Test **Non-VR 360° Cinema Show** mode on flat screen / display glasses: verify WASD walk, mouse wheel dolly, right-drag pan, and `R` view reset work smoothly.
- [ ] Inside immersive VR, verify blink-teleport across all seats (Stage Front, Floor, Mezzanine, Balcony, FOH), Seated (`1.2 m`) vs Standing (`1.6 m`), ±30° snap turn, and optional vignette without motion discomfort.

## 5. Audio, Spatial PA & Flash Limiter Safety

- [ ] Confirm built-in music / DemoScore starts cleanly from the trusted Enter-VR gesture and stays in sync with beat-reactive lighting and crowd dance motion across both eyes.
- [ ] Test optional **Spatial PA Audio** toggle (default OFF): confirm smooth headphone spatialization without crackles, clipping, or thermal throttling.
- [ ] Verify **Preview Flash Limiter (`<= 3 Hz`)** is forced ON at VR entry even if previously overridden in desktop preview, and confirm strobe cues stay comfortably bounded.
- [ ] Verify **Master Blackout** renders true black (`0.00` luminance) in both eyes with zero grey lift or stray UI glow.

## 6. 10-Minute Endurance & Promotion Gate

- [ ] Run continuous playback with look/cue changes and seat teleports for at least **10 consecutive minutes**.
- [ ] Record GPU/CPU utilization, thermal throttling warnings, battery drain (`%` over 10 min), controller tracking stability, and system-menu pause/resume behavior (pressing the Meta button pauses optional background work cleanly and resumes without duplicate audio or render loops).

### Promotion Criteria for Future Quest Store `.apk` Packaging

Quest `.apk` / TWA packaging may be scheduled in a subsequent wave only when:
1. All sections 1–6 pass on at least one physical Meta Quest 3 / 3S device with OVR Metrics Tool frame-time capture attached under `docs/receipts/`.
2. Zero comfort blockers, zero WebGL context losses, and zero audio/sync regressions occur during the 10-minute endurance run.
3. Explicit owner sign-off promotes WebXR out of experimental status.
