# StageForge 3D · Wave F Spectacle Systems Guide

> **VIRTUAL PREVIEW — NOT A FIRING / FLIGHT SYSTEM**
>
> StageForge 3D's Flame, Water Fountain, Firework, Drone Swarm, and Lagoon systems are strictly **virtual previsualization tools**. StageForge never transmits firing, valve, ignition, pyro, or drone flight commands over DMX, Art-Net, sACN, OSC, MIDI, serial, USB, RF, or network APIs. Any DMX bindings for flames or fountains are **receive-only (RX) local preview** and off by default: flame-fire bindings require a two-channel arm + fire interlock, while fountain-height bindings map a single input channel. Drone clearance reports are **preview QA only — not flight certification**.

---

## 1. Design Your Own Show (Consistent Studio Authoring)

Wave F brings Planet Coaster / Planet Zoo-style creative authoring to StageForge 3D so you can build full multimedia spectaculars on **any venue** — from a club rig or arena tour to an open outdoor waterfront:

- **Consistent Studio Workflow:** Spectacle fixtures live alongside Trusses/Rigs, Moving Heads, Lasers, LED Walls, and 3D Scenery in the same dark-glass Studio workspace. Every fixture supports placement, category filtering (`All | Flames | Fountains | Lights | Fireworks | Drones`), numeric XYZ / Yaw editing, 3D viewport **Move & Rotate Transform Gizmos**, **Duplicate**, **Delete**, and atomic **Undo / Redo**.
- **Two Lagoon Entry Points:**
  - **Blank Lagoon Canvas** (`Spectacle → Blank Lagoon Canvas` or `Show Files → Open Blank Lagoon Canvas`): an empty `180 × 120 m` outdoor Lagoon waterfront park with a floating barge stage, shoreline promenade, castle/arch backdrop, seeded night sky, and 5 camera shots — ready to place custom fountains, flames, firework racks, and drone swarms from scratch.
  - **Lagoon Nocturne (360 s Flagship)** (`Spectacle → Lagoon Nocturne (360 s)` or `Show Files → Open Lagoon Nocturne`): a complete 5-act, 6-minute spectacular built 100% out of editable Show `v24` fixtures, reusable programs, cues, camera shots, and unified Show Timeline bindings. Every fixture, cue, and timing event can be edited, moved, duplicated, or remixed.
- **Toggle Lagoon on Any Venue:** Use **Enable Lagoon Waterfront** in the Spectacle tab to turn any existing show into an outdoor waterfront environment (configuring `Water m` and `Far clip m` up to `1,500 m`, automatically restoring the previously saved camera far clip when disabled — `220 m` on standard venues).

---

## 2. Unified Whole-Show Timeline & Deterministic 60 fps Export

All lighting cues, camera shots, audio, and spectacle programs run on **one unified Show Timeline**:

1. Author reusable **Programs** (`+ Program`) containing flame tracks, fountain tracks & choreography patterns, underwater RGBW light tracks, firework cue lists, and drone tracks.
2. Bind any program to **Show Cues** (`Start on cue` / `Stop on cue`) or directly onto the **Show Timeline** at the playhead or any timestamp (`At (s) → Add to timeline`) — even starting from a blank timeline.
3. Scrub, seek, or click chapter jump buttons in the **Timeline Sequencer** to jump straight to any act or cue. Every Wave F subsystem evaluates closed-form deterministic math from the authoritative show clock (`FL6`/`FL7`, zero wall clocks, zero `Math.random`, zero `+= dt` integration), so offline video exports and repeated deterministic runs reproduce bit-identical frames under the same rendering backend (live interactive scrubs still reflect the active room flash governor history).
4. Export deterministic 60 fps MP4/WebM video in **Capture & Export → Offline Video**. The exporter prewarms the shared flash governor (`2,000 ms`), mixes speed-of-sound firework booms deterministically into the audio track (`<= 256 MiB` preflight budget), and supports frame-exact offline Audio LTC timecode alignment.

---

## 3. Spectacle Subsystems & Hard Limits

### 3.1 Stage Flames (`<= 64` expanded nozzles)
- **Fixtures:** Single `projector` nozzles and multi-nozzle `bar` fixtures (`1–16` nozzles per bar, `<= 64` expanded nozzles per show), configurable height (`1–20 m`), plume radius, Kelvin / palette (`natural`, `warm`, `blue`, `green`, `amber`), and valve-lag response.
- **Lighting & Grounding:** Zero new `THREE.Light`s (`FL12`). Flame warmth feeds two governed warm crowd spill lobes integrated into StageForge's existing crowd shader.
- **RX-Only DMX Preview:** Optional receive-only DMX bindings (`off` by default) require separate non-equal `armSlot` and `slot` channels with configurable threshold and hysteresis. Outbound DMX buffers are never written.

### 3.2 Dancing Fountains & Underwater RGBW Lights (`<= 96` expanded jets, `<= 32` lights)
- **Nozzle Types:** `arc`, `shooter`, `fan` (up to `16` jets per fan), and `mist`, with physical valve-lag wave propagation (`0–2,000 ms`) and reusable choreography patterns (`unison`, `chase`, `wave`, `pulse`).
- **Underwater RGBW Lights:** Up to `32` lights with exact RGBW color parity matching StageForge's lighting engine (`0` new `THREE.Light`s).

### 3.3 Fireworks, Finale3D CSV & Speed-of-Sound Acoustics (`<= 4,000` shells)
- **All 9 Shell Families:** `peony`, `chrysanthemum`, `willow`, `brocade`, `crossette` (deterministic secondary breaks), `mine`, `comet`, `ring`, and `palm`, compiled into a `24,576`-star GPU pool with zero per-frame allocations.
- **CSV Import (`8 MiB`, `<= 20,000` rows → `<= 4,000` shells):** Worker-isolated RFC 4180 streaming parser supporting **StageForge Simple CSV** and **Finale3D Generic CSV** (both ignition-time and effect-time conventions, UTF-8 and UTF-16LE). Every import commits atomically and returns an explicit report listing approximations, discarded fields, and warnings.
- **Acoustic Speed-of-Sound Delay:** Visual bursts always stay at exact cue time; audio booms shift by `delay = distance / c` (`c ∈ [330, 350] m/s`, default `343 m/s`, capped at `4,400 ms`) from the show's listening position using a deterministic 16-grain procedural boom bank (`8.79 MiB` / `9,216,000 B`). Silent on blackout, in XR, and without a user audio gesture.

### 3.4 Drone Swarm, Procedural Formations & Skybrush (`<= 2,048` drones)
- **Procedural Formations (`sf-formations-1`):** Author multi-keyframe morphs across `grid`, `ring`, `sphere`, `heart`, `star`, `arch`, and `text` (`^[A-Z0-9 ]{1,24}$`, e.g., `"LAGOON"`). Transitions respect physical flight envelopes (`8 m/s` horizontal, `4 m/s` vertical, `4 m/s²` acceleration) and automatically repair crossings.
- **Importers (Worker-isolated, atomic commit with report):**
  - **Skybrush `.skyc` / CSV ZIP** (`<= 64 MiB` archive, `<= 128 MiB` inflated, `<= 4,096` entries; takeoff-relative timing, Z-up → Y-up axis conversion; pyro, RTH, and radio sections discarded and reported).
  - **Skybrush `.skyb` v1 / v2** (`<= 32 MiB`, checksum-verified; show-relative timing).
  - **Single Drone CSV** (`<= 32 MiB`, `<= 1,000,000` rows).
  - Bundled into `.sfshow` archives as validated v1 `.sf-trajectory` binary assets (`<= 24 MiB` desktop / `<= 16 MiB` XR).
- **Continuous Clearance QA (`FL8`):** Background worker runs analytical continuous swept-distance checks (not just discrete 10 Hz samples) against the show's `minClearanceM` (`0.5–10 m`, default `1.5 m`) and displays the permanent `Preview QA only — not flight certification` disclaimer.

### 3.5 Audio LTC Timecode Decode & Chase (Studio / Desktop Only)
- **Supported Rates:** `24`, `25`, `29.97 DF`, and `30 fps` at `44.1 / 48 / 96 kHz` (Studio & Desktop only; `0 B` in `xr-show.html`).
- **Live Chase:** Receive-only AudioWorklet bi-phase mark decoder (off by default) with first-locked source pinning (pins out competing MTC/Art-Net clock sources), `<= 4`-frame lock, `300 ms` dropout → `FREEWHEEL`, and `1,000 ms` → `STOPPED`.
- **Channel Isolation:** The selected LTC channel is strictly stripped from speaker output, FFT audio-reactive analysis, and exported video audio mixes so timecode whine is never heard.
- **Offline Frame-Exact Chase:** Offline export builds a deterministic `ltcTrackMap` directly from the source file's LTC channel so exported frames stay `±0` frames aligned.

---

## 4. Flagship Show: "Lagoon Nocturne" (360 s / 5 Acts)

| Act | Time Window | Highlights |
|---|---|---|
| **Act 1 · Awakening** | `0:00 – 1:00` | Barge rig (48 moving heads, 6 overhead lasers with `audienceScan: false`, 3 LED screens: 1 main + 2 side wings), underwater cyan-amber washes, mist jets, and opening water fans |
| **Act 2 · Water Ballet** | `1:00 – 2:10` | 64 fountain jets + 32 RGBW underwater lights executing synchronized chase arcs, counter-pulses, and wave sweeps |
| **Act 3 · Fire Line** | `2:10 – 3:20` | 48 flame nozzles (16 barge projectors + 4 × 8 pontoon bars) driving warm spill onto the shoreline promenade alongside red-gold water columns |
| **Act 4 · Constellations** | `3:20 – 4:40` | 1,000 procedural light drones morphing `grid → heart → star → "LAGOON"` above the 45 m castle spires (`0` clearance violations at `1.5 m` min separation) |
| **Act 5 · Grand Finale** | `4:40 – 6:00` | Full ensemble + `arch` drone finale arrival at `5:52` (`352 s`) + **600 firework shells across all 9 families** launched from 5 shore mortar racks with speed-of-sound booms, resolving into an exact `0.00` blackout at `5:58 – 6:00` (`FL4`) |

---

## 5. Safety, Blackout & XR Budget Guarantees

- **Photosensitivity Governor (`FL5`):** All Wave F subsystems share StageForge's single room flash governor (`<= 3 Hz` rolling flash rate, forced protected preview whenever Wave F is active).
- **Authoritative Blackout Gate (`FL4`):** Operator blackout, show blackout cues (`358–360 s`), or `masterDimmer = 0` hide all spectacle emitters and Lagoon sky/shimmer on the exact same frame (`readPixels = 0,0,0`).
- **WebXR Per-Eye Budget (`FL3`):** Clicking **Walk in VR** on Lagoon Nocturne or any spectacle show hands off to `xr-show.html` with XR-lite caps (`<= 4` draw calls / `<= 1,920` triangles for spectacle effects) and pre-draw per-eye admission keeping stereo rendering strictly within `<= 165` draw calls and `<= 420,000` triangles per eye (`<= 159 / 401,920` measured on Lagoon Nocturne across all 5 acts).
- **Zero Regression on Existing Shows (`FL11` / `FL13`):** Signal Tower, Detroit, Arena, and all Show `v1–v23` files keep their existing FOH camera far clip (`220 m` on standard venues, or larger when authored FOH framing requires it), byte-identical saves, and zero Wave F startup overhead (`0 B` of Wave F runtime/importers/LTC/Lagoon in initial page closures).
