# Deep House performance desk

Open **Show files → Open Deep House rehearsal** to load Signal Room. The sample opens silent and uses StageForge’s procedural visuals. The APC40 desk works with the keyboard and mouse. Its color rows address lighting and the virtual RGB laser independently on the bundled custom-color look. The wall follows the lighting palette and has its own pattern and brightness controls.

| Control | Assignment |
| --- | --- |
| Pad rows 1 and 2 | Red, Amber, Yellow, Green, Cyan, Blue, Violet, White for lighting and the virtual laser |
| Pad row 3 | Two-color lighting palettes |
| Pad row 4 | Wall patterns and moving-light looks |
| Pad row 5 | Eight cue looks |
| Scene buttons | Intro, Groove, Build, Peak and Close |
| Clip Stop 1–5 | Stop the beams, washes, virtual laser, LED wall or haze. The level drops to zero and the button lights. Press again to bring it back at the level it had. Raising that fader, or a cue that brings the level up, also ends the stop. Clip Stop 6–8 are unused and stay dark. |
| Track faders 1–8 | Beam, wash, virtual laser, wall brightness, haze, simulated lift, movement speed, beam width |
| Master fader | Desk master dimmer |
| Stop All Clips | Latch the operator blackout. The five scene buttons flash amber to confirm it. Clear it from the existing StageForge desk. |

To connect, expand **MIDI controller connection**, enable MIDI access, choose your controller's input and select **Connect controller**. Choose its output as well if it is an APC40 mkII. StageForge asks the device what it is. An APC40 mkII is put in its host-controlled mode and its pads are lit. Faders pick up when they reach or cross the current software value. StageForge clears the controller binding when its session or rehearsal scope changes. Reconnect explicitly after unplugging or replacing a show. Plugging in a second device does not unbind the one in use.

## Other MIDI controllers

Any MIDI controller can be tried. A device that does not answer as an APC40 mkII connects as an unidentified controller: it plays the desk through the APC40 mkII's note and fader numbers, and StageForge never sends it pad lights or a mode message. The output is optional, and a controller also connects when the browser grants MIDI without SysEx. **Last message** under the connection shows what the controller just sent and whether the desk uses it, which is the quickest way to see why a control does nothing.

| APC40 mkII message | Desk control |
| --- | --- |
| Notes 0–39, any channel | The 5 × 8 pads, numbered from the bottom-left pad |
| Notes 82–86 | Scene buttons, top to bottom |
| Note 81 | Stop All Clips |
| Note 52 on channels 1–5 | Clip Stop 1–5, the channel stops |
| Control 7 on channels 1–8 | Track faders 1–8 |
| Control 14 on channel 1 | Master fader |

The controller is scoped to the editable Deep House U3 rehearsal with physical output off. Chase and take playback suspend cues, pads and faders while retaining the blackout latch. The lift only moves a simulated pod in Manual mode. The sample does not arm or send output, and the controller does not configure Sync.

## What has been checked on hardware

A physical APC40 mkII was checked on 28 November 2026 in Chrome 158 on the Windows RTX 4060 laptop: identity, the mode handshake, pad and scene input, fader pickup, Stop All Clips, and unplugging and replugging. That controller does not send the introduction SysEx reply described in Akai's protocol document. It answers the mode message with ordinary control changes giving the position of its eight track faders, master and crossfader, so StageForge accepts either reply. The test mock replays the reply the real device gave.

Not yet checked: the APC40 mkII on macOS and in the packaged desktop apps, pad colours compared by eye with the on-screen desk, and any controller other than the APC40 mkII.
