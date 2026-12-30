# Immersive VR audience preview

StageForge includes an experimental, browser-only WebXR audience preview. It is a device-local opt-in, is **off by default**, and is not saved in show files, rig files, bundles, exports, or the desktop app. Nothing in this page is evidence of real-headset comfort, performance, legibility, or laser safety.

## Enter VR

1. Open **Display → Immersive VR audience preview (experimental)**. The setting is stored only in this browser under `stageforge.render.v1`.
2. Use a secure page:
   - **Standalone Meta Quest:** open the [StageForge HTTPS site](https://jbrick2070.github.io/stageforge/) in Meta Quest Browser (the QR code on the headset page without VR opens the same show and act as the **Open on my Quest** link).
   - **PC-linked headset:** connect the headset through its PC link/runtime, then open the same HTTPS URL in a Chromium browser that exposes WebXR `immersive-vr` for that headset.
3. StageForge shows **Enter VR** only when `navigator.xr.isSessionSupported('immersive-vr')` succeeds. Browser and headset support changes, so this runtime check—not a browser name or user-agent string—is authoritative.
4. Select **Enter VR**, read the flashing-light, moving-beam, motion-sickness, and simulated-laser warning, then select **I understand — enter VR**. The immersive session request is made from that confirmation action and requires `local-floor`.

WebXR requires a secure context for a hosted page; localhost is the development exception. Meta documents hosted immersive pages in [Meta's VR browser overview](https://developers.meta.com/vr/documentation/web/) and recommends runtime feature detection in [Browser specifications](https://developers.meta.com/vr/documentation/web/browser-specs/). The Electron editions deliberately hide the VR opt-in and entry button.

The acknowledgement lasts for the current page load only. Reloading restores the first-entry warning. The opt-in remains off on another device or browser profile and stays off by default until StageForge has real-headset evidence and a separate promotion decision.

## Controllers and menu

Both tracked controllers have a four-metre pointer ray and a reticle over selectable menu controls. Aim at a highlighted control, then use either input below. One press edge activates at most one control; holding or repeating a start event does not repeat it.

| Controller input | StageForge action |
| --- | --- |
| Primary select / trigger (`select`) | Activate the highlighted menu control |
| Squeeze / grip (`squeeze`) | Activate the highlighted menu control |
| Thumbsticks and free movement | No smooth locomotion; not mapped |

The in-scene menu contains only preview actions:

| Menu controls | Action |
| --- | --- |
| Stage front, Floor, Mezzanine, Balcony, FOH | Blink-teleport to the selected audience viewpoint; FOH reuses StageForge's authored FOH framing |
| Seated 1.2 m / Standing 1.6 m | Set eye height above the selected viewpoint floor, then blink-teleport |
| Snap −30° / +30° | Turn in 30-degree steps, with the same blink transition |
| Reset view | Clear the snap-turn offset and blink back to the selected viewpoint |
| Vignette | Toggle the optional view vignette |
| Cue Back / Cue Go | Operate the existing preview cue stack |
| Haze − / + | Change preview haze in 10% steps |
| Demo Play / Pause; Mute / Unmute | Control the bundled demo preview |
| Preview limit / full-rate preview | Show limiter state; disabling the limiter requires two deliberate selections after the entry warning |
| Standalone Low / PC Link High | Save the profile for the **next VR entry**; it does not rebuild the current session |
| Exit VR | Ask the browser to end the immersive session |

The menu cannot arm physical output, acknowledge real-world pre-flight items, open files, or enable the AI bridge. Mezzanine and balcony can be labelled virtual preview elevations when the venue has no authored tier.

## The show page (`xr-show.html`)

The show page opens on the show with the menu closed. This section is about that page only. The Studio's VR preview above keeps its own menu and controls.

- **On arrival:** nothing is drawn but a short hint, `Trigger or pinch for the menu`, for 8 seconds, the first time you enter after opening the page. It sits low in the view and never covers the stage.
- **MENU button:** looking down more than 15 degrees shows a small MENU button about 30 degrees below eye level. It goes away when the wearer looks up past 8 degrees. Looking at it for 1.2 seconds opens the quick menu, which is the way in with no controller and no hands.
- **Open the quick menu:** pull the trigger or pinch with no button under the ray, or press A or X. It opens in front of where the wearer is looking. A pull that misses the panel while a menu is open does nothing. It never opens during the fade in, a seat change or an intermission.
- **Quick menu:** Next act (Next section on other shows, Next look on a visitor's own stage), Seat (moves to the next free seat and says which), Pause or Play, and Sound off or Sound on. Below them are MORE, CLOSE and EXIT. It stays open after a choice, except Next act, which closes it.
- **MORE:** the full menu, with every button it had before. BACK returns to the quick menu and HIDE HUD closes it.
- **TAP FOR SOUND:** while the browser is blocking the sound, this button shows low in the view whether the menu is open or closed. Sound can only start on a completed select, so Play, Restart, Spatial audio and TAP FOR SOUND act when the trigger or pinch is released.
- **Controllers:** the thumbstick turns 30 degrees, once per push, the same as Snap. It must come back inside 0.35 before it turns again. A or X opens and closes the menu. B or Y plays or pauses, and if the browser refuses to restart the sound from a button, TAP FOR SOUND shows. None of these act during a seat change, an intermission or the fade in, and a button already held on arrival is ignored. Forward and back on the stick do nothing.
- **Buzz:** a controller that has a motor gives a soft tick when the ray moves onto a button and a firmer one on a press. A missing or failing motor is ignored.
- **Room colour:** the venue floor, walls and crowd take a soft tint of the show's lighting colour while still going dark on blackout.
- **Softer lamp halos and LED wall glow:** lamps show a wider, softer halo in the headset show, and flat main LED walls add a soft edge glow in the wall colours (off on curved walls, tilted screens, Signal Tower, and blackout).
- **In the Crowd seat:** a fifth seat, **CROWD** (key `5`), stands on the audience floor facing the stage.
- **On-Stage seat on Easy Build stages:** picks the nearest clear, level spot on the decks (keeping away from the DJ booth, scenery feet, and deck gaps; blocked if any truss is lower than 2.9 m above the deck).
- **Real decks on Easy Build stages:** stages made in Easy Build show their stairs, aluminium frame edge, and cloth skirt in the headset while keeping stairs clear of scenery feet.
- **Point and stand (Easy Build stages):** hold the grip (or choose **MOVE** in the quick menu for hands/gaze) and aim at a deck, riser, or the floor; a cyan ring shows where you can stand (red where you cannot). Release the grip or pull the trigger to blink there, keeping the direction you look.
- **Build in VR (Easy Build stages):** open the quick menu and choose **BUILD**. The crowd clears and a low panel offers all eight pieces as simple blocks (green fits, red doesn't); aim and pull the trigger, pinch, or click to place one. Drag a placed piece (more than 0.15 m) to move it, or select it and press a free spot on the stage or floor to move it without dragging. While holding a piece, the held controller's stick turns it (left/right) and raises or lowers a deck (up/down) without turning your view. Row 2 offers **UNDO**, **TURN**, **LOWER**, **HIGHER**, **SMALLER**, **BIGGER**, **COPY**, and **DELETE** (grey when unavailable for the selected piece). **DONE** rebuilds the real decks, scenery, and crowd; **CANCEL** puts back the stage from before you entered Build. Leaving VR in the middle keeps what you finished placing.

  | Input | Place / move | Turn / raise / size | Move yourself |
  | --- | --- | --- | --- |
  | Controller | Trigger to place, drag a piece (> 0.15 m), or press a free spot while selected | Held stick turns & raises/lowers; row-2 panel buttons work anytime | Grip + aim ring (when not holding), or **MOVE** |
  | Hands | Pinch to place, drag, or press a free spot while selected | Row-2 panel buttons | **MOVE** in panel |
  | Gaze | Dwell on panel buttons (disabled while a controller is connected) | Row-2 panel buttons | **MOVE** in panel |
- **Keep what you built:** after each accepted change in Build mode, the page updates its address with `?build=…` (dropping `?walk=`), so a reload or leaving VR keeps the stage. Press **CANCEL** to restore the previous stage and address. Back on the landing screen, **Your stage is ready to keep** offers **Keep this stage** (opens it in the main app) and **Copy the link** (copies a shareable public link). The back link also carries your `?build=` link so going back never loses it. If a browser refuses to update the address, the page keeps your draft and warns you to keep it before closing.
- **Flat view:** on a desktop or phone, the `Headphones? Turn on Spatial Audio` offer sits inside the controls panel and is hidden with it.
- **Picture size:** on a Quest the show starts at three quarters of full size. It grows while frames arrive in time and shrinks when they come late. If the browser ignores that, the edges of the picture get softer instead.

### First visit on a headset

No real headset has tried this show yet, so one short visit tells us more than any test on a computer. Use the plain address, `https://jbrick2070.github.io/stageforge/xr-show.html`, in the headset's own browser. No developer tools are needed.

**By eye, about 10 minutes.** Write down anything that looks or feels wrong.

1. Press Enter XR Show. Are you in the theatre, and is there sound?
2. Do the theatre lights start up and then go down?
3. Is the picture sharp enough from the mixing desk seat?
4. Does the hint go away, and does the trigger open the small menu?
5. Does the thumbstick turn you, one step for each push?
6. Try all five seats. Is any of them wrong or uncomfortable?
7. Go to Act 4. Do the wristbands in the crowd light up?
8. Watch Act 5 and Act 7 past their peaks. Do they stay smooth?
9. Leave VR. Under the Enter button, press Copy report and send it to yourself.

**Your own stage & building in VR (about 5 minutes).**

1. Open your own stage from a link (`xr-show.html?build=...`). Does it load with the right colours, haze, and real decks?
2. Hold the grip (or choose **MOVE**) to point at a wing and release to stand on it.
3. Open the quick menu and choose **BUILD**. Place a piece, turn it, and raise a deck with the stick or row-2 buttons.
4. Press **DONE** and confirm the real decks, scenery, and crowd return cleanly.
5. Leave VR and press **Keep this stage** on the landing screen — does it open in the main app?
6. Try taking the headset off in the middle of building and putting it back on. Does your draft stay?

**Comparing.** Pick one act, such as Act 5. Visit it once for each line below and copy the report each time.

| Add to the address | What it does | What to look for |
| --- | --- | --- |
| `?vrscale=0.65` | A smaller picture that never changes size | Is it smoother? Can you still read the menu? |
| `?vrscale=1` | A full-size picture that never changes size | Is it sharper? How many frames came late? |
| `?vrhz=90` | Asks the headset for 90 pictures a second | Does it stay smooth? |
| `?vrlook=light` | The simpler look | Does that fix a slow act? |

A setting lasts for that visit only, and nothing is saved. Use `&` instead of `?` if the address already has a question mark.

**Reading the report.** 95% of frames on time or more is Smooth, 85% or more is Mostly smooth, less is Choppy. A high share of late frames during heavy page work is a reason to check the code as well as the picture size. A low share leaves the cause open. The work estimate uses a moving average from earlier frames. The [longer checklist](./quest-prep-checklist.md) needs developer tools, so use it only if a report shows a problem.

## Your own stage

A shared Easy Build link opens directly on the headset page when you replace the main page with `xr-show.html?build=...`. Your stage loads in its own colours and haze with its real decks, plays along to the demo track, and never needs the device it was built on. If a stage link is broken or too long, the page opens Signal Tower instead with a short notice.

## Comfort and quality controls

- Movement is viewpoint teleport only, with a 0.12-second fade-to-black/fade-in blink. There is no default smooth locomotion.
- Snap turning is 30 degrees. The vignette is optional and off until selected.
- **Standalone Low** uses framebuffer scale `0.75` and foveation `0.65`; **PC Link High** uses scale `1.0` and foveation `0.25`. The choice is stored device-locally as `stageforge.webxr.profile.v1` and applies on the next entry.
- `OculusBrowser` selects Standalone Low as an initial heuristic; other user agents select PC Link High. This heuristic does not establish compatibility: the WebXR feature check and StageForge's detected renderer tier remain authoritative, including scenery, particle, and laser caps.
- Sprint 23 optional looks are suppressed in VR until headset evidence exists. The XR path renders directly without the desktop bloom composer.
- **B4 Editor-VR Optics Parity & Render Clamp:** With the zero-allocation XR render-domain safety clamp (`src/engine/xrRenderClamp.ts`) active across state, bumps, `audioMap`, audio-reactive strobe bars, ArtNet/GDTF external preview, secondary LED walls, and lasers, Editor-VR lifts blind suppression of glare, mirror ball (desktop cubemap probe released immediately at WebXR lease entry and sparkle fan kept off in XR), ballad phones (zero-draw embedded OLED screens on concert crowds), and confetti (`<= 800` XR ribbons) inside the `270 / 760,000 / 26 / 1` emulator budget (`250` high / `256` low stereo calls measured on Arena in `docs/receipts/xr-budget-B4.json`), backed by the fixed 7-step XR fallback ladder.
- **B4 XR Presence Modes (strictly default-off pending physical device certification):**
  - **Spatial PA Audio (`src/xr/spatialPaGraph.ts`, default OFF):** Lazy-loaded opt-in with a one-time dismissible HUD hint (`"Headphones? Turn on Spatial Audio"`). Routes stereo main arrays through cascaded 120 Hz Butterworth HPF + dual mono-input HRTF panners, mono `(L+R)*0.5` 120 Hz LPF sub, deterministic unit-L2 room convolver capped to `<= 76,800` frames / `<= 614,400 B` / `RT60 <= 1.6 s` in XR, optional unlocalized stereo crowd bed (`<= -14 dB`), and a `-6 dB / 20:1` safety limiter strictly upstream of `XrShowAudio`'s master gain node.
  - **Cinema Look-Around (`src/xr/cinemaLookInput.ts`):** Pointer drag, touch drag (`touch-action: none`), and right-stick look (`0.16` deadzone) with `[-42°, +52°]` pitch clamp and continuous yaw; disabled automatically during WebXR presentation.
  - **Direct Side-by-Side 3D (`src/xr/sbsStereoView.ts`, default OFF):** Full (`3840×1080`, two `1920×1080` eyes) and Half (`1920×1080`, two `960×1080` eyes) direct stereo rendering at `pixelRatio = 1`, locked `16:9` optical aspect, bounded IPD `[55, 72] mm` (default `63 mm`), single simulation/control tick per stereo eye pair, and matched dual-eye DOM overlays.

## Flash, laser, pre-flight, and physical-output interlocks

- Before the first immersive request in each page load, StageForge warns about flashing lights, moving beams, photosensitivity, motion sickness, and stopping if unwell.
- Entry forces the preview flash limiter on. StageForge source events are capped at no more than three flashes per second. Uploaded video, animated ILDA clips, and camera motion are outside that source-event limiter. Full-rate preview requires two menu selections, clears on exit or headset hiding, and cannot be enabled while the device requests reduced motion.
- Beams and laser ribbons fade near each eye from 1.0 m and are gone by 0.3 m. This reduces preview white-out; it is not a laser-safety calculation or certification.
- The warning and menu state that lasers are simulated visualization only and require real pre-flight/LSO review. The menu displays the existing pre-flight badge, but cannot acknowledge or bypass it.
- VR entry is blocked while physical DMX output is armed or live. Physical output cannot be armed while an XR chooser, session, teardown, or unresolved late browser session owns the page-level interlock. A rejected `session.end()` remains fail-closed until the browser supplies an authoritative `end` event or the page is reloaded after leaving VR.

## Evidence boundary

The automated acceptance uses a scoped WebXR emulator that drives Three.js r187's real `WebXRManager`/`XRWebGLLayer` path. It covers capability detection, warning and output-gate order, `local-floor`, two-eye rendering, reference-space and late-session failures, normal/system/rejected exit, React unmount/remount, ten entry/exit cycles, controller selection, every menu workflow, visibility hiding, resource/listener/loop restoration, and unchanged non-VR tests.

The canonical Arena Rock emulator sample in the final B5 receipt ([xr-budget-B5.json](./receipts/xr-budget-B5.json), `96b16c0`) measured **250 stereo draw calls / 750,572 triangles (`pc-link-high`) and 256 stereo draw calls / 750,592 triangles (`standalone-low`), 24 renderer textures, and one VR-owned menu texture** (`-10` stereo draw calls vs Receipt Zero `887d5dd`, even with Editor-VR glare, mirror ball, and ballad-phone parity restored), within the conservative emulator caps of 270 / 760,000 / 26 / 1. (The opt-in 8-model catalog `Arena Touring Rig` measured `300` stereo calls / `150` per view, `727,488` triangles, and `24` textures in Editor-VR, engaging the XR fallback ladder automatically.) Those are software-emulator counts, not headset frame-time, comfort, thermal, battery, legibility, or safety measurements.

No real headset has been tested, and no iOS Safari spatial-audio run or physical OLED 3D glasses device has been certified yet. Building in VR (Build mode, point-and-stand, and Easy Build stages in VR) has been tested with a pretend headset (the scoped WebXR emulator) only — no real Quest headset has tried it yet. Automated `npm run gate:wave` verifies desktop/browser/emulator hardware behavior and does not certify physical Quest, Safari, or glasses hardware. All experimental VR/XR presence modes (Editor-VR opt-in, Spatial PA Audio, Direct SBS 3D) remain default-off; Promotion requires both the completed real-headset checklist and an explicit promotion decision.

## Owner on-headset checklist

This list is for the Studio's VR preview. For the show page, start with [First visit on a headset](#first-visit-on-a-headset).

Record headset model, OS/browser version, connection mode (standalone or PC link), selected quality, exact StageForge revision, and venue before starting.

1. **Initial scale:** Enter at Audience Floor / Standing and record whether the stage, people, fixtures, deck height, and one-metre scene scale feel physically plausible; note any immediate stereo mismatch.
2. **First warning:** On a fresh page load, confirm the photosensitivity/motion-sickness and simulated-laser warning appears before the headset permission/session request, and that cancel leaves the desk unchanged.
3. **Every seat and posture:** Visit Stage Front, Floor, Mezzanine, Balcony, and FOH in both Standing (1.6 m) and Seated (1.2 m). Record scale, clipping, floor height, sightline, and whether virtual-tier labels are honest for this venue.
4. **Reach:** From every seat/posture combination, confirm the menu is comfortably reachable with each controller without leaning, twisting, or crossing the guardian boundary.
5. **Menu legibility:** Read the cue/haze/demo status, pre-flight badge, laser note, quality state, limiter state, and every button at normal posture; record blur, eye strain, overlap, or clipped text.
6. **Controller mappings:** With left and right controllers, verify the ray/reticle, primary trigger/select, and squeeze/grip each activate exactly one highlighted item per press and never repeat while held.
7. **Teleport and comfort:** Exercise every seat teleport, Reset, repeated ±30-degree snap turns, and vignette off/on. Confirm the blink fully covers movement and record nausea, disorientation, unexpected smooth movement, or controller drift.
8. **Ten-minute use:** Run a representative cue/demo sequence for at least ten continuous minutes. Record comfort symptoms, heat, battery change, tracking loss, browser warnings, crashes, and whether optional work pauses when the system menu hides the session.
9. **Stereo rendering and performance:** Inspect near and far beams, laser ribbons, LED walls, smoke/CO2, crowd, deck, and scenery in both eyes while turning the head. Record per-eye mismatch, shimmer, near-eye white-out, judder, dropped-frame feel, and measured browser/headset performance telemetry if available—do not substitute emulator counts.
10. **Laser note and pre-flight:** Confirm the simulated-visualization/LSO note and current pre-flight label remain visible and cannot arm or acknowledge real output. Verify beams/ribbons fade before crossing the face without treating that as real laser-safety evidence.
11. **Exit and re-entry:** Exit from the menu and the headset system UI, then re-enter at least ten times. Confirm one render loop, restored desktop camera/controls/size, no stale controller rays/menu, limiter reset, and physical output remains blocked until each session authoritatively ends.
12. **Demo sync:** Play, pause, mute/unmute, Cue Go/Back, and run the full bundled demo. Compare visible hits, breakdown, finale, audio, and left/right-eye timing; record drift or actions that fire twice.

