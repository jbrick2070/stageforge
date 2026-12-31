# Levels and Easy Build

StageForge offers four clear studio levels in the top mode rail so newcomers and hobbyists can enjoy shows or assemble a stage without learning a full DMX console first:

- **Watch** hides the lighting desk for a clean cinema view of the stage (with a quick **Build** button and a **Blackout** button in the bottom-left corner). **Start the show** opens here; buttons fade while the show plays, and **Show desk** or `H` brings the desk back.
- **Lights** shows the focused lighting desk, looks, and cues.
- **Build** opens **Easy Build** directly over the live 3D stage (hiding the navigation hint, controller guide, and idle controller pill while open, and wrapping the bottom bar cleanly on narrower laptop screens).
- **Pro** switches to the full studio toolbar; clicking **Easy** in the brand block returns to the focused view.

In **Watch**, **Lights**, and **Build**, **Space** plays and pauses the music, while **K** toggles operator blackout at every level (in **Pro**, **Space** stays operator blackout).

## Start Panel

On first visit, the **Start a Show** panel highlights three picture cards (**Watch a show**, **Make your stage**, and **Use your song**) above one primary **Start the show** button and **Open Show…**. Advanced options sit inside the collapsible **More** fold: **Play Signal Tower**, **Start with Signal Tower**, **Empty stage**, **Import MVR…**, **One-Tap XR Show**, the DMX-off default note, and the rig/resolution readout.

## Who's Driving the Lights

Easy Build always shows a status pill reading **Lights follow the music** when Auto-LD is running, or **Manual lights · Resume** after taking over in the Lights desk or with **Auto-LD**. Adjusting mood colours or haze in Easy Build keeps the lights following the music. Tapping **Manual lights · Resume** hands lighting back to the music (unless a take is playing or live output is active). Typing a stage name for the big screen in Easy Build keeps automatic lights running. Pressing Play lights an Easy Build stage at once in your mood's colours.

## Guided First Show

The first time you open **Easy Build** (outside `?probe`, automated runs, and Pitch Viewer — or anytime with `?coach=1`), a compact coach card tracks four steps: **Pick a starting stage**, **Add your song**, **Press Play it** (ticks once music actually plays and stays ticked), and **Make a phone clip** (ticks once a phone clip export finishes, not just when opening the window). Skipping or completing it hides the coach for good and clears its step progress. **Help** also includes **Your first show in 4 steps** with an **Open Easy Build** launcher.

## Starter Kits

When the active rig was not made by Easy Build (or when you click **Starting stages** inside Easy Build), Easy Build opens with eight starter kits, each showing a picture of its stage (and its phone badge on phones) before you pick it:

- **Club** — compact 8 m club deck, straight 4 m truss, washes, beams, hazer, and smoke jets.
- **Festival** — 20 m festival mainstage with a runway, three 11 m truss rows, beams, washes, lasers, floor lasers, floor beam, and smoke jets.
- **Laser dome** — 14 m warehouse stage with a thrust deck, an 8 m overhead laser ring, floor lasers, and twin hazers.
- **Start empty** — clean 14 m arena deck with an empty 8 m truss row ready for parts.
- **Catwalk** — 18 m arena stage with a central walkway into the crowd and flanking star sculptures.
- **Twin towers** — 12 m warehouse stage with raised wings, DJ riser, and marquee towers.
- **Deep sea** — 20 m festival thrust stage framed by giant tentacles around the DJ riser.
- **Star gate** — 16 m arena thrust stage with an overhead ring truss, central arch, and stepped front blocks.

**Runs well on phones** is a conservative playback recommendation. Empty stages can qualify as-is. For a lit stage, keep Crowd at 0%, use a small truss setup, and leave floor effects, scenery, and side screens off. If Crowd is the only setting keeping your stage from qualifying, the Crowd slider offers a tip. None of the current library layouts qualify for the phone recommendation, so searching the gallery for **phone** returns no layouts. Go **Back to starters** and choose **Start empty** to begin with a recommended stage.

**Browse 120 stage layouts** opens with twelve favourite layouts across the first two pages (six per page), each showing a picture of its lit stage (falling back to the drawn plan if the image can't load). Searching or filtering by category returns to the full library order.

## My stages

Click **Keep in My stages** (under Mood and Haze on desktop, or at the end of the Mood tab on a phone) to save up to **24** Easy Build recipes inside this browser (`stageforge.easystages.v1`). **My stages** appears above the starter kits when you open **Starting stages** (starred stages first, then newest, with a search box once you have more than 6), and lets you open, star, rename (card label only — never changes the LED wall text), or remove any entry. A small picture of each stage is taken when you keep it and stays in this browser only (`stageforge.easystagepics.v1.*`; pictures are skipped during blackout and never block saving a stage). My stages live **in this browser only** and never hold songs or cues; use **Share** to move a stage to another device.

## Parts, Letters, Slots, and Mirror

Every Easy Build stage round-trips cleanly between a compact recipe (`EasyRecipe`) and ordinary StageForge rig data (`RigConfig` + `ShowState`), keeping `fixturePlacement.ts` as the single source of truth:

- **On the truss:** Moving light (`b`), Wash light (`w`), Laser (`l`), Strobe (`s`), `.` for empty.
- **On the floor:** Floor laser (`f`), Smoke jets (`k`), Hazer (`h`), Floor beam (`p`), `.` for empty.
- **Slot counts:** Straight and V truss rows have **9 slots** (centre at index `4`, up to 3 rows). A Ring truss has **12 slots** (front centre at index `3`, 1 row). The stage floor has **9 slots** along the downstage edge.
- **Mirror:** On by default. Tapping a part fills the centre slot first and then symmetric mirror pairs outward (`8 - i` on straight/V/floor; `(6 - i + 12) % 12` on a ring). The `−` button removes the outermost part of that type (and its mirror twin when Mirror is on).
- **Light my stage:** Under **Mirror** on the **Lights** tray, fills empty slots on your trusses and floor with symmetric lights suited to the room (on phones it uses the lighter club targets and leaves the floor unchanged), keeps every light you already placed (mirroring any single light onto its empty twin), and can be reversed in one Undo step.

## Pieces

Easy Build starts with a **Lights | Pieces** switch above the tray (opening on **Lights**). Switching to **Pieces** hides the light rings and shows eight stage pieces in two groups — **Decks** (**Floor block**, **Wing**, **Catwalk**, **DJ riser**) and **Scenery** (**Marquee**, **Arch**, **Star**, **Tentacle**) — up to **12 pieces** total (at most **6 scenery pieces**). With **Mirror** on, tapping a piece adds its symmetric twin in the same Undo step when there is room. **On your stage** lists every added piece with a **Remove** button (a deck cannot be removed while scenery still stands on it). Drag any piece from the tray or its round handle on the 3D stage to move it (green outline fits, red outline doesn't, **Snap** aligns to nearby deck edges or the 0.5 m grid), or drop an existing piece back on the tray to remove it. Selecting a piece shows a bar (**Look closer**, **Lower**, **Higher** on decks, **Turn**, **Smaller**, **Bigger**, **Copy**, **Delete**) and four edge handles on decks to resize in 0.5 m steps. **Look closer** frames the camera smoothly on the selected piece (holding off auto-camera cuts until you press **Front**, **Angle**, or **Top**). With a handle or bar focused, **Arrows** nudge (0.5 m, or 0.1 m with Snap off), **R** turns, **Delete**/**Backspace** removes, and **Esc** clears selection (**K** stays blackout). Changing room, stage shape, width, or height asks before removing any piece, and pulling a slider back restores its original size without adding an Undo step.

Select a **Wing** in **On your stage** and press **Mirror wing with scenery**. In VR Build, select the Wing and choose **MIRROR WING**. The new Wing keeps the original dimensions and height, and its scenery keeps its scale with reflected positions and angles. You can undo the whole addition in one step. If the other side is occupied, the reflected scenery lacks support, or the addition exceeds a piece limit, the builder explains why it cannot place the group.

## Audience view

Choose **Audience** beside the stage view controls, or on the **Stage** tab on a phone. The view is available in the Easy Build rooms (Club, Warehouse, Arena, and Festival). The preview places your eye 1.6 m above a usable standing spot. It tries the stage front, then the audience floor, then explains when it uses front of house. A deep runway or solid scenery can block the view. An open arch can leave a view through to the performer.

On a populated audience floor, **Try front of house** appears when that spot is available. The preview checks Easy Build decks and scenery for standing clearance and sightlines, and uses crowd spacing to find room to stand. People, imported objects, and other venue geometry may still obscure either view. Choose **Front** to restore the full-stage frame. Viewing the stage from the audience leaves your show edits and playback as they were.

## Undo, Desk Controls, and Pro Edits

- **Undo / Redo** covers structural rig changes: kits, parts, room, truss shape, stage shape, truss height, stage width, truss rows, and crowd density. Dragging a slider records a single Undo step per drag gesture.
- **Mood colours** and **Haze** update the live desk look immediately (including a one-click haze hint whenever beams or lasers are placed with low haze), matching standard desk look edits outside document history.
- **Pro edits:** Opening **Stage designer** or editing any non-Easy rig property in Pro tools (platforms, pods, fixture poses, props, LED wall curve/wings/cabinets, PA/monitors, power settings, or stage name) converts the rig beyond the Easy Build slot grid. Returning to Easy Build detects the custom rig (`recipeFromRig` returns `null`) and offers the starter kit picker or **Stage designer** without overwriting custom work unprompted.

### Looks

Press **Looks** right under **Mood colours** to open ten one-press stage looks (**Liquid Sky**, **Jade Tunnel**, **Ember Sweep**, **Warm Tungsten**, **Violet Waves**, **Crimson Matrix**, **Tidal Drift**, **Afterglow**, **Sky Burst**, and **Twin Cones**). Each look sets the mood colours, haze, beams, washes, zoom, movement, prism, laser (always keeping audience scanning off and strobe at zero), and screen pattern (leaving your custom stage name or uploaded picture intact) and resets per-group beam/wash overrides in one Undo step. Because a look takes manual control so automatic lights don't overwrite it right away, press **Manual lights · Resume** to let the lights follow the music again — resuming keeps the look's colours and haze and lets the music drive the rest. Below the looks are six upcoming effect ideas marked **Coming soon**.

### Light patterns

Next to **Looks**, **Light patterns** opens eight round pattern pictures (**Plain**, **Star**, **Rings**, **Window**, **Swirl**, **Sun rays**, **Dots**, and **Blinds**) that your hanging moving lights throw onto the stage floor (best seen from above with **See it from above**). While a pattern is on, hanging moving-light beams open wider and turn off prism splitting so the shape stays legible — looks cannot change beam width or prism while a pattern is on. The lights keep following the music, one **Undo** takes the pattern back, and share links and My stages do not carry light patterns yet.

### Effects

Next to **Light patterns**, **Effects** lets you toggle **Confetti** (any room), **Flames** (Arena or Festival), **Fireworks** (Festival only), and **Drones** (Festival only). Effects fire automatically at the drops and the finale of your song (drops less than 12 seconds after the previous drop are skipped), follow blackout and the master level, and one **Undo** takes back each press. Known limits: a microphone or computer audio has no song parts (so no flames, fireworks, or drones, and confetti falls once when switched on); flames, fireworks, and drones stay off when the show has a recorded take or in the headset; while sky effects are on, fast strobes look softer for the whole show; saved shows carry effects, while share links and My stages do not.

### Live DJ camera on the big screen

On a stage built in Easy Build, the screen cuts to a live close-up of the DJ for four bars out of every sixteen during a drop or finale of at least eight bars, then switches back to its graphics (side screens when enabled, otherwise the main screen). A loaded picture or video on the screen always wins and keeps the camera off, and exported clips, light-tier phones, headsets, and reduced-motion mode do not include the live camera yet.


## Snapping on the 3D Stage

While Easy Build is open, every available mount position appears directly over the live 3D stage:

- **Glowing rings and centre marker:** Empty truss and floor slots show as 18 px glowing rings, with a larger 26 px ring and centre dot at the middle slot of each row (`slot 4` on straight/V/floor, `slot 3` on a ring). Placed parts show their real equipment thumbnail on the stage.
- **Drag and mirror preview:** Drag any part from the tray toward the stage to snap within 48 px of the nearest slot. The target slot lights up in mint, and when **Mirror** is on its symmetric twin lights up in cyan and lands together with a subtle pop (suppressed under `prefers-reduced-motion`). You can still orbit the open stage freely between markers.
- **Move, remove, tap menu, and Space evenly:** Drag an occupied marker to another ring to move or swap that single unit, or drag it back over the parts tray to remove it (if you miss every ring on the stage, it is put back where it was). Changing the truss shape in a way that would remove placed parts asks first before deleting them. Tapping an empty ring opens a quick picker to place a compatible part; tapping an occupied part offers **Remove** and **Mirror it**. **Space evenly** buttons in the Stage panel redistribute parts evenly across each truss row or the stage floor.

## Share and Remix

- **What a share link holds:** Clicking **Share** in Easy Build encodes only the compact `EasyRecipe` JSON as base64url in `?build=` (capped at **2,048 characters**; a full Festival kit is ~340 characters). No saved show file, custom media, or personal settings are included. On public `https:` origins the link uses the page's own address; on localhost, private LAN IPs, `file:`, or the desktop app it points to `https://jbrick2070.github.io/stageforge/`.
- **Watch, Remix, and Undo:** Opening a valid `?build=` link strips `build` from the browser URL immediately, opens the shared stage in **Watch** mode, and changes the bottom-left **Build** button to **Remix** so the recipient can jump straight into Easy Build on that stage. If you already had a custom stage open, StageForge asks via toast before replacing it, and opening a shared link is always **one Undo step**. Broken or oversized links show a plain notice and leave the normal Studio intact.

## Your Song Lights Itself

- **Use my song buttons & progress:** On a fresh, untouched stage, picking an audio file from **Use my song** on **Start a Show** switches straight into a lit **Club** stage in the clean Watch view, starts your song immediately, turns **Auto-LD** on when parts are found, and sets the corner button to **Change stage** (which opens Easy Build straight on the starter stages while your song keeps playing). If you already changed the stage, opened a Detroit act, have a take or live output active, pick a non-audio file, or the starter isn't ready yet, it opens Easy Build with the song status as before. Easy Build shows live status while analyzing: `Reading your song…`, then `Lights follow your song: N parts found` — or `Your song is playing. StageForge couldn't find clear parts in it.` (or the plain limit reason) when no section map is created. In Watch view, a not-found result is shown as a toast.
- **Automatic song sections:** When you load an audio track (or drag and drop an `.mp3`, `.m4a`, `.ogg`, `.wav`, `.aac`, or `.flac` file onto the Studio window), StageForge analyzes the 50 ms RMS loudness envelope alongside the beat grid. For tracks between **16 and 512 bars**, it detects energy phrases (`intro`, `groove`, `build`, `drop`, `breakdown`, `rebuild`, `finale`, `outro`), attaches the section map to Auto-LD, and turns **Auto-LD** on automatically so lighting looks, intro fade-ins, and camera cuts follow your song's quiet and loud parts.
- **Beat alignment and tempo freedom:** Because offline beat detection anchors on the first detected beat rather than a guaranteed bar-1 downbeat, section transitions may start **up to 3 beats early**. Unlike the built-in demo track, tempo stays unlocked (tapping or nudging BPM in Audio settings immediately drops the detected section map and follows your manual tempo), and uploaded songs keep standard file transport and looping rather than the built-in showcase's section-jump bar or end-of-show rewind.
- **Camera follows your song:** On an Easy Build stage with Auto-LD running (and no authored camera shots or camera director), the camera glides between `foh`, `wide_arena`, `stage_side`, and `front_row` to match each part of your song — both live and inside exported clips (including 9:16 portrait clips). Dragging the camera or picking an angle stops automatic moves until the next **Play it** or song load. Opening Easy Build holds the camera steady, and reduced motion or upright phone windows stay on `foh`.

## Name on the Big Screen and 9:16 Phone Clips

- **Name on the big screen:** Type up to **40 characters** into **Name on the big screen** inside Easy Build's Stage panel (press Enter or leave the box to apply) to display your text on the stage's main LED wall in `tour_text` mode. Use `//` to split a headline and second line (for example, `DJ ANNA // WORLD TOUR`); clearing the box restores the default wall visual. Shared `?build=` links carry your stage name automatically. During Detroit Concert acts, each act's own `tourTextOverride` continues to take precedence on the wall.
- **9:16 vertical phone clips:** Clicking **Make a phone clip** in Easy Build opens **Offline Video Export** pre-selected to **9:16 phone (1080×1920)** for TikTok, Reels, or Shorts, widening the perspective camera's vertical field of view (`1.3×`, capped at `75°`) during portrait rendering so the stage fits the vertical frame and restoring your Studio camera pose and FOV afterward.

## Ask Your AI

- **No StageForge cloud calls:** Clicking **Ask your AI** in Easy Build opens an inline helper where you type a stage wish (up to 500 characters, such as `"dark techno stage with lots of lasers"`). StageForge itself never calls any online AI service or sends telemetry.
- **Website (and any AI chat):** Easy Build generates a bounded prompt (`<= 4,000` characters) describing the allowed `EasyRecipe` JSON fields (including optional `"pieces"` and Arena/Festival `"sides": true`) plus your current stage's picks, keeping your wish intact at the end. Click **Copy prompt**, paste it into any AI chat (ChatGPT, Gemini, Claude, Antigravity, or a local model), and paste the JSON reply back into Easy Build to apply it in one Undoable step. If an AI answer removes or changes any existing pieces, Easy Build asks inside the AI panel before applying (and warns if your stage changed while waiting).
- **Desktop app (optional local Claude Code CLI):** When running StageForge Desktop, Easy Build checks fixed local install folders and `PATH` (skipping `.cmd`/`.bat` shims, relative entries, and UNC shares) for **Claude Code** (`claude` / `claude.exe`). (Antigravity `agy` currently lacks a `--tools ""` flag to disable file reads, so Antigravity users use the zero-privilege Copy/Paste path.) Every single run requires two clicks — first **Ask Claude Code**, which explains `"This sends your wish and this stage's picks, no files, to Claude Code on this computer. It uses your own account."`, and then **Yes, ask it** — running `claude` with `shell: false`, `--safe-mode`, `--disable-slash-commands`, `--tools ""`, `--strict-mcp-config`, and `--no-session-persistence` inside an empty temporary folder. Only a validated `EasyRecipe` JSON can update Easy Build's picks, and one **Undo** restores your previous rig, mood, haze, and LED screen name.

## Your song's parts

When your uploaded song has its parts detected, **Audio settings** shows a coloured timeline strip right under the track position slider — Intro, Build, Drop, Breakdown and so on, each sized to how long it lasts. The part playing now has a white outline, and tapping any part jumps playback straight there. Changing the tempo drops the detected map and hides the strip.

## Set a part's mood

Tap any part on the timeline strip to pick its lighting mood underneath: **Big drop**, **Build up**, **Groove**, or **Quiet breakdown**. **Automatic** gives that part back the mood StageForge heard. Mood changes last until the song or its tempo changes, are not saved to show files, apply to exported clips, and Auto-LD never strobes.

## Bring a cue list

When your song's parts are found, click **Add a cue list** in Easy Build to paste lines (or open a `.txt`, `.csv`, or `.tsv` file up to 64 KB) using any of three formats:

- **Plain lines:** e.g. `0:00 intro`, `0:32 build`, `1:04 drop` (also accepts `h:mm:ss`, `.fraction`, `hh:mm:ss:ff`, or `hh:mm:ss;ff`, dropping frames).
- **Audacity labels:** `start TAB end TAB words` (lines starting with `\` are ignored).
- **Header table:** tab-, semicolon-, or comma-separated with a time column (`time`, `start`, `position`, `timecode`, `at`) and a word column (`name`, `label`, `section`, `part`, `cue name`, `description`, `notes`, `mood`).

StageForge translates recognized mood words (`finale`, `rebuild`, `build`, `breakdown`, `drop`, `intro`, `outro`, `groove` and common synonyms), snaps each change to the nearest bar (so times can shift up to a second at 120 BPM), skips unrecognized lines (such as `blackout`), and previews what it understood before applying. Colours and lighting-desk files (USITT ASCII or console show files) aren't read. Cue-list changes last until you change the song, change its tempo, or press **Use StageForge's own parts**, are not saved to show files, and carry into exported clips too.

## Calm lights

Open **Display and safety settings** and tick **Calm lights** (right under **Reduced effects**) to soften every automatic show (Detroit, Signal Tower, or your own song): blinders stay capped at 15%, CO₂ bursts stay off, and moving heads move at 60% speed. It resets to off when you reload, is not saved to show files, and does not carry into VR (**Walk in VR** opens the separate VR page with calm off). Auto-LD never strobes with or without it.

## Phone clip box

Clicking **Make a phone clip** in Easy Build opens a plain-language 9:16 phone clip box with an upright preview of how your clip begins: pick **10**, **15**, or **30 seconds** (15 by default), drag the **Start** slider (or tap **From the drop** / **From the start**) to pick where in your song the clip begins, and press **Listen** to preview that moment (available for an uploaded song when live output is off). When live output is on, the window warns that exporting turns off lights and timecode until you turn them back on. Press **Export clip** to save the video; on browsers that support sharing files, **Share clip** appears next to the result. **More settings** is shown on tablets and computers where Pro controls are available.

Turn on **Film look** under the **Sound** line to blend four sub-frames per clip frame in linear light so fast moving lights sweep smoothly instead of stepping from frame to frame. It starts off each time you open the clip box, keeps the exact same clip length, frame count, and sound, and makes exporting take about four times as long (automatically turning off with a notice when the chosen size would need too much graphics memory). Film look applies to Easy phone clips only and is not on the normal export tab, live recording, or still pictures.

## Share menu

Clicking **Share** in Easy Build opens five choices:
- **Stand on it in VR:** sends the stage straight to a Meta Quest (**Send to my Quest**), opens it on the headset page here (**Look around it here**), copies the VR link (**Copy the VR link**), and on a computer shows a QR code (when the link is at most 900 characters) with a **Make it bigger** view. Your stage name is in the link; your song isn't.
- **Make a poster:** creates a 1080×1620 PNG picture of your stage with its name and a scannable QR code (for links up to 900 characters) that you can save as `<name>-poster.png` or share on supported devices. Your song isn't included.
- **Share my stage:** copies a Remix link (`?build=`) anyone can open and edit a copy of. Your stage name is in the link; your song isn't.
- **Share a video:** opens the 9:16 phone clip box, including your song.
- **Send the whole show:** saves a `.sfshow` file containing everything, including your song, to open in StageForge.

## Make my version

While watching the Detroit 7-Act Concert, open the acts sheet and click **Make my version**. StageForge leaves the concert (asking first if you changed the preview) and opens Easy Build with a stage styled after that act's colours, haze, truss shape, lights, and title on the big screen. One **Undo** restores the previous stage.

## On a phone

On a phone, StageForge keeps **Watch**, **Lights**, **Build** (Easy Build), the **APC40** touch desk, and **Walk in VR**, with a shorter header where the name and Play share the top row. While Build is open on a phone, the stage stays visible above the sheet. Pro authoring and lighting I/O tools need a tablet or computer; a screen that shrinks to phone size keeps anything already open, and keeps Pro controls while live output is active. **Auto-LD** is the sparkle button in the header so you can hand the lights back to the music by touch.

## How pieces are stored

Extra deck pieces (Floor block, Wing, Catwalk, DJ riser) and scenery pieces (Marquee, Arch, Star, Tentacle) are stored as ordinary StageForge `platforms` and `props` using ids `easy-piece-<id>` (`1`–`99`), so saved show files keep the exact same format. Arenas and Festivals also offer a **Side screens** switch to add two extra side LED screens (automatically turned off in Club and Warehouse rooms). Inside `EasyRecipe` and `?build=` share links, stages with no pieces or side screens stay `v: 1` with byte-identical links; stages with pieces or arena/festival side screens become `v: 2` with compact 7-entry tuples `[id, kind, xCm, zCm, a, b, upCm]` (maximum 12 pieces and 6 scenery pieces). `settlePieces` validates bounds, overlaps, DJ booth clearance, level feet, and overhead clearance; `withPlatforms` keeps `easy-deck`'s height as `stageHeight` when pieces are present so raised risers never lift the LED wall or truss.
