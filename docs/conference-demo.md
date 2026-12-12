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
   - **Included in the offline PWA precache:** Studio (`index.html`), **Start a Show**, **Show files** (**Files**, plus all 24 show JSON Schema versions `v1–v24`), the **Signal Tower** arena rig, `demo/track.json` + `demo/track.mp3`, **Play synth demo**, the **APC40 performance** desk + Web MIDI, Lighting / Show cues / Motors & FX controls, Camera views, and **StageForge XR** (`xr-show.html`) including **Open .stageforge.zip** and all lazy XR optics/spectacle modules.
   - **On-demand (load or configure while still online if needed):**
     - *Custom shows or bundled examples:* **Show files** (**Files**) can open and save local `.stageforge.show.json` and `.stageforge.zip` files offline, whereas Studio's other lazy authoring drawers/dialogs (**Design stage**, **Rig builder**, **Measure**, **Help**, **Gear & cost**) and `public/examples/*.stageforge.show.json` (such as **Open Deep House rehearsal**) are fetched on demand rather than precached, and local design storage (`localStorage`) persists only the stage/rig layout (not show cues or recorded takes) while skipping example documents altogether. To demo **Deep House rehearsal** offline in a browser, either **keep that tab open** or export a `.stageforge.zip` / `.stageforge.show.json` copy while online and open it offline via **Files** or **StageForge XR → Open .stageforge.zip** (or use the packaged desktop app below).
     - *Desktop browser Detailed Humans (`38.9 MB` GLBs):* Android phones and low-tier touch devices automatically use the procedural crowd (`0` network fetches). On a high-tier desktop/laptop browser running the PWA offline, open **Display & safety** (top bar) and uncheck **Detailed humans** before going offline so Studio uses the procedural crowd cleanly without logging a missing-manifest warning.
     - *Detroit 7-Act Concert audio:* the 7 Detroit MP3s (`public/demo/detroit/*.mp3`) are opt-in (`stageforge-concert-media-v1`), not part of the base precache. Stick to **Signal Tower** or **Play synth demo** for offline PWA runs unless Detroit tracks have been cached explicitly.
4. **Mandatory Airplane-Mode dry run (do not skip):**
   - Turn **Airplane Mode ON** (or disable Wi-Fi), completely close and relaunch **StageForge** (and **StageForge XR**), start **Play Signal Tower**, verify audio and lighting run smoothly, and leave Airplane Mode ON if heading straight to the stage.

### Option B — Packaged Desktop App (Windows or Apple Silicon Mac)

- For laptop podium or booth demos that also show **Design stage**, **Rig builder**, **Measure**, MVR/DXF/GLB exports, bundled examples, or paperwork offline without pre-warming lazy web chunks, carry the packaged Electron app (`StageForge-*-win-x64-portable.exe` or `StageForge.app`). It bundles every lazy module, font, schema, example, detailed crowd figure, and `demo/track.mp3` locally under `stageforge://app/` with physical DMX/Art-Net/sACN outputs interlocked off by default (see [`docs/release-checklist.md`](release-checklist.md)).

### Physical booth checklist

- [ ] **Wired audio output** (3.5 mm or USB-C DAC/DI into the booth mixer/PA — avoid Bluetooth speakers/headphones, whose wireless audio buffering latency makes lighting hits look late against the 122 BPM beat grid).
- [ ] **Powered USB-C hub + known-good USB-B cable** if demonstrating a bus-powered **Akai APC40 mkII** (especially from an Android phone/tablet).
- [ ] **Do Not Disturb / Focus mode ON**, display sleep extended, battery charged, and physical DMX/laser hardware disconnected unless running an approved closed-loop safety test.

---

## 2. Offline Demo Run-Through (5-Minute Flow)

1. **Keep Wi-Fi OFF / Airplane Mode ON before launching.**
   - Avoids waiting 3 seconds on congested conference Wi-Fi during cold navigation (see §3).
2. **Launch StageForge (`StageForge 3D`).**
   - On **Start a Show**, point out the safety posture (*"Physical DMX/laser outputs default OFF on every launch"*), then tap **Play Signal Tower** (or tap **Enter Live Stage** to show the silent, dark 83-fixture / 7-laser arena first and press **Play demo**).
3. **Let the restrained opening rock-build arc run (`0:00` → `0:45`):**
   - `0:00` (**Walk-on**, bars 1–8) — 96 ms count-in and two dark walk-on bars, followed by a quiet 2-beam center `2700 K` tungsten reveal.
   - `~0:15.8` (**Rising**, bars 9–16) — overhead ACL beams expand from 2 to 4 to 6 shafts as the monochrome palette cools from tungsten to steel and the canopy begins rising.
   - `~0:31.6` (Bar 17, **Kick enters**, bars 17–32) — subtractive hand-off into a cool-steel **floor-beam solo**, then an **8-shaft overhead ACL beam solo** with an automatic **Wide arena** camera cut (deliberately holding back LED walls until **Broadcast Grid**, lasers until the **Breakdown** blackout solo, and blinders/CO₂ until **Full Spectrum**, with zero strobe throughout).
4. **Demonstrate live operator takeover, Blackout & Auto-LD rejoin:**
   - Open the APC40 desk: tap **Show desk** (on a phone, tap **Show desk** [eye icon] in the top bar first to reveal the HUD, then **Show desk** [grid icon] on the APC40 bar).
   - Trigger a colour pad or move a track fader — either on the physical APC40 mkII or on screen. Point out the toast **`Desk took over from Auto-LD`** while the 122 BPM music continues unbroken.
   - Press **Stop All Clips** on the hardware APC40 mkII or click **Blackout** on the on-screen APC40 desk (or the bottom-console **Blackout** button) to cut the stage to dark immediately, then press **Stop All Clips** (**End blackout**) again to bring the look right back. *(Note: `Space` triggers global operator blackout only when focus is not on an interactive `<button>` — right after clicking **Play Signal Tower** or an on-screen pad, that button has focus and `Space` activates it, so prefer **Stop All Clips** / **Blackout** or click the 3D stage canvas first. Operator blackout is also independent of Auto-LD and stays active until toggled off.)*
   - Re-enable **Auto-LD** via **Pro Tools & I/O → Auto-LD** in the default focused toolbar — or press **Auto-LD** under **More controls** on the APC40 desk (mapped to the hardware **Session** button), or the top-bar **Auto-LD** button in Full toolbar mode — to rejoin the current musical section seamlessly.
5. **Switch cameras & 360° Cinema / VR view:**
   - Select **Front row**, **Stage side**, **Overhead**, or **PA close-up** (keys `1–7`, or drag/pinch to orbit); manual camera selection holds until **Replay track**.
   - Launch **StageForge XR** from the home screen or via **Shows → Signal Tower in 360° VR →** (or **One-Tap XR Show** if **Start a Show** is still open) — which shows **`Offline Show Ready`** — or tap **Walk in VR** in the top mode rail to hand off a custom stage walk (which shows **`App shell cached`**), then tap **Enter 360° Cinema Show**.

---

## 3. What to Do If the Network Fails

- **Wi-Fi drops mid-demo:** do nothing and keep presenting. Once loaded, WebGL rendering, Web MIDI, and `demo/track.mp3` byte-range playback (`206 Partial Content`) run locally from memory and the service-worker cache.
- **Cold launch or reload stalls for ~3 seconds on venue Wi-Fi (or hits a captive portal):**
  - StageForge's service worker uses `networkFirstNavigation` with a **3-second timeout** (`NETWORK_NAVIGATION_TIMEOUT_MS = 3000`). Because GitHub Pages is served over HTTPS, a hotel or conference captive portal cannot inject a forged `200 OK` HTML page into `https://jbrick2070.github.io`; instead, the connection fails TLS or stalls for 3 seconds and then automatically falls back to the precached offline shell. *(Note: if serving a local build over plain `http://`, any completed HTTP response is treated as authoritative, so never run a booth demo over untrusted plain-HTTP Wi-Fi.)*
  - **Immediate fix:** turn **Wi-Fi OFF / Airplane Mode ON** and reload. Offline navigations resolve directly from `stageforge-pwa-*` in milliseconds with zero 3-second timeout wait.
- **Never append `?no-sw` or `?sw-reset=1` while offline:**
  - `?no-sw` bypasses the service worker, and `?sw-reset=1` deletes the offline caches and unregisters the worker. Use `?sw-reset=1` **only** when connected to reliable internet to repair a stale install.
- **Recorded demo track unavailable (uncached browser profile without internet):**
  - In the main transport bar, **Play demo** automatically falls back to the built-in 64-bar procedural synth demo (using the show's current tempo) and shows why if `public/demo/track.json` or `public/demo/track.mp3` cannot be fetched. *(On **Start a Show**, **Play Signal Tower** is disabled when `track.json` is unavailable — click **Enter Live Stage** and press **Play demo** — and if `track.mp3` fails after `track.json` loads, **Start a Show** closes with a toast explaining why, leaving you on the stage where **Play demo** falls back to the synth.)*
  - You can also start the procedural score anytime via **Shows → Signal Tower · Synth Timeline** (available in Cinema mode too) or **Audio → Play synth demo** (on phones in Cinema mode, tap **Show desk** [eye icon] first to reach **Audio**).

---

## 4. What to Do If Web MIDI or the APC40 Fails

| Symptom | Cause | Fast booth recovery |
| --- | --- | --- |
| `No MIDI input is connected.` or pads flash once and die | Unpowered USB-C OTG adapter brownout, charge-only USB-C cable, rear APC40 mkII power switch off, or another app holding exclusive USB MIDI *(expand **MIDI controller connection** to read the detailed status line)* | Move the bus-powered APC40 mkII onto a **powered USB-C hub**, verify a data-capable cable, cycle the rear switch, close background DAWs, and tap **Connect now**. |
| `APC40 mkII disconnected` / `Controller disconnected` after bumping USB, or `No controller connected` after opening a dialog | Unplugging marks the link lost (`APC40 mkII disconnected`); opening show-mutating dialogs (**Files**, **Design stage**, **Edit cue list**) or changing shows resets the MIDI session to `No controller connected` and releases holds | Close the dialog (or reseat the plug). On phones, if the APC40 panel is closed, tap **Show desk** (grid icon) first to reveal its header, then tap **Connect now** for a one-tap rebind. |
| `Controller connected, no lights` | Basic MIDI connected without **SysEx** (`sysex: false` fallback) or a non-APC40 MIDI controller is attached | **Keep going** — all 40 pads, scenes, faders, knobs, and **Stop All Clips** blackout still control the show without SysEx. Only adjust Chrome's site MIDI permission between demos when reload is safe. |
| `MIDI access was denied or is unavailable. Use the on-screen controls.` *(inside **MIDI controller connection**)* | Browser MIDI permission prompt was blocked/dismissed | Expand **MIDI controller connection** to confirm, then re-allow MIDI devices in Chrome's site settings (tune/lock icon in the address bar) when safe to reload, or continue immediately on the on-screen APC40 desk below. |
| `Playback owns the desk. Blackout is available.` | Active cue-chase or recorded-take replay owns faders/pads | Stop/pause recorded-take replay (or switch to **Signal Tower** demo playback, where any pad/fader move takes over from **Auto-LD**). **Blackout** always works. |
| `The controller needs a valid patch in the editor and physical output off.` | DMX patch has an invalid state or live physical DMX output is armed | Ensure live DMX output is disarmed/off, fix any DMX patch conflict, or click **New Show** / reload **Signal Tower**. |
| `No MIDI in this browser` or dead USB hardware | Browser lacks Web MIDI (such as iOS/iPadOS Safari/WebKit or non-Web-MIDI browsers) or hardware failure | Pivot immediately to one of the three built-in zero-MIDI control surfaces below. |

### Zero-MIDI fallback control surfaces (always ready offline)

1. **On-screen APC40 performance desk (touch or mouse):** every pad, scene button, channel stop, track fader, **Blackout**, and **More controls** hold button on screen triggers the exact same lighting, laser, wall, hoist, and blackout actions as the hardware APC40 mkII.
2. **Laptop keyboard live triggers (click the 3D stage canvas first so no button owns `Space`):** `Space` (operator blackout when no button/control has focus; otherwise click on-screen **Blackout**), `B` / `C` / `F` / `L` (hold blinders / CO₂ / smoke / laser hit), `Shift + S` / `Shift + D` (hold strobe / rig motor drop — `Shift`-gated so bare `WASD` stays 3D camera movement), `1–7` (show cameras), `H` (cinema mode), `?` (shortcut reference).
3. **USB or Bluetooth game controller (Xbox / PlayStation / Switch Pro):** press any button to connect (`A` / `✕` play/pause, D-pad left/right cues, D-pad up/down master dimmer, `LB` / `RB` cameras, right stick orbit, `B` / `X` / `Y` / `LT` / `RT` momentary FX holds).

---

## 5. `public/demo/track.mp3` Licence Status (per `docs/assets.md`)

Check [`docs/assets.md` — Demo Track Provenance](assets.md#demo-track-provenance) before livestreaming, recording, or redistributing booth audio:

- **Application code, procedural visuals, and section map (`MIT`):** StageForge's application, desktop code, documentation, tests, procedural 3D hardware/figures/textures, the built-in Web Audio synth score, and `public/demo/track.json` use **MIT** (bundled detailed crowd GLBs use **CC0 1.0**, and the separate offline Blender authoring script under `assets-src/humans/` uses **GPL-3.0-or-later** and is not shipped in app builds; see [`docs/assets.md`](assets.md#licence-and-input-evidence)).
- **Bundled demo audio (`public/demo/track.mp3`):** as written in [`docs/assets.md`](assets.md#demo-track-provenance), **`public/demo/track.mp3` is not covered by this repository's MIT licence, and licence terms for the audio file are pending owner decision.** Several provenance items in `docs/assets.md` (prompt/style tags/lyrics, confirmation of any outside DAW recording/editing/arrangement, and the audio file's licence terms inside this MIT repository) remain open for the project owner to fill in. Always check `docs/assets.md` for the authoritative status and do not assert MIT coverage or assume specific licence terms for `public/demo/track.mp3`.
- **When a talk, livestream, or recorded booth capture requires strictly MIT-cleared or presenter-cleared audio:**
  1. Open **Shows → Signal Tower · Synth Timeline** (or tap **Show desk** [eye icon] on phones, then **Audio → Play synth demo**) to run the 64-bar procedural Web Audio demo (100% StageForge MIT application code, zero bundled audio recording), **or**
  2. Load your own cleared track locally via **Audio → Load track** (kept in local browser memory only; tap **Show desk** first on phones), **or**
  3. Set **Audio → Volume** to `0%` for a silent visual showcase.
