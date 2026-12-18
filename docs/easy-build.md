# Levels and Easy Build

StageForge offers four clear studio levels in the top mode rail so newcomers and hobbyists can enjoy shows or assemble a stage without learning a full DMX console first:

- **Watch** hides the lighting desk for a clean cinema view of the stage (with a quick **Build** button in the bottom-left corner).
- **Play** shows the focused lighting desk, looks, and cues.
- **Build** opens **Easy Build** directly over the live 3D stage.
- **Pro** switches to the full studio toolbar; clicking **Easy** in the brand block returns to the focused view.

## Starter Kits

When the active rig was not made by Easy Build (such as Signal Tower or a custom Stage Designer layout), Easy Build opens with four starter kits:

- **Club** — compact 8 m club deck, straight 4 m truss, washes, beams, hazer, and smoke jets.
- **Festival** — 20 m festival mainstage with a runway, three 11 m truss rows, beams, washes, lasers, floor lasers, floor beam, and smoke jets.
- **Laser dome** — 14 m warehouse stage with a thrust deck, an 8 m overhead laser ring, floor lasers, and twin hazers.
- **Start empty** — clean 14 m arena deck with an empty 8 m truss row ready for parts.

## Parts, Letters, Slots, and Mirror

Every Easy Build stage round-trips cleanly between a compact recipe (`EasyRecipe`) and ordinary StageForge rig data (`RigConfig` + `ShowState`), keeping `fixturePlacement.ts` as the single source of truth:

- **On the truss:** Moving light (`b`), Wash light (`w`), Laser (`l`), Strobe (`s`), `.` for empty.
- **On the floor:** Floor laser (`f`), Smoke jets (`k`), Hazer (`h`), Floor beam (`p`), `.` for empty.
- **Slot counts:** Straight and V truss rows have **9 slots** (centre at index `4`, up to 3 rows). A Ring truss has **12 slots** (front centre at index `3`, 1 row). The stage floor has **9 slots** along the downstage edge.
- **Mirror:** On by default. Tapping a part fills the centre slot first and then symmetric mirror pairs outward (`8 - i` on straight/V/floor; `(6 - i + 12) % 12` on a ring). The `−` button removes the outermost part of that type (and its mirror twin when Mirror is on).

## Undo, Desk Controls, and Pro Edits

- **Undo / Redo** covers structural rig changes: kits, parts, room, truss shape, stage shape, truss height, stage width, truss rows, and crowd density. Dragging a slider records a single Undo step per drag gesture.
- **Mood colours** and **Haze** update the live desk look immediately (including a one-click haze hint whenever beams or lasers are placed with low haze), matching standard desk look edits outside document history.
- **Pro edits:** Opening **Stage designer** or editing any non-Easy rig property in Pro tools (platforms, pods, fixture poses, props, LED wall curve/wings/cabinets, PA/monitors, power settings, or stage name) converts the rig beyond the Easy Build slot grid. Returning to Easy Build detects the custom rig (`recipeFromRig` returns `null`) and offers the starter kit picker or **Stage designer** without overwriting custom work unprompted.
