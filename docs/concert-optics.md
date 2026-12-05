# StageForge 3D — Concert Optics & Touring Beam Architecture

This document summarizes the Concert Optics stack shipped in Sprints 1–7 (`887d5dd`) and the B1 foundation (Receipt Zero, `ConcertOpticsDirector`, atomic multi-anchor shader hooks, verified 6-draw/eye bank, and touring photometric beam profiles).

## 1. Subsystem Ownership & Lazy Loading

All concert optics subsystems are owned by `ConcertOpticsDirector` ([concertOpticsDirector.ts](../src/engine/concertOpticsDirector.ts)) behind thin delegators on `StageEngine`. Every heavy visual/data subsystem stays outside the `xr-show.html` static startup closure and is precached offline via [xr-lazy-modules.mjs](../scripts/xr-lazy-modules.mjs):

- `src/engine/goboAtlas.ts` — 16-pattern procedural gobo `DataArrayTexture` / `512×512` atlas fallback (0 GPU textures when disabled).
- `src/data/verifiedFixtureCatalog.ts` — 9 primary-source touring profiles (beam/field/cutoff angles, multi-cell layouts, photometry provenance).
- `src/engine/beamProfileResolver.ts` — lazy B1 photometric beam/field profile resolver preserving authored-override precedence and explicit `estimated-legacy` fallback.
- `src/engine/opticalScenerySystem.ts` — curved/transparent ROE Carbon/Vanish LED surfaces with derivative anti-moiré, 4×2 linear deck spill, sharkstooth scrims, velvet drapes, curved cyclorama.
- `src/engine/venueGrounding.ts` — instanced contact shadows and optional high-tier `256×256 RGBA8` architectural trim sheets.
- `src/engine/concertCrowdArchetypes.ts` — proportional concertgoer archetype geometry and ballad phone/lighter emitters.
- `src/engine/venueReflectionSystem.ts` — 5,038-facet mirror ball, analytic room dots, aerial sparkle fan, and high-tier desktop-only `128×128` static cubemap probe.

## 2. Shader Hook Contract & Atomicity

All custom material shader mutations go through [shaderHookRegistry.ts](../src/engine/shaderHookRegistry.ts) (zero direct `.onBeforeCompile =` or `.customProgramCacheKey =` assignments in `src/engine/`):

- Multi-anchor hooks (`height-haze`, `mirror-ball-room-dots`, `venue-surface-v1`, `beam-field-profile-v1`) use `applyAtomicShaderPatch`: every vertex and fragment anchor is staged on local copies first; if any anchor misses or duplicates, neither shader source nor uniforms are mutated and a single warning is logged per hook ID.
- `volumetricBeamProxy` propagates registered hooks onto proxy materials via `copyShaderHooks` and includes `getShaderHookSignature(material)` in its batch compatibility key.

## 3. Touring Beam Profiles (B1)

- Hook `beam-field-profile-v1` (order `35`) shapes the projected cross-beam envelope using per-instance `instOptic = vec4(tanHalfBeam/tanHalfCutoff, tanHalfField/tanHalfCutoff, exponent, enabled)` (`12/16` WebGL2 vertex attribute locations, `0` extra draws, `0` extra textures).
- Render-only `aerialSupport` is kept strictly separate from `fx.frustum` so Lux Overlay and beam-pool consumers remain unaffected.
- Authored GDTF/unit optics take strict precedence (`authored-override`); catalog profiles retain `datasheet` vs `visual-preset` provenance; legacy fixtures lacking `catalogId` use an explicit `estimated-legacy` fallback. Low tier sets `uOptic.w = 0` to keep the fast chord path.

## 4. Verified 6-Draw/Eye Bank (B1)

To fund future optics inside Editor-VR's strict `270` draw-call cap without altering export or unbatched parity:

1. **Fixed base + mount compound batches (`5 → 3` in Arena, `2` draws/eye):** `RenderBatcher` instances cached `MovingModelParts.baseMountGeo` while keeping the original `Base housing` and `Truss clamp`/`Rubber feet` meshes untouched for GLB exports and unbatched fallback.
2. **Compatible static Venue surface consolidation (`5 → 1` in Arena, `4` draws/eye):** Unmapped opaque `FrontSide` `MeshStandardMaterial` venue architecture surfaces (floor, ceiling, walls/tiers, seats, drape = `1,768` tris) merge into one preview batch using vertex linear albedo + `aVenueSurface(roughness, metalness)` via atomic hook `venue-surface-v1` (order `10`). Shared rig materials (`mats.darkSteel`, etc.), mapped materials, Basic aisle practicals, and hooked materials are explicitly excluded.

## 5. Budgets, Receipts & Safety Gating

- **Receipt Zero (unmodified `887d5dd`):** [xr-budget-887d5dd.json](./receipts/xr-budget-887d5dd.json)
- **Startup closure attribution:** `scripts/check-bundle.mjs` emits `dist/xr-closure.json` with top-15 contributors and enforces the `1,950,000 B` raw ceiling.
- **XR / Safety Gating:** Main-app VR suppresses glare, mirror ball, and ballad phone emitters when `clampXrShowState` is absent; static cubemap probe is disabled while XR is presenting; blackout forces all optics emissives to zero; physical DMX/laser output remains strictly OFF by default and interlocked in XR.
