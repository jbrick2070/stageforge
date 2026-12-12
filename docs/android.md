# StageForge on Android: Chrome Install & APC40 USB-C Web MIDI

StageForge publishes two distinct installable Progressive Web Apps (PWAs) from the same HTTPS site so an Android phone or tablet can install the full **StageForge 3D** Studio alongside **StageForge XR**:

| App | Page to open in Chrome | Linked manifest | Manifest `id` | `start_url` | Home-screen label |
| --- | --- | --- | --- | --- | --- |
| **StageForge 3D** (Studio & APC40 desk) | `https://jbrick2070.github.io/stageforge/` | `studio.webmanifest` | `./index.html` | `./` | **StageForge** |
| **StageForge XR** (360° Cinema / WebXR) | `https://jbrick2070.github.io/stageforge/xr-show.html` | `manifest.webmanifest` | `./xr-show.html` | `./xr-show.html` | **StageForge XR** |

Both apps share one service worker (`sw.js`) and one offline precache (`stageforge-pwa-<sha256>`), including both HTML shells, fonts, icons, **Start a Show**, the **Signal Tower** arena rig, `demo/track.json`, and `demo/track.mp3` (~3.72 MB).

---

## 1. Installing StageForge 3D (and StageForge XR) from Chrome on Android

1. **Open Chrome for Android over HTTPS.** Visit [`https://jbrick2070.github.io/stageforge/`](https://jbrick2070.github.io/stageforge/) to install **StageForge 3D** (Studio).
   - Service worker precaching and Web MIDI both require a secure context (`https://`, or `http://localhost` / `http://127.0.0.1` during local USB port-forwarded development).
2. **Install Studio first.** Tap Chrome's **⋮** menu → **Add to Home screen** → **Install** (or accept Chrome's install prompt). Android creates a standalone **StageForge** app icon that opens `./` (`index.html`), not the XR viewer.
3. **Optional — install StageForge XR too.** Open [`https://jbrick2070.github.io/stageforge/xr-show.html`](https://jbrick2070.github.io/stageforge/xr-show.html) in Chrome, wait until **`Offline Show Ready`** appears on the landing card (confirming the shared offline cache is complete for **both** Studio and XR), and tap **⋮ → Add to Home screen → Install** to add **StageForge XR**.
4. **Verify offline launch.** Turn on **Airplane Mode**, launch **StageForge** from the home screen, and tap **Play Signal Tower** (or **Play demo**).

### Dual-install & shared-scope notes

- **Same icon, distinct labels:** both apps use the StageForge icon; distinguish them on the Android home screen by their labels (**StageForge** vs **StageForge XR**).
- **Shared `./` scope:** both manifests declare `"scope": "./"`. Tapping **One-Tap XR Show** / **Walk in VR** inside Studio or **← Back to StageForge Studio** inside XR navigates smoothly inside the active standalone window without dropping out to a browser tab.
- **Install order & intent chooser:** because both WebAPKs cover `/stageforge/`, opening a `/stageforge/` link from another Android app may display an Android **Open with** chooser. On some Chrome for Android versions, installing **StageForge XR** first causes Chrome's menu on `/stageforge/` to offer **Open in StageForge XR** in place of the install banner; installing **StageForge 3D** first (or choosing **⋮ → Add to Home screen → Install**) avoids that quirk.
- **Phone render tier:** narrow coarse-pointer screens (`<= 640 px` wide, or `<= 820 px` low-memory touch devices) automatically run on the `'low'` render tier (`DPR <= 1.5`, half-resolution Reduced effects bloom, and the procedural crowd instead of downloading the 38.9 MB desktop detailed-human GLBs).
- **Cache reset (online only):** opening `https://jbrick2070.github.io/stageforge/?sw-reset=1` while online unregisters the service worker and clears `stageforge-pwa-*` and `stageforge-concert-media-v1` caches. Never open `?sw-reset=1` or `?no-sw` while offline.

---

## 2. Reaching the Studio & APC40 Desk on a Phone (`Show desk` twice)

On phone-sized touch screens (`(pointer: coarse)` up to `700 px` wide or `500 px` tall), Studio boots into full-screen player (**Cinema**) mode after **Start a Show** so the 3D stage is unobstructed:

1. Dismiss **Start a Show** via **Enter Live Stage** (or **Close**), or tap **Play Signal Tower** to start the show immediately.
2. Tap **Show desk** (eye icon, top player bar) to exit Cinema mode and reveal the Studio transport bar and bottom lighting console.
3. Tap **Show desk** (grid icon, APC40 performance bar) to open the **APC40 mkII Signal Tower** (or **Deep House**) performance desk.
   - Use **Compact view** in the APC40 desk header to tighten pad spacing on smaller screens, and **Close** (or **Hide desk** on tablets) to fold the panel away while keeping any connected MIDI controller live.

---

## 3. Connecting an Akai APC40 mkII over USB-C with Web MIDI

Chrome for Android supports the W3C Web MIDI API (`navigator.requestMIDIAccess`), allowing a physical **Akai APC40 mkII** (or another class-compliant USB MIDI controller) to drive StageForge's 147-control performance desk directly over USB-C.

### Hardware & USB power setup

- **Use a powered USB-C hub:** unlike the original 2009 APC40 (MK1), the **Akai APC40 mkII** is **USB bus-powered** (its rear switch controls incoming USB bus power; there is no external DC power jack). Driving all 40 RGB clip pads and 16 LED knob rings draws full USB bus current, which can brown out an unpowered phone USB-C port and cause pad flicker or spontaneous disconnects.
- **Recommended cabling:**
  1. Plug a **USB-C power delivery (PD) charger or power bank** into a **powered USB-C hub** (or USB-C OTG adapter with PD charging pass-through).
  2. Connect the APC40 mkII to one of the hub's USB-A data ports using its standard USB-B to USB-A cable (verify the cable/adapter carries USB data, not charge-only).
  3. Connect the hub to the Android phone or tablet's USB-C port and turn on the APC40 mkII's rear power switch.
- **Android USB mode & exclusive access:** if Android shows a USB connection notification, keep it on data / MIDI transfer, and close any background Android DAW or MIDI utility that claims exclusive USB device access.

### Pairing in Chrome for Android

1. Open **StageForge** (`StageForge 3D`) over HTTPS (or as the installed PWA) on **Signal Tower** (the default rig) or **Files → Open Deep House rehearsal** (while online).
   - Physical DMX, Art-Net, sACN, and Web Serial outputs must remain **off** (`The controller needs a valid patch in the editor and physical output off.`).
2. Reveal the Studio HUD (**Show desk** eye icon on phones) and open the APC40 panel (**Show desk** grid icon).
3. Tap **Connect now** on the controller bar (or expand **MIDI controller connection → Enable MIDI access** to inspect ports manually).
4. **Allow MIDI + SysEx when Chrome prompts:**
   - Chrome asks for permission to access MIDI devices and send/receive **system exclusive (SysEx)** messages (`full control of MIDI devices`).
   - **With SysEx allowed (`sysex: true`):** StageForge sends a Universal Device Inquiry, switches an identified APC40 mkII into host-controlled mode, and lights its RGB pads, scene buttons, channel stops, and 16 encoder rings (`APC40 mkII connected`). When selecting ports manually under **MIDI controller connection**, select both **MIDI input** and **MIDI output**, then tap **Connect controller** (`Connect now` pairs matching input/output ports automatically).
   - **If SysEx is denied (`sysex: false` fallback):** StageForge automatically falls back to non-SysEx Web MIDI (`Controller connected, no lights` / `Select your controller’s MIDI input. SysEx is off, so an APC40 mkII cannot be identified or lit.`). Every pad, scene button, fader, knob, and **Stop All Clips** blackout still plays the desk normally without LED feedback.
5. **Check live input & pickup:**
   - Expand **MIDI controller connection** and move a fader or press a pad to verify **`Last message`** updates (for example, `90 00 7F · note 0 on, channel 1 · used by the desk`).
   - Absolute faders and knobs use soft pickup (they take over cleanly once they reach or cross the current software level).
   - Full pad, fader, knob, hold, and custom **Controller preset** details are in [`docs/apc40-deep-house.md`](apc40-deep-house.md).

### Reconnecting during a set

- **Keep playing with the desk hidden:** once connected, tapping **Close** / **Hide desk** or entering **Cinema mode** keeps the physical APC40 mkII live against the full-screen 3D stage.
- **Dialogs that pause MIDI:** opening show-mutating dialogs (**Files**, **Design stage**, **Edit cue list**), switching shows, or unplugging the USB-C hub intentionally drops the MIDI binding and releases held momentary effects. Close the dialog (or replug the hub) and tap **Connect now** to rebind in one tap.

---

## 4. Hardware Verification Status & On-Device Owner Checklist

A physical Akai APC40 mkII has been verified in Chrome 158 on the Windows RTX 4060 laptop (identity/mode handshake, startup fader CCs, pads, scenes, fader pickup, `Stop All Clips` blackout, and unplug/replug; see [`docs/apc40-deep-house.md`](apc40-deep-house.md#what-has-been-checked-on-hardware)). Automated Playwright + CDP tests verify `studio.webmanifest`, `manifest.webmanifest`, distinct manifest IDs, and offline service-worker launches on mobile viewports, **but physical Android Chrome WebAPK installation and Android USB-C OTG + APC40 mkII hardware have not yet been checked on a physical Android phone**.

Run this checklist on an Android handset before a live event:

1. [ ] In Chrome for Android, open `https://jbrick2070.github.io/stageforge/` and install **StageForge 3D**; confirm the home-screen icon is labelled **StageForge** and launches Studio (`./`) in standalone fullscreen.
2. [ ] In Chrome for Android, open `https://jbrick2070.github.io/stageforge/xr-show.html`, wait for **`Offline Show Ready`**, and install **StageForge XR**; confirm both **StageForge** and **StageForge XR** coexist on the home screen without overwriting each other (and note whether Chrome still offers **Install** if XR is installed before Studio).
3. [ ] Enable **Airplane Mode**, force-close both apps, cold-launch **StageForge**, tap **Play Signal Tower**, and verify synchronized audio + lighting play with zero network errors.
4. [ ] Still in **Airplane Mode**, cold-launch **StageForge XR**, verify **`Offline Show Ready`** / cached status, and tap **Enter 360° Cinema Show**.
5. [ ] Connect the **APC40 mkII** through a **powered USB-C hub**, reveal both **Show desk** layers in **StageForge**, tap **Connect now**, grant Chrome's MIDI + SysEx prompt, and confirm status reads **`APC40 mkII connected`** with lit RGB pads and knob rings.
6. [ ] Verify pad colour triggers, track fader soft pickup, **`Stop All Clips`** blackout toggle, playing while **Close** / **Cinema mode** hides the HUD, and one-tap **`Connect now`** recovery after unplugging and replugging the USB-C hub.
