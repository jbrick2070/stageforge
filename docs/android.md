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
2. **Install Studio from Chrome's menu.** Tap Chrome's **⋮** menu → **Add to Home screen** → **Install** (or accept Chrome's install prompt). Android creates a standalone **StageForge** app icon that opens `./` (`index.html`), not the XR viewer.
3. **Confirm offline cache readiness (`Saved for offline use`).** Open [`https://jbrick2070.github.io/stageforge/xr-show.html?show=signal-tower`](https://jbrick2070.github.io/stageforge/xr-show.html?show=signal-tower) in Chrome and wait until **`Saved for offline use`** appears on the landing card. That badge confirms the shared service-worker precache has finished installing for **both** Studio and XR.
4. **Optional — install StageForge XR too.** While on `xr-show.html`, tap **⋮ → Add to Home screen → Install** if you also want a standalone **StageForge XR** home-screen icon.
5. **Verify offline launch.** Turn on **Airplane Mode**, launch **StageForge** from the home screen, and tap **Play Signal Tower** (or **Play demo**).

### Dual-install & shared-scope notes

- **Same icon, distinct labels:** both apps use the StageForge icon; distinguish them on the Android home screen by their labels (**StageForge** vs **StageForge XR**).
- **Shared `./` scope:** both manifests declare `"scope": "./"`. Navigating between Studio (**One-Tap XR Show** on **Start a Show**, **Walk in VR** in the top mode rail, or **Shows → Signal Tower in 360° VR →**) and XR (**← Back to StageForge Studio**) stays inside the active standalone window without dropping out to a browser tab.
- **Android link handling & menu behavior:** because both WebAPKs cover `/stageforge/`, opening a `/stageforge/` link from another Android app may display an Android **Open with** chooser. Depending on Chrome for Android's version, once one app in `/stageforge/` is installed, Chrome's menu on the other page may show **Open in …** alongside or instead of an automatic install banner; use **⋮ → Add to Home screen → Install** and check both install orders on the target handset (see §4).
- **Automatic `'low'` render tier on mobile devices (`resolveRenderTier`):** StageForge selects the `'low'` render tier (`DPR <= 1.5`, half-resolution Reduced effects bloom, and the procedural crowd with zero 38.9 MB detailed-human GLB fetches) whenever `width <= 640 px`, `deviceMemory <= 2 GB`, or a coarse-pointer touch screen has `Math.min(width, height) <= 820 px`, `<= 6` CPU cores, or `<= 4 GB` device memory.
- **Updates:** Save open work and close all StageForge and StageForge XR tabs or installed windows to let a downloaded update take over. Existing windows keep their offline assets until they close.
- **Cache reset (online only):** opening `https://jbrick2070.github.io/stageforge/?sw-reset=1` while online unregisters the service worker and clears `stageforge-pwa-*` and `stageforge-concert-media-v1` caches. Never open `?sw-reset=1` or `?no-sw` while offline.

---

## 2. Reaching the Studio & APC40 Desk on a Phone (`Show desk` twice)

On phone-sized touch screens (`(pointer: coarse)` up to `700 px` wide or `500 px` tall), Studio boots into full-screen player (**Cinema**) mode after **Start a Show** so the 3D stage is unobstructed:

1. Dismiss **Start a Show** via **Enter Live Stage** (or **Close**), or tap **Play Signal Tower** to start the show immediately.
2. Tap **Show desk** (eye icon, top player bar) to exit Cinema mode and reveal the Studio transport bar and bottom lighting console.
3. Tap **Show desk** (grid icon, APC40 performance bar) to open the **APC40 mkII Signal Tower** (or **Deep House**) performance desk.
   - Phone screens automatically format the APC40 desk into a scrollable 4-pad-wide touch layout with a **Close** button in its header (closing the panel keeps any connected MIDI controller live). Non-phone viewports keep a **Hide desk** toggle on the APC40 bar, and wide viewports (`>= 1080 px`) also expose **Compact view** in the APC40 desk header.

---

## 3. Connecting an Akai APC40 mkII over USB-C with Web MIDI

Chrome for Android supports the W3C Web MIDI API (`navigator.requestMIDIAccess`), allowing a physical **Akai APC40 mkII** (or another class-compliant USB MIDI controller) to drive StageForge's 147-control performance desk directly over USB-C.

### Hardware & USB power setup

- **Use a powered USB-C hub:** an **Akai APC40 mkII** takes its power over USB (check the manual for your unit), so lighting its pads and knob rings can ask more of a phone USB-C port than it supplies, which can cause pad flicker or disconnects. This has not been tried on an Android phone here.
- **Recommended cabling:**
  1. Plug a **USB-C power delivery (PD) charger or power bank** into a **powered USB-C hub** (or USB-C OTG adapter with PD charging pass-through).
  2. Connect the APC40 mkII to one of the hub's USB-A data ports using its standard USB-B to USB-A cable (verify the cable/adapter carries USB data, not charge-only).
  3. Connect the hub to the Android phone or tablet's USB-C port and turn on the APC40 mkII's rear power switch.
- **Android USB mode & exclusive access:** if Android shows a USB connection notification, keep it on data / MIDI transfer, and close any background Android DAW or MIDI utility that claims exclusive USB device access.

### Pairing in Chrome for Android

1. Open **StageForge** (`StageForge 3D`) over HTTPS (or as the installed PWA) on **Signal Tower** (the default rig) or **Files → Open Deep House rehearsal** (while online).
   - Physical DMX, Art-Net, sACN, and Web Serial outputs must remain **off** (`The controller needs a valid patch in the editor and physical output off.`).
2. Reveal the Studio HUD (**Show desk** eye icon on phones) and open the APC40 panel (**Show desk** grid icon).
3. Tap **Connect now** inside the APC40 desk header (or expand **MIDI controller connection → Enable MIDI access** to inspect ports manually).
4. **Allow MIDI + SysEx when Chrome prompts:**
   - StageForge requests `navigator.requestMIDIAccess({ sysex: true })` first so Chrome asks for permission to access MIDI devices and send/receive **system exclusive (SysEx)** messages (`full control of MIDI devices`).
   - **With SysEx allowed (`sysex: true`):** StageForge sends a Universal Device Inquiry, switches an identified APC40 mkII into host-controlled mode, and lights its RGB pads, scene buttons, channel stops, and 16 encoder rings (`APC40 mkII connected`). When selecting ports manually under **MIDI controller connection**, select both **MIDI input** and **MIDI output**, then tap **Connect controller** (`Connect now` pairs matching input/output ports automatically).
   - **If only SysEx is unavailable (`sysex: false` fallback):** when a browser grants basic MIDI while rejecting `sysex: true`, StageForge automatically falls back to `requestMIDIAccess({ sysex: false })` (`Controller connected, no lights` / `Select your controller’s MIDI input. SysEx is off, so an APC40 mkII cannot be identified or lit.`). Every pad, scene button, fader, knob, and **Stop All Clips** blackout still plays the desk normally without LED feedback.
   - **If MIDI permission is blocked outright:** both requests reject and the **MIDI controller connection** section displays **`MIDI access was denied or is unavailable. Use the on-screen controls.`** *(Because that detailed status text lives inside the collapsible **MIDI controller connection** `<details>` section, expand **MIDI controller connection** whenever **Connect now** leaves the header pill unchanged.)* Re-enable MIDI permission in Chrome's site settings (tune/lock icon next to the URL) or play the identical on-screen desk by touch.
5. **Check live input & pickup:**
   - Expand **MIDI controller connection** and move a fader or press a pad to verify **`Last message`** updates (for example, `90 00 7F · note 0 on, channel 1 · used by the desk`).
   - Absolute faders and knobs use soft pickup (they take over cleanly once they reach or cross the current software level).
   - Full pad, fader, knob, hold, and custom **Controller preset** details are in [`docs/apc40-deep-house.md`](apc40-deep-house.md).

### Reconnecting during a set

- **Keep playing with the desk hidden:** once connected, tapping **Close** / **Hide desk** or entering **Cinema mode** keeps the physical APC40 mkII live against the full-screen 3D stage.
- **Unplugging vs opening show-mutating dialogs:**
  - Unplugging a connected controller transitions the link pill to **`APC40 mkII disconnected`** (or **`Controller disconnected`**), keeping **Connect now** visible on the APC40 bar once replugged.
  - Opening show-mutating dialogs (**Files**, **Design stage**, **Edit cue list**) or switching shows intentionally resets the MIDI session to **`No controller connected`** and releases held momentary effects. On phones (where the closed APC40 bar hides the link pill while no controller is bound), close the dialog, tap **Show desk** (grid icon) to open the APC40 panel, and tap **Connect now** to rebind.

---

## 4. Hardware Verification Status & On-Device Owner Checklist

A physical Akai APC40 mkII has been verified in Chrome 158 on the Windows RTX 4060 laptop (identity/mode handshake, startup fader CCs, pads, scenes, fader pickup, `Stop All Clips` blackout, and unplug/replug; see [`docs/apc40-deep-house.md`](apc40-deep-house.md#what-has-been-checked-on-hardware)). Automated Playwright + CDP tests verify `studio.webmanifest`, `manifest.webmanifest`, distinct manifest IDs, and offline service-worker launches on mobile and desktop viewports, **but physical Android Chrome WebAPK installation and Android USB-C OTG + APC40 mkII hardware have not yet been checked on a physical Android phone**.

Run this checklist on an Android handset before a live event:

1. [ ] In Chrome for Android, open `https://jbrick2070.github.io/stageforge/` and install **StageForge 3D**; confirm the home-screen icon is labelled **StageForge** and launches Studio (`./`) in standalone fullscreen.
2. [ ] In Chrome for Android, open `https://jbrick2070.github.io/stageforge/xr-show.html?show=signal-tower`, wait for **`Saved for offline use`**, and install **StageForge XR**; confirm both **StageForge** and **StageForge XR** coexist on the home screen without overwriting each other (also test the reverse install order — XR first, then Studio via **⋮ → Add to Home screen → Install**).
3. [ ] Enable **Airplane Mode**, force-close both apps, cold-launch **StageForge**, tap **Play Signal Tower**, and verify synchronized audio + lighting play with zero network errors.
4. [ ] Still in **Airplane Mode**, cold-launch **StageForge XR**, verify **`Saved for offline use`** / cached status, and tap **Enter 360° Cinema Show**.
5. [ ] Connect the **APC40 mkII** through a **powered USB-C hub**, reveal both **Show desk** layers in **StageForge**, tap **Connect now**, grant Chrome's MIDI + SysEx prompt, and confirm status reads **`APC40 mkII connected`** with lit RGB pads and knob rings (also check Chrome's behavior when denying vs allowing the MIDI prompt).
6. [ ] Verify pad colour triggers, track fader soft pickup, **`Stop All Clips`** blackout toggle, playing while **Close** / **Cinema mode** hides the HUD, and **`Connect now`** recovery after unplugging/replugging the USB-C hub and after opening/closing a dialog.
