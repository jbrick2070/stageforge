# Conference & Booth Demo Runbook (Offline-First)

This runbook covers preparing, running, and recovering a StageForge booth or talk demo with **zero reliance on conference Wi-Fi** and clean fallbacks if USB MIDI fails.

---

## 1. Before Leaving Reliable Wi-Fi (Hotel / Green-Room Prep)

### Option A — Installed PWA (Android phone/tablet or Chrome/Edge laptop)

1. **Install StageForge 3D (Studio):**
   - Open [`https://jbrick2070.github.io/stageforge/`](https://jbrick2070.github.io/stageforge/) in Chrome (or Edge on desktop).
   - Install the app: on Android tap **⋮ → Add to Home screen → Install** (see [`docs/android.md`](android.md)); on desktop Chrome click the address-bar **Install StageForge 3D** icon.
2. **Confirm the shared offline cache is complete (`Offline Show Ready`):**
   - Open [`https://jbrick2070.github.io/stageforge/xr-show.html`](https://jbrick2070.github.io/stageforge/xr-show.html) in the same browser and wait until **`Offline Show Ready`** appears on the landing panel (install **StageForge XR** too if you plan to demo the 360° Cinema / VR viewer separately).
   - Both **StageForge** (`studio.webmanifest`) and **StageForge XR** (`manifest.webmanifest`) share one service worker (`sw.js`) and one atomic precache (`stageforge-pwa-<sha256>`). Because `demo/track.json` and `demo/track.mp3` (3.72 MB) are in `PUBLIC_FILES`, they are cached automatically during service-worker install — you do **not** need to play the track once beforehand to cache it.
3. **Stage anything outside the base precache before disconnecting:**
   - **Included in the offline PWA precache:** Studio (`index.html`), **Start a Show**, the **Signal Tower** arena rig, `demo/track.json` + `demo/track.mp3`, **Play synth demo**, the **APC40 performance** desk + Web MIDI, Lighting / Show cues / Motors & FX controls, Camera views, and **StageForge XR** (`xr-show.html`) including **Open .stageforge.zip** and all lazy XR optics/spectacle modules.
   - **On-demand (load or configure while still online if needed):**
     - *Custom shows or bundled examples:* Studio's lazy authoring dialogs (**Files**, **Design stage**, **Rig builder**, **Help**) and `public/examples/*.stageforge.show.json` (such as **Open Deep House rehearsal**) are fetched on demand rather than precached. If you want a custom stage or **Deep House rehearsal** in the browser PWA offline, open/apply it while online so it is saved in local browser storage (or export a `.stageforge.zip` bundle to open via **StageForge XR → Open .stageforge.zip**), or keep the tab open.
     - *Desktop browser Detailed Humans (`38.9 MB` GLBs):* Android phones automatically use the low-tier procedural crowd (`0` network fetches). On a high-tier desktop/laptop browser running the PWA offline, open **Display & safety** (top bar) and uncheck **Detailed humans** before going offline so Studio uses the procedural crowd cleanly without logging a missing-manifest warning.
     - *Detroit 7-Act Concert audio:* the 7 Detroit MP3s (`public/demo/detroit/*.mp3`) are opt-in (`stageforge-concert-media-v1`), not part of the base precache. Stick to **Signal Tower** or **Play synth demo** for offline PWA runs unless Detroit tracks have been cached explicitly.
4. **Mandatory Airplane-Mode dry run (do not skip):**
   - Turn **Airplane Mode ON** (or disable Wi-Fi), completely close and relaunch **StageForge** (and **StageForge XR**), start **Play Signal Tower**, verify audio and lighting run smoothly, and leave Airplane Mode ON if heading straight to the stage.

### Option B — Packaged Desktop App (Windows or Apple Silicon Mac)

- For laptop podium or booth demos that also show **Files**, **Design stage**, **Rig builder**, MVR/DXF/GLB exports, or paperwork offline, carry the packaged Electron app (`StageForge-*-win-x64-portable.exe` or `StageForge.app`). It bundles every lazy module, font, schema, example, detailed crowd figure, and `demo/track.mp3` locally under `stageforge://app/` with physical DMX/Art-Net/sACN outputs interlocked off by default (see [`docs/release-checklist.md`](release-checklist.md)).

### Physical booth checklist

- [ ] **Wired audio output** (3.5 mm or USB-C DAC/DI into the booth mixer/PA — avoid Bluetooth speakers/headphones, whose 150–300 ms latency makes lighting hits look late against the 122 BPM beat grid).
- [ ] **Powered USB-C hub + known-good USB-B cable** if demonstrating a bus-powered **Akai APC40 mkII** (especially from an Android phone/tablet).
- [ ] **Do Not Disturb / Focus mode ON**, display sleep extended, battery charged, and physical DMX/laser hardware disconnected unless running an approved closed-loop safety test.

---

## 2. Offline Demo Run-Through (5-Minute Flow)

1. **Keep Wi-Fi OFF / Airplane Mode ON before launching.**
   - Avoids waiting 3 seconds on congested conference Wi-Fi during cold navigation (see §3).
2. **Launch StageForge (`StageForge 3D`).**
   - On **Start a Show**, point out the safety posture (*"Physical DMX/laser outputs default OFF on every launch"*), then tap **Play Signal Tower** (or tap **Enter Live Stage** to show the silent, dark 83-fixture / 7-laser arena first and press **Play demo**).
3. **Let the opening build run (`0:00` → `0:45`):**
   - `0:00` — 96 ms count-in and two dark bars, followed by the warm amber backlight reveal (**Walk-on**, 8 bars) and motorized truss trim lift (**Rising**, 8 bars).
   - `~0:31.6` (Bar 17, **Kick enters**) — angled pods roll in, CO₂ jets and brief flash-governed strobes fire, secondary broadcast LED screens boot, and the camera cuts wide automatically.
4. **Demonstrate live operator takeover & Auto-LD rejoin:**
   - Open the APC40 desk: tap **Show desk** (on a phone, tap **Show desk** [eye icon] in the top bar first to reveal the HUD, then **Show desk** [grid icon] on the APC40 bar).
   - Trigger a colour pad, move a track fader, or press **Stop All Clips** (**Blackout**) — either on the physical APC40 mkII or on screen. Point out the toast **`Desk took over from Auto-LD`** while the 122 BPM music continues unbroken.
   - Tap **Auto-LD** (or press **Session** on the APC40 mkII) to hand lighting direction smoothly back to the current musical section.
5. **Switch cameras & 360° Cinema / VR view:**
   - Select **Front row**, **Stage side**, **Overhead**, or **PA close-up** (keys `1–7`, or drag/pinch to orbit); manual camera selection holds until **Replay track**.
   - Launch **StageForge XR** (or tap **One-Tap XR Show** / **Shows → Signal Tower in 360° VR →**), point out **`Offline Show Ready`**, and tap **Enter 360° Cinema Show**.

---

## 3. What to Do If the Network Fails

- **Wi-Fi drops mid-demo:** do nothing and keep presenting. Once loaded, WebGL rendering, Web MIDI, and `demo/track.mp3` byte-range playback (`206 Partial Content`) run locally from memory and the service-worker cache.
- **Cold launch or reload stalls for ~3 seconds on venue Wi-Fi (or hits a captive portal):**
  - StageForge's service worker uses `networkFirstNavigation` with a **3-second timeout** (`NETWORK_NAVIGATION_TIMEOUT_MS = 3000`). Because GitHub Pages is served over HTTPS, a hotel or conference captive portal cannot inject a forged `200 OK` HTML page into `https://jbrick2070.github.io`; instead, the connection fails TLS or stalls for 3 seconds and then automatically falls back to the precached offline shell. *(Note: if serving a local build over plain `http://`, any completed HTTP response is treated as authoritative, so never run a booth demo over untrusted plain-HTTP Wi-Fi.)*
  - **Immediate fix:** turn **Wi-Fi OFF / Airplane Mode ON** and reload. Offline navigations resolve directly from `stageforge-pwa-*` in milliseconds with zero 3-second timeout wait.
- **Never append `?no-sw` or `?sw-reset=1` while offline:**
  - `?no-sw` bypasses the service worker, and `?sw-reset=1` deletes the offline caches and unregisters the worker. Use `?sw-reset=1` **only** when connected to reliable internet to repair a stale install.
- **Recorded demo track unavailable (uncached browser profile without internet):**
  - If `public/demo/track.json` or `public/demo/track.mp3` cannot be fetched, **Play demo** automatically falls back to the built-in 64-bar procedural **Play synth demo** (128 BPM) and shows why. You can also launch it explicitly from **Audio → Play synth demo** (or **Shows → Signal Tower · Synth Timeline**).

---

## 4. What to Do If Web MIDI or the APC40 Fails

| Symptom | Cause | Fast booth recovery |
| --- | --- | --- |
| `No MIDI input is connected.` or pads flash once and die | Unpowered USB-C OTG adapter brownout, charge-only USB-C cable, rear APC40 mkII power switch off, or another app holding exclusive USB MIDI | Move the bus-powered APC40 mkII onto a **powered USB-C hub**, verify a data-capable cable, cycle the rear switch, close background DAWs, and tap **Connect now**. |
| `MIDI disconnected` / `APC40 mkII disconnected` after opening a menu | Opening show-mutating dialogs (**Files**, **Design stage**, **Edit cue list**), changing shows, or bumping the USB plug intentionally drops the binding and releases holds | Close the dialog (or reseat the plug) and tap **Connect now** on the APC40 bar for a one-tap rebind. |
| `Controller connected, no lights` | Chrome's **SysEx** permission was denied (or a non-APC40 MIDI controller is connected) | **Keep going** — all 40 pads, scenes, faders, knobs, and **Stop All Clips** blackout still control the show without SysEx. Only reset Chrome's site MIDI permission between demos when reload is safe. |
| `Playback owns the desk. Blackout is available.` | Active cue-chase or recorded-take replay owns faders/pads | Stop/pause recorded-take replay (or switch to **Signal Tower** demo playback, where any pad/fader move takes over from **Auto-LD**). **Blackout** always works. |
| `The controller needs a valid patch in the editor and physical output off.` | Pitch Viewer (`?view`) is open, DMX patch has an invalid state, or live physical DMX output is armed | Exit Pitch Viewer, ensure live DMX output is disarmed/off, or click **New Show** / reload **Signal Tower**. |
| `No MIDI in this browser` or dead USB hardware | Browser lacks Web MIDI (iOS/iPadOS Safari, Firefox) or hardware failure | Pivot immediately to one of the three built-in zero-MIDI control surfaces below. |

### Zero-MIDI fallback control surfaces (always ready offline)

1. **On-screen APC40 performance desk (touch or mouse):** every pad, scene button, channel stop, track fader, and **More controls** hold button on screen triggers the exact same lighting, laser, wall, hoist, and blackout actions as the hardware APC40 mkII.
2. **Laptop keyboard live triggers:** `Space` (blackout), `B` / `S` (hold blinders / strobe), `C` / `F` (hold CO₂ / smoke), `L` / `D` (hold laser hit / rig drop), `1–7` (show cameras), `H` (cinema mode), `M` (live measurements & safety zones).
3. **USB or Bluetooth game controller (Xbox / PlayStation / Switch Pro):** press any button to connect (`A` / `✕` play/pause, D-pad left/right cues, D-pad up/down master dimmer, `LB` / `RB` cameras, right stick orbit, `B` / `X` / `Y` / `LT` / `RT` momentary FX holds).

---

## 5. `public/demo/track.mp3` Licence Status (per `docs/assets.md`)

Check [`docs/assets.md` — Demo Track Provenance](assets.md#demo-track-provenance) before livestreaming, recording, or redistributing booth audio:

- **Code, procedural visuals, and section map (`MIT`):** all StageForge source code, documentation, procedural 3D hardware/textures, the built-in Web Audio synth score, and `public/demo/track.json` are covered by the repository's **MIT** licence (and bundled detailed crowd GLBs are **CC0 1.0**).
- **Bundled demo audio (`public/demo/track.mp3`):** as written in [`docs/assets.md`](assets.md#demo-track-provenance), **`public/demo/track.mp3` is not covered by this repository's MIT licence, and licence terms for the audio file are pending owner decision.** Several provenance items in `docs/assets.md` (prompt/style tags/lyrics, confirmation of any outside DAW recording/editing/arrangement, and the audio file's licence terms inside this MIT repository) remain open for the project owner to fill in. Do not assert MIT coverage or assume specific licence terms for `public/demo/track.mp3` unless and until the owner records them in `docs/assets.md`.
- **When a talk, livestream, or recorded booth capture requires strictly MIT-cleared or presenter-cleared audio:**
  1. Open **Audio → Play synth demo** (or **Shows → Signal Tower · Synth Timeline**) to run the 64-bar procedural Web Audio demo (100% StageForge MIT code, zero bundled audio recording), **or**
  2. Load your own cleared track locally via **Audio → Load track** (kept in local browser memory only), **or**
  3. Set **Audio → Volume** to `0%` for a silent visual showcase.
