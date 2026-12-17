# StageForge 3D — Concert Optics, Pixel FX & Touring Showcase Architecture

This document summarizes the Concert Optics & Touring Showcase stack shipped across the converged balanced wave (**B1 → B2 → B3 → B4 → B5**) on top of the Sprints 1–7 foundation (`887d5dd`).

## 1. Subsystem Ownership & Lazy Loading

All concert optics subsystems are owned by `ConcertOpticsDirector` ([concertOpticsDirector.ts](../src/engine/concertOpticsDirector.ts)) behind thin delegators on `StageEngine`. Every heavy visual, audio, and data subsystem stays outside the `xr-show.html` static startup closure and is precached offline via [xr-lazy-modules.mjs](../scripts/xr-lazy-modules.mjs):

- `src/engine/goboAtlas.ts` — 16-pattern procedural gobo `DataArrayTexture` / `512×512` atlas fallback (`0` GPU textures when disabled).
- `src/data/verifiedFixtureCatalog.ts` — 9 primary-source touring profiles (beam/field/cutoff angles, multi-cell layouts, photometry provenance).
- `src/engine/beamProfileResolver.ts` — lazy B1 photometric beam/field profile resolver preserving authored-override precedence and explicit `estimated-legacy` fallback.
- `src/engine/pixelFxEngine.ts` — lazy B2 per-cell RGB flash-governed (`<= 3 Hz` general & saturated red) pixel effect evaluator (`off`, `chase`, `wave`, `center-out`, `rainbow`, `sparkle`, `audio-meter`), packing all 20 cells into two `vec4` Float32 attributes (`15/16` WebGL2 attribute slots, `0` extra textures).
- `src/engine/curtainBladeBatch.ts` — lazy B2 exclusive aerial curtain blade batch for `X4 Bar 20` / `PXL Bar 16` bars (`+1` draw/view on desktop/Studio high tier, capacity `64` bars / `40` tris per bar; automatically reverts to governed packed beam cones on low tier and in `xr-show` WebXR stereo).
- `src/engine/opticalScenerySystem.ts` — curved/transparent ROE Carbon/Vanish LED surfaces with derivative anti-moiré, 4×2 linear deck spill, sharkstooth scrims, velvet drapes, curved cyclorama.
- `src/engine/venueGrounding.ts` — instanced contact shadows and optional high-tier `256×256 RGBA8` architectural trim sheets.
- `src/engine/concertCrowdArchetypes.ts` — B3 single-batch indexed 224-triangle concert crowd template with continuous animated-bounds admission, hands-up arm lift / chorus wave shaders, and exclusive phone-screen ownership (`embedded` OLED screens at `0` accessory draws vs legacy `BalladPhoneSystem`).
- `src/engine/confettiSystem.ts` — lazy B3 standalone instanced confetti (`4,000` high / `1,200` low / `800` XR ribbons, `0` textures, `0` emissive — matte diffuse only, deterministic closed-form absolute burst age, blackout dominated).
- `src/engine/venueReflectionSystem.ts` — 5,038-facet mirror ball, analytic room dots, aerial sparkle fan (desktop-only), and desktop-only `128×128` static cubemap probe released immediately on WebXR lease entry.
- `src/xr/spatialPaGraph.ts`, `src/xr/cinemaLookInput.ts`, `src/xr/sbsStereoView.ts`, `src/xr/xrShowScene.ts` — lazy B4 XR presence modules (default-off Spatial PA HRTF/sub/convolver graph, Cinema look-around, Direct SBS 3D stereo, and WebXR scene controller).

## 2. Shader Hook Contract & Atomicity

All custom material shader mutations go through [shaderHookRegistry.ts](../src/engine/shaderHookRegistry.ts) (zero direct `.onBeforeCompile =` or `.customProgramCacheKey =` assignments in `src/engine/`):

- Multi-anchor hooks (`height-haze`, `mirror-ball-room-dots`, `venue-surface-v1`, `beam-field-profile-v1`, `crowd-concert-surface`, `crowd-dance-v3-concert`, `crowd-show-lighting`) use `applyAtomicShaderPatch`: every vertex and fragment anchor is staged on local copies first; if any anchor misses or duplicates, neither shader source nor uniforms are mutated and a single warning is logged per hook ID.
- `volumetricBeamProxy` propagates registered hooks onto proxy materials via `copyShaderHooks` and includes `getShaderHookSignature(material)` in its batch compatibility key.

## 3. Touring Beam Profiles, Pixel FX & Show v22 Persistence (B1–B2)

- **Projected-envelope beam profiles (`beam-field-profile-v1`, order `35`):** `instOptic = vec4(tanHalfBeam/tanHalfCutoff, tanHalfField/tanHalfCutoff, exponent, enabled)` (`0` extra draws, `0` extra textures). `aerialSupport` is strictly separated from `fx.frustum` so Lux Overlay and beam-pool consumers remain unaffected. Authored GDTF/unit optics take strict precedence (`authored-override`).
- **20-cell Float32 pixel packing (`15/16` WebGL2 attribute slots):** Packs 20 RGB cells into `instCells0` + `instCells1` without adding any texture (preserving Editor-VR's 26-texture cap). Every cell passes per-cell RGB flash admission sharing the preview flash clock (`<= 3 Hz` general & saturated red).
- **Show v22 & Local Design v7:** `ShowState.concertOptics` is versioned cleanly in `src/schemas/show-v22.schema.json` (v1–v21 remain byte-identical frozen SHA-256 hashes). Write-lowest versioning omits all-default optics and retains explicit partial reset sentinels in v22. All `concertOptics` fields snap cleanly at cue fade start (`cueFade.ts`). Undo/redo and `savedDesign` v7 persist authored optics while session-only `glare` stays excluded.

## 4. Single-Batch Concert Crowd, Confetti & Touring Rig Templates (B3 & B5)

- **Concert Crowd (`CrowdPresentation: 'concert'`):** Merges eligible standing unauthored spectators into one indexed 224-triangle batch (`0` extra draws, `0` textures, `-27,200 tris/view` on 680 spectators) while preserving nonhuman originals, Steamboat cast, seated audiences, and detailed humans on library paths. Phone screen ownership is strictly exclusive (`reconcileBalladPhoneOwnership`).
- **Catalog-Authored Touring Rigs ([touringRigs.ts](../src/data/touringRigs.ts)):** `TOURING_RIG_TEMPLATES` exposes opt-in **`Arena Touring Rig`** (`arena_touring_rig`, 8 verified catalog profiles across Universes 1–2 with `0` DMX conflicts and `0` channel drift) and `Arena Touring Stagecraft` (`arena_touring_stagecraft`) in `RigBuilderDrawer` with a full derived admission ledger (`TOURING_RIG_ADMISSION_LEDGER`). Canonical stock `RIG_TEMPLATES.arena_mainstage` (`Arena World Tour Rig`) stays 100% untouched for reproducible baseline receipts and v1/v2 write-lowest serialization.

## 5. Seven-Act Detroit Touring Choreography (B5)

- `resolveConcertActStage` tags cloned Detroit venues with verified touring fixture profiles (`claypaky-sharpy`, `robe-megapointe`, `martin-mac-aura-xip`, `robe-spiider`, `glp-impression-x4-bar-20`, `glp-jdc1`) without mutating `RIG_TEMPLATES`.
- `DETROIT_ACT_PROGRAMS` in `ConcertOpticsDirector` runs distinct runtime-only programs across all 7 acts (`detroit-act-1` .. `detroit-act-7`) combining gobo slots, optical scenery, mirror ball (Acts 1 & 3), embedded OLED ballad phones (Acts 1, 6, 7), distinct `<= 3 Hz` `pixelFx` programs, distinct crowd `armLiftCurve` dynamics (`theatre-sway` → `encore-climax`), single-batch concert crowd presentation, and explicit Act 7 confetti enable/disable transitions (`drop` / `finale` ON with deterministic section-elapsed burst age; `intro` / `breakdown` / `outro` and Acts 1–6 explicitly OFF).
- **Runtime-only isolation:** Detroit act programs never enter `ShowState.concertOptics`, undo history, or `savedDesign` v7. Leaving Detroit (`setDetroitActOpticalScenery(null)`, `releaseDetroitOpticsOverride()`, or replacing the rig in Rig Builder) cleanly restores user-authored `ShowState.concertOptics` and prior crowd presentation.

## 6. Verified 6-Draw/Eye Bank, Budgets, Fallback Rules & Receipts

1. **Fixed base + mount compound batches (`5 → 3` in Arena, `2` draws/eye):** `RenderBatcher` instances cached `MovingModelParts.baseMountGeo` while keeping GLB/unbatched meshes intact.
2. **Compatible static Venue surface consolidation (`5 → 1` in Arena, `4` draws/eye):** Merges unmapped opaque `FrontSide` Arena architecture surfaces (`1,768` tris) via `venue-surface-v1` (order `10`).
3. **Hard Budgets & Fallback Ladder (shared constants in [concertOptics.ts](../src/data/concertOptics.ts)):**
   - Automated `xr-show.html` static startup closure guard (`scripts/check-bundle.mjs`): `<= 1,950,000 B` raw. Final B5 receipt measured **`1,893,672 B` raw / `548,456 B` gzip** (`+14,999 B` vs Receipt Zero `1,878,673 B`, within the B5 wave target of `<= 1,898,673 B`, `56,328 B` headroom under the global guard), emitted to `dist/xr-closure.json`.
   - Editor-VR Arena hard ceilings (`EDITOR_VR_MAX_*`): `<= 270` stereo calls / `<= 760,000` triangles / `<= 26` textures / `<= 1` owned texture. Canonical `Arena World Tour Rig` measured **`250` (`pc-link-high`) / `256` (`standalone-low`) stereo calls (`-10` vs Receipt Zero), `750,572` / `750,592` triangles, `24` textures, `1` owned**. Opt-in 8-model catalog `Arena Touring Rig` measured `300` stereo calls (`150` per view, triggering the Editor-VR fallback ladder automatically), `727,488` triangles, `24` textures, `1` owned.
   - `xr-show` & SBS hard ceilings (`XR_SHOW_MAX_*`): `<= 165` calls/view (`<= 330` stereo across 2 eyes) / `<= 420,000` triangles/view (`<= 840,000` stereo across 2 eyes); `xr2-show.spec.mjs` also enforces `<= 320` stereo on Signal Tower opening. All 7 Detroit acts in B5 peaked at **`330` stereo calls (`165`/view, `-12` vs Receipt Zero `342`) / `835,692` triangles (`417,846`/view, `-54,416` vs Receipt Zero `890,108`) / `27` steady-state textures (`28` `sessionPeak` during act swaps)**. Standalone Signal Tower stays within `<= 160` calls/view (Section 8 `Second drop` peaks at `320` stereo / `160`/view) and `<= 416k` tris/view across 10 of 11 sections; Section 9 (`Full Spectrum`, all lasers + effects active simultaneously) records a pre-ladder transient peak of **`334` stereo calls (`167`/view, down `-16` from Receipt Zero's `350`) / `855,044` triangles (`427,522`/view, carried from Receipt Zero's `855,092` baseline venue/effect geometry)**, where the XR fallback ladder trims active draws after 3 consecutive overload frames.
   - **Fixed 7-step XR budget withdrawal order:** `wristbands` → `legacyBalladPhones` → `mirrorSparkleFan` → `mirrorBall` → `glare` → `confetti` → `curtainBlades` (3-frame overload hysteresis, 2-frame settle cooldown, reset on XR enter/exit and rig rebuild). Under triangle-only pressure, first reduce active confetti capacity (`800 → 400 → 200`) and disable it at more than 20,000 triangles over budget. Remaining sustained pressure advances the ladder. Standalone immersive entry measures the base venue even without imported models and retains the 10,000-triangle static reserve.
4. **Hardware Receipts (RTX 4060 Laptop GPU, Chrome 158):**
   - Receipt Zero (`887d5dd`): [xr-budget-887d5dd.json](./receipts/xr-budget-887d5dd.json) (worst Detroit median GPU p95 `4.02 ms`).
   - Sprint B1–B4 Receipts: [xr-budget-B1.json](./receipts/xr-budget-B1.json), [xr-budget-B2.json](./receipts/xr-budget-B2.json), [xr-budget-B3.json](./receipts/xr-budget-B3.json), [xr-budget-B4.json](./receipts/xr-budget-B4.json).
   - Final Sprint B5 Receipt (`96b16c0`, `sourceClean: true`): [xr-budget-B5.json](./receipts/xr-budget-B5.json) (worst Detroit median GPU p95 **`4.336 ms`**, within `+0.316 ms <= +0.50 ms` budget).
5. **Safety Interlocks:** Zero-alloc render-domain XR safety clamp (`xrRenderClamp.ts`) caps state, bumps, `audioMap`, strobe-bar beat flash, ArtNet/GDTF external preview, secondary LED walls, and laser `strobe`/`audienceScan` without mutating authored `ShowState` or desktop/physical DMX output. Blackout synchronously dominates all optics and async module imports; physical DMX/laser TX stays strictly OFF by default and interlocked in XR.
