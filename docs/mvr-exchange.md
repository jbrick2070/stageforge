# MVR exchange

StageForge reads and writes **MVR 1.6** (My Virtual Rig, DIN SPEC 15801:2023-12) with **GDTF 1.2** fixture profiles (DIN SPEC 15800:2022-02), the open format used by grandMA3, Vectorworks Spotlight, Capture, Depence, Unreal Engine's DMX plugin and BlenderDMX.

- **Export:** Show files → *Rig for consoles and visualizers (MVR)*, or File → Export → MVR scene on the desktop.
- **Open:** Show files → *Open show or rig…*, or File → Open on the desktop, and choose an `.mvr` file.

The codec lives in `src/interchange/mvr/` and runs in the browser, the sandboxed desktop renderer and Node tests, with no native modules or WebAssembly.

## What is exported

| StageForge | MVR |
|---|---|
| Deck modules, scenery and layout props | `SceneObject` with a GLB box |
| Truss pods (box, ring, chevron, path) and layout trusses | `Truss` with one GLB box per straight span |
| Beams, washes, strobes, blinders, lasers, floor effects | `Fixture` with a StageForge generic GDTF profile and mode `StageForge` (or the original manufacturer GDTF when imported in the same session) |
| Main and secondary LED walls | `VideoScreen` with a GLB panel |
| Speaker hangs | `SceneObject` (aim yaw in the matrix) |
| Focus points (deck centres, audience) | `FocusPoint` |

The generic GDTF profiles follow the channel order StageForge's simulated desk writes: moving heads are Pan, Tilt, Dimmer, Red, Green, Blue, Zoom, Shutter/Strobe; strobes are Dimmer, Strobe; blinders and atmospheric effects are a single output channel; lasers are Dimmer, Pattern, Size X/Y, Speed, Rotation, Beam count, Strobe. Addresses are absolute: `(universe − 1) × 512 + channel`. StageForge's simulated patch reserves a fixed footprint per fixture type (from the fixture catalog), which can be wider than the generic profile's mode, so units keep StageForge's addresses and the spare channels between them stay unused.

StageForge exports durable fixture and native layout UUIDs directly. Objects without a durable ID use an imported UUID retained in `interchange` or a UUID derived from their StageForge key. Authored layout trusses, hangs and props carry their IDs in native MVR payload v5, independent of object order. See the [show format](show-format.md) for the matching Show JSON versions.

StageForge uses the MVR 1.6 scene format and GDTF 1.2 fixture profiles.

### Export scope

**Full show**, the default, includes locally hidden objects. Authored layers have deterministic MVR Layer UUIDs and exchange names that carry their durable IDs, so duplicate display names remain distinct. MVR layers are flat. StageForge keeps world matrices and reports flattened parents and secondary classes in the export notes. The standard scene carries the first class. Native StageForge payload v6 carries the original layer hierarchy, all classes and custom fields for lossless reopen.

**Visible objects only** omits objects hidden by a layer, ancestor layer or class. It preserves world transforms, visible fixture addresses and the layer UUID mapping. The scope and omitted object count appear in an XML comment in `GeneralSceneDescription.xml` and in the export notes. The filtered archive contains a standard exchange scene and its referenced resources. Reopening it uses the generic importer. Use Full show or Show JSON for a lossless StageForge round trip.

## Coordinates

StageForge is right-handed with Y up, in metres, with +Z toward the audience. MVR is right-handed with Z up, in millimetres. A StageForge point `(x, y, z)` is written as `(1000·x, −1000·z, 1000·y)`, so the audience sits toward MVR −Y. Yaw keeps its sign (a rotation about StageForge +Y is the same rotation about MVR +Z). GDTF models fixtures hanging, so floor fixtures are written rotated 180° about X.

## Persistent identity and XML passthrough (Show v4)

When you import an MVR file from another tool—or export a StageForge show to MVR for the first time—StageForge records an additive `interchange` block (which requires at least Show v4):

- **Persisted UUIDs (`interchange.mvr.uuids`):** Maps each StageForge object key (`layer:stageforge`, `truss:<id>`, `fixture:<key>`, `wall:<id>`, `prop:<index>`, `deck:<id>`, `scenery:<id>`, `hang:<index>`, `focus:<id>`) to its canonical uppercase MVR UUID.
- **Synthetic position bars (`interchange.mvr.synthetic`):** When a foreign MVR has free-floating hung fixtures with no parent or nearby truss, StageForge creates temporary position bars (`mvr-position-N`) to display them and marks their IDs synthetic so re-export omits those invented `<Truss>` nodes while still exporting the fixtures.
- **Bounded XML passthrough (`interchange.mvr.passthrough`):** Preserves other tools' XSD-valid XML up to 8 MiB UTF-8 total:
  - Foreign `<UserData><Data>` entries (excluding StageForge's own marker).
  - `<Scene><AUXData>` entries (`Symdef`, `Position`, `MappingDefinition`, and non-colliding `Class` entries).
  - Unmodeled or skipped scene objects (`Support`, `Projector`, foreign `FocusPoint`, `GroupObject` subtrees that contain no StageForge-imported gear, plus any overflow/unplaced objects beyond StageForge's caps).
  - Optional XSD-valid `<Fixture>` child elements (`Color`, `Focus`, `Position`, `Function`, `CastShadow`, `CustomCommands`, `Mappings`, `Connections`, `Protocols`, `Alignments`, etc.), re-emitted in strict MVR 1.6 XSD sequence order.
- **In-session binary resources:** Manufacturer `.gdtf` archives, `.glb`/`.3ds` meshes and textures from an imported MVR are held in memory during the session (up to 128 MiB) and re-bundled untouched when re-exporting. If you save a `.stageforge.show.json` and reload it in a fresh session, the XML passthrough and UUIDs still survive, while unbundled `Geometry3D` file references are stripped and fixtures fall back to bundled StageForge generic GDTF profiles (with a note) so the re-exported `.mvr` stays self-contained.
- **Known passthrough trade-offs:**
  - Sibling XML elements inside preserved fragments are grouped by tag name when rebuilt (`fast-xml-parser` object representation).
  - `GroupObject` wrappers that contain StageForge-imported fixtures or trusses are flattened into world matrices (with a note); `GroupObject` subtrees holding only unmodeled objects stay intact.
  - Imported `FixtureID` values and UUIDs survive a Show JSON reopen. StageForge generates `FixtureIDNumeric`, `UnitNumber`, `CustomId`, and any missing `FixtureID` on export.
  - Because `fixture` keys include `podId` and layout `prop`/`hang` keys are indexed, moving a fixture group to another truss pod or deleting an earlier layout prop/hang changes its key.

## Round trips

An export also carries the complete StageForge rig, stage overlay and `interchange` metadata in `StageForge_show.json`, flagged by a `StageForge` entry in the scene's `UserData`. Opening a StageForge MVR restores it exactly, including preserved foreign UUIDs, passthrough XML, cues-relevant IDs, walls, wall cues and hang tilt and splay. If another tool moved a rig truss (matching its persisted UUID), the move is applied; moved screens, hangs, decks, props and layout trusses, added fixtures and single-fixture readdressing are reported rather than merged, because the payload stays the source of truth and StageForge patches whole fixture groups.

## Files from other tools

Other tools' MVR files become:

- **Trusses** as box trusses sized from their GLB geometry (3 m when the geometry is a 3DS mesh or symbol).
- **Fixtures** typed from their GDTF (attributes, beam type, laser geometry, or the name when the profile is missing; static colour fixtures such as RGB pars have no closer StageForge type and become blinders), hung on their parent truss, the nearest truss within 1.5 m, or a synthetic position bar per height and depth. Upright floor fixtures retain their world height and yaw. Hung fixtures with supported transforms retain their pod-relative position and yaw, even when their spacing differs from generated mounts. The imported single-break patch is kept in U1–U16. Unpatched fixtures take free addresses in U1–U2.
- **Video screens** as secondary walls (up to 8) sized from their geometry.
- **Scene objects** as scenic layout props.
- **Focus points, supports and projectors** are skipped in the 3D view and preserved in `interchange.mvr.passthrough` for re-export.

Objects with unreadable matrices or more than 10 km from the origin, and more than 256 trusses or 1,024 fixtures, are left out of the live rig and preserved in passthrough when within the 8 MiB cap.

## Import preflight (no silent losses)

Opening any third-party MVR—or any StageForge MVR whose external edits triggered merges or unapplied warnings—parses the archive purely in memory first and opens the **MVR import preflight** dialog before touching the current desk or saved design:

- **Cancel** discards the parsed scene and leaves the current rig, stage layout, cues, and saved design untouched.
- **Structured findings** group every change by severity (`block`, `warn`, `info`) with expandable lists of affected source fixture IDs:
  - `transform-simplified`: compares every source fixture's composed MVR world matrix (across nested layers and groups) against the position and 3D orientation `placeFixtures()` actually reconstructs on the imported rig. Unsupported fixture bases (including tilt, scale, shear and mirroring) use generated placement and emit a `warn` with the worst delta. A difference above `0.05 m` or `2°` also emits a warning; more than `0.5 m` on over 10% of fixtures escalates to `block`. Tilted trusses laid level and mirrored/degenerate matrices are flagged here too.
  - `unit-suspect` (`block`): flags scenes whose extent is over `500 m` or under `0.5 m` (across ≥ 3 distinct positions), catching likely feet/metres/millimetres mix-ups without rescaling silently.
  - `universe-unsupported` / `address-assigned` / `break-dropped` / `patch-overlap`: reports fixtures with addresses outside U1–U16, unpatched fixtures assigned free slots, extra DMX breaks dropped, and fixed-footprint overlaps.
  - `fixture-number-lost` / `uuid-changed`: reports console numbering fields that cannot be preserved, external renumbering skipped in favor of the embedded rig, and duplicate or non-canonical UUIDs.
  - `gdtf-missing` / `gdtf-unparsed` / `geometry-unsupported`: distinguishes missing/empty GDTF profiles from corrupt or capped GDTFs and non-GLB (`.3ds`/symbol) geometry falling back to default sizes.
  - `fixture-dropped` / `object-dropped` / `object-skipped` / `resource-dropped` / `passthrough-truncated` / `payload-damaged` / `hierarchy-flattened` / `coordinate-out-of-range` / `matrix-unreadable`: covers every cap, skip, passthrough truncation, and merge limit.
- **Blocking issues** disable the **Import** button until **"Import anyway — the layout will differ"** is explicitly ticked.
- **Clean StageForge round trips** (lossless payload restore with zero findings) apply directly, and the report from the last committed MVR import stays viewable from **Show files → Last MVR import report**.

## Real-world qualification checklist

Automated tests verify synthetic MVR files covering nested rotated groups, feet/micrometre scaling errors, three universes, multiple breaks, missing/corrupt GDTFs, NUL-padded XML strings, and oversize archive resources. Before certifying third-party interoperability on a release, collect real exports from licensed copies of the three target peers and run this qualification matrix:

| Peer | Recommended version & export settings | Redistribution note | What to compare in StageForge preflight & re-export |
|---|---|---|---|
| **grandMA3** (console or onPC) | grandMA3 v2.x (`Menu → Patch → Export MVR`; include GDTFs, standard mm units, multi-universe patch across U1–U3, custom FixtureIDs like `101–120`, at least one multi-break LED bar/panel, and one MA3 `Position` / `FocusPoint`) | Export a clean test show containing only generic/open GDTF fixtures (or obtain vendor permission before committing any `.mvr` fixture to git) | 1. Verify U3 patch is retained and preflight reports `break-dropped` for multi-break fixtures and `transform-simplified` for unsupported transforms.<br>2. Verify supported fixture poses within 1 mm and 0.05°, original `FixtureID` values, and fixture/truss UUIDs after Show JSON v17 reopen and MVR re-export.<br>3. Re-importing the StageForge re-export into MA3 matches every fixture by UUID without duplicates, and MA3 `UserData`/`AUXData` survives. |
| **Vectorworks Spotlight** | Vectorworks 2025/2026 (`File → Export → Export MVR`; export Selected/Visible layers in mm, include `.glb` or `.3ds` truss geometry, nested lighting-position symbols/groups, tilted side truss/boom, and a VideoScreen) | Use only stock/clean test geometry authored for QA (no client plots or proprietary symbols) | 1. Verify no `unit-suspect` false positive on mm export; confirm feet-unit misconfiguration triggers `unit-suspect` `block`.<br>2. Verify `.3ds`/symbol trusses flag `geometry-unsupported`, tilted booms/trusses flag `transform-simplified` with accurate worst-case m/° delta, and nested groups report `hierarchy-flattened` while resolving exact world positions.<br>3. Re-exported MVR re-opens in Vectorworks with original UUIDs and unmodeled `Support`/`FocusPoint` objects intact. |
| **Capture** | Capture 2024/2025 (`File → Export → MVR`; standard mm coordinate frame, mix of hung moving heads, floor fixtures, LED wall, and scenic risers with custom `FixtureID` and `UnitNumber`) | Export a minimal synthetic QA plot containing no copyrighted venue assets | 1. Verify hung vs floor orientation (`standing` 180° X flip) matches Capture's 3D view within 1 mm and 0.05° on supported mounts.<br>2. Verify `VideoScreen` width/height/yaw and floor fixtures match Capture coordinates (`+Z` audience ↔ MVR `−Y`).<br>3. Confirm re-exporting from StageForge back into Capture preserves UUIDs, addresses in U1–U2, and bundled manufacturer GDTFs within the same session. |

## Cross-tool verification checklist (manual)

Automated tests cover round trips, XSD structure, edge cases (CIE xyY, DMX breaks 0 vs 1, reversed physical ranges, multi-instance LED wall `GeometryReference` footprints) and passthrough. Run this manual checklist against real third-party peers whenever you change the MVR/GDTF codec.

### Peer A: BlenderDMX (free, Blender add-on)

1. **Export from StageForge:**
   - Open StageForge, load *Split Rig rehearsal* (or any show with a yawed truss, hung moving heads, a floor unit, a secondary LED screen and PA hangs).
   - Export via **Show files → Rig for consoles and visualizers (MVR)** and save as `stageforge-check.mvr`.
   - Also save the show via **Show files → Save show JSON** and verify it writes `"version": 4` with `interchange.mvr.uuids`.
2. **Import into BlenderDMX:**
   - In Blender with BlenderDMX enabled, open **DMX → Import → MVR** and select `stageforge-check.mvr`.
   - Verify no import errors in Blender's system console.
   - Check coordinates & orientation:
     - Audience is toward Blender `−Y`, upstage toward `+Y`, height is `+Z`.
     - Front truss is at the expected height and yaw (`+30°` rotates consistently).
     - Hung moving heads hang lenses-down beneath the truss; floor units sit upright on the stage deck.
     - Secondary LED screens and PA hangs appear at the right positions and facing angles.
   - Check DMX patch in BlenderDMX's fixture list:
     - Every fixture's universe and start address matches StageForge's **DMX Monitor** / **CSV patch**.
     - Each generic StageForge GDTF profile loads its `StageForge` mode cleanly (Pan, Tilt, Dimmer, RGB, Zoom, Shutter).
3. **Edit in BlenderDMX and re-import into StageForge:**
   - Move one rig truss by `+1.0 m` in Blender `+Y` (upstage) and rotate it by `10°`.
   - Re-address one fixture (change its DMX address) and optionally add a BlenderDMX FocusPoint or Support.
   - Export MVR from BlenderDMX as `blenderdmx-edited.mvr`.
   - Open `blenderdmx-edited.mvr` in StageForge (**Show files → Open show or rig…**).
   - Verify:
     - The moved truss snaps to the new StageForge position (`z − 1.0 m`, updated yaw) and the toast reports `Moved <truss name> to match the MVR file`.
     - The single-fixture address change is reported in the toast without corrupting StageForge's group patch.
     - Existing cues, recorded takes, walls, wall cues and linked media remain untouched.
4. **Reverse direction (foreign MVR passthrough):**
   - Build a small rig in BlenderDMX containing a truss, two hung fixtures, one floor fixture, a FocusPoint, and a Support (or custom fixture colour/function metadata).
   - Export from BlenderDMX as `from-blender.mvr`.
   - Import `from-blender.mvr` into StageForge, move the truss in the Stage Designer, save a `.stageforge.show.json`, and export MVR as `roundtrip-blender.mvr`.
   - Re-import `roundtrip-blender.mvr` back into BlenderDMX:
     - Verify the hung fixtures follow the truss with their original relative positions. Check that the floor fixture keeps its original pose.
     - Verify the original FocusPoint, Support and every object's UUID survived without creating duplicate fixtures or synthetic truss bars.

### Peer B: grandMA3 onPC (free)

1. **Import StageForge MVR into grandMA3 onPC:**
   - Start a new show in grandMA3 onPC.
   - Copy `stageforge-check.mvr` into the MA3 `gma3_library/mvr` folder (or USB `grandMA3/shared/resource/lib_mvr`).
   - Open **Menu → Patch → Import MVR** and select `stageforge-check.mvr`.
   - Verify in **Patch** and **3D**:
     - All fixtures import with StageForge's generic GDTF fixture types and exact Universe.Channel addresses (check both Universe 1 and Universe 2).
     - In the MA3 3D window, trusses, hung fixtures, floor fixtures, LED screens and stage decks align with StageForge's 3D viewport (audience at `−Y`, stage decks at the right height, floor units upright).
     - Test bringing up Dimmer + RGB + Pan/Tilt in MA3 programmer on a moving head and confirm the channel order matches StageForge's DMX Monitor.
2. **Edit in grandMA3 onPC and re-import into StageForge:**
   - In MA3 Patch/3D, move one rig truss `1.0 m` upstage (`PosY +1.0`) and change one fixture's patch address.
   - Export via **Patch → Export MVR** as `ma3-edited.mvr`.
   - Open `ma3-edited.mvr` in StageForge.
   - Verify:
     - The truss move merges by UUID (`Moved <truss>` note in toast).
     - The single-fixture re-addressing is reported cleanly in the toast.
     - Cues, wall cues, takes and linked media remain intact.
3. **Reverse direction (MA3-authored MVR with manufacturer GDTF & MA3 metadata):**
   - Create a small MA3 show with a manufacturer GDTF fixture (e.g., an RGBW moving head or multi-instance LED bar), a truss, and MA3 `UserData` / `Position` / `FocusPoint` entries.
   - Export as `from-ma3.mvr`, open in StageForge, move a floor fixture (or truss), and re-export MVR as `roundtrip-ma3.mvr`.
   - Re-import `roundtrip-ma3.mvr` into MA3 via **Import MVR** (merge):
     - Verify MA3 matches fixtures and trusses by their original UUIDs (no duplicate fixtures created).
     - Verify MA3's `UserData`, `AUXData` (`Position`/`Symdef`), `FocusPoint` and fixture metadata survived, and the manufacturer GDTF was re-bundled untouched during the same session.

## Limits of this release

- No MVR-xchange (live network sync) yet.
- Manufacturer GDTFs are read for type, per-break / multi-instance footprint, channel functions and emitter colours; their custom DMX channel layouts aren't simulated by the live desk yet.
- Binary archive assets (manufacturer `.gdtf`, `.3ds`, `.glb`) are preserved across in-session re-export, not embedded into v4 `.stageforge.show.json` files.
- Hang tilt and splay reach other tools only through the StageForge payload (the hang matrix carries yaw).
