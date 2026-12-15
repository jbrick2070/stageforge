# Deep House performance desk

Open **Show files → Open Deep House rehearsal** to load Signal Room. The sample opens silent and uses StageForge’s procedural visuals. The APC40 desk works with the keyboard and mouse. Its color rows address lighting and the virtual RGB laser independently on the bundled custom-color look. The wall follows the lighting palette and has its own pattern and brightness controls.

| Control | Assignment |
| --- | --- |
| Pad rows 1 and 2 | Red, Amber, Yellow, Green, Cyan, Blue, Violet, White for lighting and the virtual laser |
| Pad row 3 | Two-color lighting palettes |
| Pad row 4 | Wall patterns and moving-light looks |
| Pad row 5 | Eight cue looks |
| Scene buttons | Intro, Groove, Build, Peak and Close |
| Clip Stop 1–8 | Take that column's fader to zero and light. Press again to bring it back where it was. For columns 1–5 that stops the beams, washes, virtual laser, LED wall or haze. For 6–8 it lowers the lift to its bottom trim, slows the movement to its slowest (the heads still drift) and narrows the beams. Raising the fader, or a cue that does, also ends it. |
| Track faders 1–8 | Beam, wash, virtual laser, wall brightness, haze, simulated lift, movement speed, beam width |
| Master fader | Desk master dimmer |
| Stop All Clips | Blackout on and off: press to black the stage out, press again to bring the same look back. The five scene buttons flash amber, then stay red for as long as the blackout is on. |
| Master | Clear to dark takes every usable level to zero and blacks out the stage, including set dressing. Raising a cleared level with a fader, knob or cue ends the blackout started by Clear. The cleared knobs are Blinder level, Strobe rate, Smoke level and Laser strobe where available. Flash and All flash leave it in place. If blackout was already on, end it with Stop All Clips. The Master button lights when all usable levels are at zero. |

## The rest of the controller

Every other button and knob has a job. Each row of per-column buttons does one kind of thing, and the column says which fixture: 1 beams, 2 washes, 3 virtual laser, 4 LED wall, 5 haze, 6 lift, 7 movement, 8 beam width. All of it is also on screen under **More controls**.

| Control | Assignment |
| --- | --- |
| Knob above each fader | Shapes that column: beam spread, wash spread, laser tilt, wall speed, smoke level, lift tilt, strobe rate, blinder level |
| Right-hand knobs 1–8 | Knob N is column N's speed where it has one: beam speed, wash speed, laser speed, (4) laser rotation, (5) laser width, truss speed, (7) laser height, (8) laser strobe. Both knob rows are live at once, so a column's shape and speed can be played together |
| Track Select 1–8 | Flash: that fader to full while held, back on release. On 6–8 that raises the lift, speeds the movement and widens the beams |
| Solo 1–8 | While held: 1–5 solo that level (the other four go out), 6 truss drop, 7 hold the movement still, 8 prism |
| Activator 1–8 | Movement look: Fan, Sweep, Circle, Figure 8, Flyout, Wave, Ballyhoo, Crowd scan |
| Record Arm 1–8 | Laser pattern: Liquid Sky, Tunnel, Beam Fan, Sine Wave, Matrix Cage, Starburst, Horizon Scan, Dual Vortex |
| A/B 1–4 | Colour split: Solid, Alternate, Gradient, Rainbow (lights yellow) |
| A/B 5–8 | Truss motion: Manual hoists, High roof, Low intimate, Kinetic wave (lights orange). The lift fader and its tilt knob work in Manual hoists |
| Eight buttons under the right-hand knobs | While held: Blinders, Strobe, CO2, Smoke, Laser burst. Then Prism on or off, Truss V-chevron, Truss Breathe |
| Pan, Sends, User | The colour pads, movement looks and colour split address all the heads, the beams only, or the washes only |
| Crossfader | Glow |
| Play | Play or pause the music |
| Record | LED wall Strobe bars pattern |
| Session | Auto-LD on or off |
| Metronome | Beat sync on or off |
| Tap Tempo, Nudge −, Nudge + | Tap tempo, shift the lighting beat 10 ms earlier, shift it 10 ms later |
| Tempo knob, Cue Level knob | Tempo, one BPM a click, and a tenth of a BPM a click |
| Left and right arrows | Previous and next cue |
| Up and down arrows | Previous and next camera |
| Shift | All flash: the five levels to full while held |
| Bank | First cue |

Nudge adjusts a ready track grid when Beat sync is on or the track is paused. During playback with Beat sync off, Nudge shifts the desk clock. With Beat sync on and gridless audio playing, a nonzero clock nudge uses the desk clock for the lighting pulse while audio levels still respond to the source. Returning the clock nudge to zero restores the audio-driven pulse.

MIDI holds release when the controller is unplugged or disconnected and when preset mapping starts. Screen holds also release when the control becomes unavailable or the desk is hidden. When Flash, Solo and All flash overlap, the most recent active hold sets each shared level. Releasing the last hold on a fader restores its original level if the operator has left it in place. Fader edits (including from the Lighting desk) and cue levels made during a hold take ownership of those levels. A later hold restores the edited level when it ends. Strobe rate and the strobe button stay under StageForge's flash-rate limit. Laser controls follow the same rules as the laser fader and are unavailable when the virtual laser is off.

On an APC40 mkII the desk lights every button that has a light. Setting a ring also sets the knob. Rings follow the show for lighting controls. A knob routed to Resolume keeps its encoder position. A knob routed to Both also keeps its position while its lighting control is unavailable.

The desk always shows whether a controller is connected, in its header and beside its button when the panel is closed. **Connect now** tries the last controller used, then an APC40 mkII, then the only remaining MIDI input. It skips the selected Resolume bus. **Hide desk** folds the panel away. A connected controller keeps playing with the desk hidden and in Cinema mode. Use **Show desk** to reopen the panel or **Disconnect** in the connection pill to unbind the controller.

For the full choice of ports, expand **MIDI controller connection**, enable MIDI access, choose your controller's input and select **Connect controller**. Choose its output as well if it is an APC40 mkII. StageForge asks the device what it is. An APC40 mkII is put in its host-controlled mode and its pads are lit. Absolute faders and knobs pick up when they reach or cross the software value. Absolute Tempo stays picked up through its own rounded BPM changes and must pick up again after Tempo fine nudges the desk. Both endless tempo knobs count every click, including clicks that arrive together, and continue from the current BPM after a desk edit. A late APC40 mkII identity reply enables the lights while the desk keeps accepting input. The controller’s startup fader report sets pickup positions without changing the look. StageForge clears the controller binding when its session or rehearsal scope changes. Reconnect explicitly after unplugging or replacing a show. Plugging in a second device does not unbind the one in use.

## Other MIDI controllers

Any MIDI controller can be tried. A device that does not answer as an APC40 mkII connects as an unidentified controller: it plays the desk through the selected controller preset, and StageForge never sends it pad lights or a mode message. The built-in preset is the APC40 mkII's own note and fader numbers, listed below. The output is optional, and a controller also connects when the browser grants MIDI without SysEx. **Last message** under the connection shows what the controller just sent and whether the desk uses it, which is the quickest way to see why a control does nothing.

| APC40 mkII message | Desk control |
| --- | --- |
| Notes 0–39, any channel | The 5 × 8 pads, numbered from the bottom-left pad |
| Notes 82–86 | Scene buttons, top to bottom |
| Note 81 | Stop All Clips |
| Note 52 on channels 1–8 | Clip Stop 1–8 |
| Notes 48, 49, 50, 51 and 66 on channels 1–8 | Record Arm, Solo, Activator, Track Select and A/B for tracks 1–8 |
| Notes 58–65 | The eight buttons under the right-hand knobs |
| Note 80; notes 87–103 | Master; Pan, Sends, User, Metronome, Play, (Stop), Record, Up, Down, Right, Left, Shift, Tap Tempo, Nudge −, Nudge +, Session, Bank |
| Controls 48–55; controls 16–23 | Track knobs 1–8; right-hand knobs 1–8 |
| Control 15; controls 13 and 47 | Crossfader; the endless Tempo and Cue Level knobs |
| Control 7 on channels 1–8 | Track faders 1–8 |
| Control 14 on channel 1 | Master fader |

## Controller presets

A controller preset is a named map from each control on the desk to the MIDI message that plays it: all 147 of them, from the pads and faders to every button and knob under **More controls**. **Akai APC40 mkII (built in)** cannot be edited. To use your own controller, make a preset of your own under **MIDI controller connection**:

1. Select **New empty preset**, or **Duplicate preset** to start from the map in use, and give it a name.
2. Connect the controller, then select **Edit mapping**. Every control on the desk becomes a target and shows what is bound to it.
3. Select a control on screen, then press the pad or button, or move the fader or knob, that should play it. The desk moves on to the next control by itself, so a whole controller can be taught in one pass. Select any control to jump to it, and **Clear this control** to unbind it.
4. Use **Target** for the selected control to choose **Lights**, **Resolume**, or **Both**. Master dimmer, Clear to dark and blackout are fixed to Lights.
5. Select **Done mapping**. Mapping mode pauses controller input to both destinations.

A button takes a note or a control change; a fader or knob needs a control change. A knob taught on the desk is read as a position, 0 to 127. The built-in map also has two endless knobs that count clicks, and a preset file can mark a control change that way with a `step`. One message plays one control, so teaching it to a second control takes it away from the first. **Export preset** saves a small JSON file to share, and **Import preset** adds one, refusing a file with the reason if it maps something the desk does not have or gives one message to two controls.

Version 2 stores targets by desk control, so re-learning the hardware keeps each target. Version 1 files and saved presets still load with every control set to Lights. Export writes a version 2 file that StageForge can import again. The port and page selection are session settings.

Presets are kept in this browser (up to 16) and are never written into show files or bundles. StageForge sends button and ring feedback only to a device that identified itself as an APC40 mkII.

The controller is scoped to the editable Deep House U3 rehearsal with physical output off. Chase and take playback suspend cues, pads and faders; the blackout stays available. Dialogs that can change the show (files, the stage plan, the cue editor) drop the controller, and **Connect now** brings it back. The lift only moves a simulated pod in Manual mode. The sample does not arm or send output, and the controller does not configure Sync.

## Resolume setup

1. Create a virtual MIDI port. On Windows, create a port in loopMIDI. On macOS, open **Audio MIDI Setup → Window → Show MIDI Studio**, open **IAC Driver**, make it online and create a bus. Give the port a distinct name such as “StageForge video”.
2. Connect the physical controller to StageForge. Under **MIDI controller connection → Send to Resolume**, select the virtual port as the forwarding output. Keep **MIDI output** assigned to the APC40 itself for its pad lights.
3. In Resolume, open **Preferences → MIDI** and enable **MIDI Input** for the virtual port. Leave the physical APC40 input and feedback to the virtual port disabled in Resolume. In **Shortcuts → Edit MIDI**, select a clip, scene or parameter, then use the corresponding control through StageForge. Save the shortcut mapping in Resolume. See the [Resolume MIDI shortcut guide](https://resolume.com/support/en/midi-shortcuts).
4. Either assign the relevant preset controls to **Resolume** or **Both**, or turn on **Video page** to use the grid, scene buttons and track faders for visuals. The top-left pad lights blue on an identified APC40 mkII while the page is on. The Master fader, Clear to dark, Stop All Clips and the stage’s operator blackout remain lighting controls. Turn the page off to return the grid, scene buttons and track faders to their preset targets.

**Lights** uses the controller control in StageForge. **Resolume** sends it only to the selected virtual port. **Both** plays the control in StageForge and sends it to the port. With **No forwarding** selected, controls routed only to Resolume are inactive. The Video page also switches the on-screen grid, scenes and track faders to the virtual port. The preset’s individual targets apply to the MIDI controller. Re-select the virtual port after it has been unplugged.

### StageForge’s fixed MIDI numbering

StageForge sends all messages on channel 1. Buttons use Note On with velocity 127 and Note Off with velocity 0. Faders and knobs send absolute CC values from 0 to 127. Endless knobs accumulate from zero or their last forwarded level on the selected port. These addresses follow the desk position and stay the same when a control is re-taught.

| Desk control | Message number (decimal) |
| --- | --- |
| Clip grid, row by row from top-left | Notes 0–39 |
| Scene buttons, top to bottom | Notes 40–44 |
| Clip Stops, left to right | Notes 46–53 |
| Flash buttons, left to right | Notes 54–61 |
| Solo and specials, left to right | Notes 63–70 |
| Movement looks, laser patterns, colour split and truss, in groups of eight | Notes 71–78, 79–86, 87–94 |
| Effects, left to right | Notes 95–102 |
| All heads, beams only, washes only | Notes 103–105 |
| Play, Record, Session, Metronome, Tap Tempo, Nudge −, Nudge + | Notes 106–112 |
| Previous cue, next cue, previous camera, next camera, All flash, first cue | Notes 113–118 |
| Track faders, left to right | CC 0–7 |
| Track knobs, right-hand knobs, crossfader, Tempo, Tempo fine | CC 9–16, 17–24, 25, 26, 27 |

## What has been checked on hardware

A physical APC40 mkII was checked on 28 November 2026 in Chrome 158 on the Windows RTX 4060 laptop: identity, the mode handshake, pad and scene input, fader pickup, Stop All Clips, and unplugging and replugging. The buttons and knobs under **The rest of the controller**, their lights and the knob rings were added afterwards from Akai's protocol document (v1.2) and the test mock, and had not been checked on the physical controller when this was written. That controller does not send the introduction SysEx reply described in Akai's protocol document. It answers the mode message with ordinary control changes giving the position of its eight track faders, master and crossfader, so StageForge accepts either reply. The test mock replays the reply the real device gave.

Akai's mkII protocol table includes a transport Stop entry at note 92 (`0x5C`). The mkII front panel and control list show **Play** for start and pause. The physical **Clip Stop** row sends `0x34` on each track's channel, and **Stop All Clips** sends `0x51`. StageForge maps those controls and leaves `0x5C` available to learn on other controllers. [Akai mkII communications protocol, pp. 15 and 33](https://cdn.inmusicbrands.com/akai/attachments/apc40II/APC40Mk2_Communications_Protocol_v1.2.pdf#page=33), [Akai mkII user guide, pp. 4–6](https://www.recordcase.de/media/dc/9e/4b/1745830029/AKAI-APC40-mkII-User-Guide.pdf#page=4)

### Remaining hardware checks

Use the Deep House rehearsal in the virtual stage with physical lighting outputs disarmed. Record the controller model and firmware, OS, and browser or Desktop build for each pass.

- **APC40 mkII** — Check all buttons and encoders under **The rest of the controller**, the eight Clip Stops and their restore levels, crossfader pickup, both tempo encoders, button lamps and both banks of knob rings. Check Play/pause with computer audio shared. Unplug while holding Flash or Solo and confirm the look restores. Reconnect and confirm pickup and lights recover. Check the labeled transport buttons against the MIDI monitor.
- **Other MIDI controller** — Connect it after unplugging the APC40. Teach a button, a held effect and a fader in a separate preset. Verify release, pickup, persistence across reload, and recovery when replacing the controller. Confirm the device receives no APC40 mode messages or pad lights.
- **Resolume** — Use a virtual MIDI port with Resolume's physical-controller input and feedback disabled. Verify **Lights**, **Resolume**, **Both**, and **Video page** with mapped pads, scenes and faders. Change the page, switch the output and unplug while a pad is held to check release at the original destination. Confirm Master dimmer, Clear to dark, Stop All Clips and operator blackout stay in StageForge.

Not yet checked: the APC40 mkII on macOS and in the packaged desktop apps, pad colours compared by eye with the on-screen desk, and any controller other than the APC40 mkII.
