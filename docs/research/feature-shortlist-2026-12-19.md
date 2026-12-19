# What to build next: feature shortlist (2026-12-19)

**Sources**

There were three independent reviews of v1.6.2 (commit f17fc78):

- Astra (GPT-6.3, read-only, ultra effort)
- Fable (read-only code review)
- A web scan of competing tools

Claude merged them and checked the main code claims against the source. Nothing here is queued yet: the owner picks first, then the picks become code-ready cards for agy.

## The verdict

**Stay on one codebase and keep building features.** Don't port yet.

- Windows and Mac already ship from the same code (Electron, `desktop/builder.cjs`).
- A Quest app means wrapping this same web app, and that waits on a real headset test (`docs/quest-prep-checklist.md`).

Both reviewers came to the same answer on their own: the next eight sprints should make a non-pro's **first ten minutes** work. The goal is that a newcomer can watch Detroit, build their own stage, light their own song, and share a short clip, without opening Pro tools or reading docs.

## What a newcomer hits today (checked in the code)

| What happens | Where it comes from |
|---|---|
| They press Space to play, and the stage goes dark | `src/input/hotkeyPolicy.ts`: Space is operator blackout in the editor |
| The first screen talks like a pro tool (`.sfshow`, MVR, DIN SPEC, render resolution) | `src/components/StartPanel.tsx:181–184`, plus the MVR, LDI and resolution rows |
| There is no "add my song" button in Easy Build | The only loader is "Load track" inside Audio settings (`src/components/TopBar.tsx`) |
| Naming the stage on the LED wall turns off the automatic lights | `EasyBuildPanel.commitName` → `patchDeskLed` → `takeDesk()` (`src/App.tsx`) |
| The guide never mentions Easy Build | `src/components/HelpTutorialModal.tsx` has 0 mentions of "easy" |
| Every furnished starter kit says "Best on a computer" | `phoneFriendly` in `src/data/easyBuild.ts:1160` rules out any floor gear |
| The "Play" level opens the lighting desk, not the music | `src/components/TopBar.tsx` level rail |
| "New Show" opens the big Signal Tower arena | `src/App.tsx` (clean-stage action) |
| A missed drop or a truss change can silently delete lights | `EasyBuildPanel.tsx` drop handling, `easyBuild.ts` truss conversion |
| "Make a clip" shows technical codec settings, and the clip start time isn't used | `CaptureExportModal.tsx`. `offlineExport.ts` accepts `startMs`, but `App.tsx` never passes it |
| The Quest QR code always opens the generic page | `src/xr/OpenOnQuest.tsx` and `questShowUrl.ts` |

## Recommended Wave 1: "Make your first show" (about 4 sprints)

1. **A clear front door (S–M).**
   - The Start panel offers four plain choices: Watch Detroit, Build a stage, Use my song, Open a show. The pro rows move behind "More".
   - Rename the "Play" level to "Lights", so "Play" only ever means play the music.
   - In Easy mode, Space plays and pauses. Blackout stays one tap away on screen and on its own key. Safety review needed: blackout must never get harder to reach.
2. **Light my song (M).** A "Use my song" button on the Start panel and in Easy Build: pick a file, see progress, and the lights follow it. Section detection (Sprint 115) already exists and only needs a button. If a song can't be analysed, fall back gracefully.
3. **Who's driving the lights (S).** An always-visible chip shows either "Lights following music" or "Manual · Resume". LED name edits should stop switching off auto.
4. **A phone starter kit (S).** "Pocket Club": overhead lights, haze, an LED wall and a small crowd that passes the phone badge. Show the badge before a kit is picked. Keep the current thresholds.
5. **Forgiving editing and a guided first show (S + S).**
   - A missed drop snaps back to where it started.
   - Warn before a truss change removes lights.
   - A three-step coach (pick a kit → add your song → play → make a clip) and an Easy page in the guide, loaded lazily.

## Recommended Wave 2: "Make it yours and share it" (about 4 sprints)

6. **Make my version (M).** Each Detroit act gets a button that opens a small editable starter stage in that act's style. Use compact recipes, not copies of the concert rigs.
7. **A song timeline you can direct (M + M).**
   - Uploaded songs get a coloured, tappable Intro / Build / Drop / Breakdown timeline, so you can jump to the good part.
   - Tap a section and set its mood: "big drop", "quiet breakdown", or Reset.
   - Add a **calm mode and a strobe limiter**. The market scan found that the most common complaint about auto light shows is too much strobing.
8. **A 15-second highlight clip, and clear sharing (M).**
   - Clip length of 10, 15 or 30 seconds, starting at the detected drop (connect `startMs`).
   - The share menu offers three named choices: share my stage (Remix link), share my performance (video), send the whole show (`.sfshow`).
9. **The Quest code opens this exact show (S).** The QR code carries the chosen act, printed underneath it.

## Next in line (after the two waves)

- **My Stages:** a library on the web, with thumbnails. Today Recent Shows is effectively desktop-only.
- **A one-click tech sheet PDF:** plan, 3D view, gear list, cable lengths, patch. Stage3D, the closest free browser competitor, has one, and the cable book already holds most of the data.
- More starter kits, and a row of example `?build=` links on the Start panel.
- An Easy Play pad: the MIDI desk on every show, touch-first, with big mood buttons.

## Later (pro and hardware)

These are on the stated next list but serve pros. They need hardware days and a schema bump.

- Thirty more real lights.
- The lighting desk (a new show version).
- Real lights that answer a console, with multicast sACN.
- Spout output for Resolume (needs a native add-on and changes the desktop build).

## Don't build yet

- **A native or engine port.** It doubles the work and gains no new users.
- **More graphics:** baked lighting, path-traced stills, upscaling. Graphics had sprints 73–102.
- **Voice cues, Kimodo motion or vertex-animation dances.** They are asset-heavy, cost frame time on phones and Quest, and do little for a first session.
- **Store packaging work, until a real headset test passes.**

## Do now to keep packaging cheap later

- Run the real-device checks nobody has done yet: a Quest 3S session, a real phone, a real user song, and the "Ask your AI" helper with a real CLI.
- **Owner decision: the permanent web address.** The Quest wrapper needs `/.well-known/assetlinks.json` at the site root. The site lives at a project path (`/stageforge/`), so this repo can't serve that file. If the address changes later, installed apps break and work saved in the browser is stranded.
- Keep every new feature lazy-loaded. XR startup uses 1,330 B of its 1,536 B allowance.
- Fill in `public/studio.webmanifest` (screenshots, shortcuts). Extend `scripts/run-packaged-startup.mjs` to cover opening, saving and reopening a show offline.

## Market notes (web scan, thin on forums)

- Auto shows are the headline "AI" feature: SoundSwitch, and MaestroDMX (about $888). Users complain they over-strobe and "aren't really autonomous".
- Stage3D (a free three.js stage planner) offers a PDF tech sheet, a band changeover mode, and works offline.
- Pro tools are expensive and native-only: Capture Symphony costs about $2.3–2.6k, Depence about €2.4k plus a dongle.
- The scan found no evidence that users prefer installed apps over browser apps for this kind of tool.
- Reddit and forum threads weren't reachable from the search tool. A manual pass is still to do.
