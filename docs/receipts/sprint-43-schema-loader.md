# Sprint 43 Receipt — Per-Version Show Schema Loader & Bundle Re-Baseline

- **Date:** 2026-12-12
- **Release:** `stageforge-3d@1.6.1`
- **Pre-Sprint 43 HEAD:** `642b177` (Sprint 42 receipt; Wave 1 base `743f824`)
- **Re-baseline Reference Commit:** `d6ac358`
- **Released Schemas (`src/schemas/show-v1.schema.json` .. `show-v24.schema.json`):** Byte-identical (all 24 SHA-256 hashes pinned in `tests/show-file.test.mjs`).
- **`scripts/check-bundle.mjs` Thresholds:** Unchanged (`MAX_RAW_BYTES = 1_870_000`, `maxDeltaBytes = 1536`, `warnDeltaBytes = 600`, `maxSchemaDeltaBytes = 80000`).

---

## 1. Architecture Summary

Prior to Sprint 43, `src/data/showFile.ts` statically imported all 24 JSON Schema files (`show-v1.schema.json` .. `show-v24.schema.json`) into a single `assets/showFile-*.js` chunk (`738,506 B` raw) that was `<link rel="modulepreload">`ed in `index.html`. Every new show schema grew that shared startup chunk toward the `+80,000 B` cliff over the v1.5.0 baseline (`674,477 B` -> `738,506 B`, `+64,029 B`).

Sprint 43 splits schema loading into two layers so adding a new schema version adds **`+0 B`** to every startup counter forever:

1. **Zero-schema validator chunk (`src/data/showFile.ts` -> `assets/showFile-*.js`, `47,409 B` raw):**
   - Contains zero static schema imports and zero inline `$defs`.
   - Reaches per-version dynamic imports exclusively through one dynamic `import('../schemas/showSchemaLoaders')` so Vite's `__vite__mapDeps` table inside `showFile-*.js` never lists the 24 per-version chunk filenames (`+0 B` per future schema release).
   - Derives `SHOW_SCHEMA_VERSIONS` in `src/schemas/registry.ts` via `Array.from({ length: LATEST_SHOW_SCHEMA_VERSION }, (_, index) => index + 1)` so bumping `LATEST_SHOW_SCHEMA_VERSION` adds `+0 B` at runtime while preserving the exact `ShowSchemaVersion` TypeScript union (`1..24`).
   - Maintains an in-memory `loadedSchemas` store with deduplicated `inFlightSchemas` promises, failure eviction for clean retries, and distinct error classes (`ShowSchemaNotReadyError` and `ShowSchemaLoadError`, never `ShowFormatError`) so `makeShowFile`'s v1 downgrade `try/catch`, `importMvr` legacy payload parsing, recovery restores, and `savedDesign.ts` (`{ status: 'schema-unavailable' }`) never misclassify an unloaded chunk as corrupt user data.
   - Retains `if (import.meta.env.SSR) { await preloadAllShowSchemas(); }` (compile-time dead-code eliminated from production client builds and guarded by `scripts/check-bundle.mjs`) so all 126 Node/Vite SSR unit test files keep synchronous `parseShowFile` / `makeShowFile` semantics unchanged.
2. **Lazy per-version loader map (`src/schemas/showSchemaLoaders.ts` -> `assets/showSchemaLoaders-*.js`, `1,891 B` raw) + 24 individual schema chunks (`assets/show-v1.schema-*.js` .. `assets/show-v24.schema-*.js`):**
   - Cold Studio startup (`localStorage` empty) fetches **0** schema chunks (`0 B`).
   - When `localStorage` contains `stageforge.design.v1`, `src/main.tsx` peeks the single required schema version (`peekSavedDesignSchemaVersions()`, one of `v18..v22`) and preloads only that chunk before `root.render()`, preserving frame-0 local design restoration without flash.
   - `parseShowFileAsync` validates size (`<= 32 MiB`), JSON syntax, and integer `1 <= version <= LATEST_SHOW_SCHEMA_VERSION` **before** fetching any chunk (hostile/malformed inputs trigger 0 network requests), then loads only `[version]`.
   - `makeShowFileAsync` computes `planShowFile(...)` first to determine the exact lowest target version (`[version]`, or `[1, version]` when `version <= 2`), loads only that schema, and validates.
   - `openShowBundle`, `createShowBundle`, `parseLooseShow`, `parseViewerSource`, `verifyXrHandoffRecord`, `ErrorBoundary` recovery exports, AI Bridge proposals (`ensureAiProposalSchemas`), `StageDesigner`, MVR import, and MVR-xchange load only the exact schema version(s) they require. When the user explicitly opens `StageDesigner` or `ShowFiles` while online, paired background warm-ups (`warmShowSchemasInPairs`, at most 2 concurrent chunk loads) prime the designer's 10 stage/saved-design schemas (`[3, 6, 7, 15, 17, 18, 19, 20, 21, 22]`) or `ShowFiles`'s schema versions (`[4, 6, 18, 19, 20, 21]` during lazy open, followed by the remaining versions while the modal stays open) so interactive `Apply design` and offline bundle reopens remain responsive without adding any cold-startup fetches.
   - `scripts/xr2-pwa.mjs` walks `showSchemaLoaders.ts` and all 24 `show-vN.schema-*.js` chunks into `dist/sw.js` `xrPrecache` (asserting the emitted count equals the `src/schemas/show-v*.schema.json` file count on disk) and adds `ShowFiles.tsx` to `editorPrecache` (`+0 B` startup closure impact) so offline installed Studio PWAs can open and save show files on first launch while keeping `xr-show.html` and `index.html` static startup closures 100% schema-free.

---

## 2. Startup Bundle Before vs After Sprint 43

| Metric | Pre-Sprint 43 (`642b177`, `./`) | Post-Sprint 43 (`d6ac358`, `./`) | Delta (`./`) | Post-Sprint 43 (`--base=/stageforge/`) |
| --- | ---: | ---: | ---: | ---: |
| `xr-show.html` static closure (raw) | `1,852,172 B` | **`1,852,172 B`** | **`+0 B`** | `1,852,304 B` |
| `xr-show.html` static closure (gzip) | `537,691 B` | **`537,691 B`** | **`+0 B`** | `537,714 B` |
| `index.html` non-schema closure (raw) | `3,046,420 B` | **`3,051,283 B`** | **`+4,863 B`** | `3,051,404 B` |
| `assets/showFile-*.js` chunk (raw) | `738,506 B` | **`47,409 B`** | **`-691,097 B` (`-93.58%`)** | `47,409 B` |
| `index.html` total startup closure (raw) | `3,784,926 B` | **`3,098,692 B`** | **`-686,234 B` (`-18.13%`)** | `3,098,813 B` |
| Schemas in `xr-show.html` startup closure | `0` | **`0`** | `0` | `0` |
| Schemas in `index.html` startup closure | `24` (`694.2 KB`) | **`0`** (`0 B`) | **`-24`** | `0` |
| Per-version schema chunks in `sw.js` `xrPrecache` | `1` monolithic (`738,506 B`) | **`24` per-version + loader** | All 24 offline-ready | `24` per-version + loader |

---

## 3. Dummy > 100 KB `show-v25.schema.json` Scratch Proof (`HANDOFF.md:966`)

In an isolated detached worktree on `29a28b3`, a synthetic `src/schemas/show-v25.schema.json` was generated by cloning `show-v24.schema.json` and adding 180 structured `$defs` blocks:

- **Raw JSON file size on disk:** `259,332 B` (`253.25 KiB`, > 2.5× the 100 KB requirement)
- **Emitted minified JS chunk (`assets/show-v25.schema-*.js`):** `145,936 B` raw / `12,415 B` gzip (`142.52 KiB` minified JS)
- **Unregistered guard check:** Building with `src/schemas/show-v25.schema.json` on disk *before* wiring `showSchemaLoaders.ts` failed fast in `stageforge-xr2-pwa` with `Expected 25 per-version show schema chunks in xrPrecache, found 24`, preventing forgotten registrations.
- **Registered v25 build & `scripts/check-bundle.mjs` check:** After registering `25` in `src/schemas/registry.ts` (`LATEST_SHOW_SCHEMA_VERSION = 25`) and `src/schemas/showSchemaLoaders.ts`, both `vite build` (`./`) and `vite build --base=/stageforge/` passed `scripts/check-bundle.mjs` with **exact `+0 B` startup delta**:

| Metric | `./` With v1..v24 | `./` With +259 KB `v25` | `./` Delta | `/stageforge/` With v1..v24 | `/stageforge/` With +259 KB `v25` | `/stageforge/` Delta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `xr-show.html` total raw | `1,852,172 B` | `1,852,172 B` | **`+0 B`** | `1,852,304 B` | `1,852,304 B` | **`+0 B`** |
| `index.html` non-schema raw | `3,045,990 B` | `3,045,990 B` | **`+0 B`** | `3,046,111 B` | `3,046,111 B` | **`+0 B`** |
| `assets/showFile-*.js` raw | `44,335 B` | `44,335 B` | **`+0 B`** | `44,335 B` | `44,335 B` | **`+0 B`** |
| `index.html` total startup closure | `3,090,325 B` | `3,090,325 B` | **`+0 B`** | `3,090,446 B` | `3,090,446 B` | **`+0 B`** |
| Lazy `showSchemaLoaders-*.js` (not startup) | `1,891 B` | `1,967 B` | `+76 B` (lazy) | `1,891 B` | `1,967 B` | `+76 B` (lazy) |
| Lazy `show-v25.schema-*.js` (not startup) | — | `145,936 B` | Lazy-only | — | `145,936 B` | Lazy-only |
| `sw.js` `xrPrecache` schema chunk count | `24` | `25` | `+1` precached | `24` | `25` | `+1` precached |
| `scripts/check-bundle.mjs` result | `PASS` | **`PASS`** | — | `PASS` | **`PASS`** | — |

The detached scratch worktree was removed cleanly after capturing the measurements; `src/schemas/show-v1.schema.json` .. `show-v24.schema.json` remain untouched.

---

## 4. Emitted Lazy Schema Chunks (`v1.6.1` Production Build)

| Chunk | Raw Bytes | Gzip Bytes |
| --- | ---: | ---: |
| `assets/showSchemaLoaders-*.js` | `1,891 B` | `477 B` |
| `assets/show-v1.schema-*.js` | `14,155 B` | `3,560 B` |
| `assets/show-v2.schema-*.js` | `17,002 B` | `3,947 B` |
| `assets/show-v3.schema-*.js` | `19,791 B` | `4,338 B` |
| `assets/show-v4.schema-*.js` | `21,564 B` | `4,626 B` |
| `assets/show-v5.schema-*.js` | `21,921 B` | `4,773 B` |
| `assets/show-v6.schema-*.js` | `22,750 B` | `4,963 B` |
| `assets/show-v7.schema-*.js` | `23,906 B` | `5,253 B` |
| `assets/show-v8.schema-*.js` | `25,579 B` | `5,604 B` |
| `assets/show-v9.schema-*.js` | `26,373 B` | `5,756 B` |
| `assets/show-v10.schema-*.js` | `28,505 B` | `6,005 B` |
| `assets/show-v11.schema-*.js` | `28,598 B` | `6,025 B` |
| `assets/show-v12.schema-*.js` | `28,682 B` | `6,036 B` |
| `assets/show-v13.schema-*.js` | `28,782 B` | `6,052 B` |
| `assets/show-v14.schema-*.js` | `30,029 B` | `6,190 B` |
| `assets/show-v15.schema-*.js` | `30,063 B` | `6,212 B` |
| `assets/show-v16.schema-*.js` | `31,510 B` | `6,460 B` |
| `assets/show-v17.schema-*.js` | `32,375 B` | `6,595 B` |
| `assets/show-v18.schema-*.js` | `32,958 B` | `6,673 B` |
| `assets/show-v19.schema-*.js` | `33,247 B` | `6,714 B` |
| `assets/show-v20.schema-*.js` | `34,960 B` | `6,985 B` |
| `assets/show-v21.schema-*.js` | `36,206 B` | `7,188 B` |
| `assets/show-v22.schema-*.js` | `38,083 B` | `7,628 B` |
| `assets/show-v23.schema-*.js` | `39,254 B` | `7,856 B` |
| `assets/show-v24.schema-*.js` | `52,719 B` | `9,942 B` |

---

## 5. `docs/receipts/wave-f-bundle-baseline.json` Re-Baseline

| Field | Previous (`v1.5.0`, `74ae970`) | New (`v1.6.1`, `d6ac358`) | Policy |
| --- | ---: | ---: | --- |
| `xr.totalRawBytes` | `1,855,379` | `1,852,172` | Re-baselined (`-3,207 B`) |
| `xr.totalGzipBytes` | `538,269` | `537,691` | Re-baselined (`-578 B`) |
| `index.nonSchemaRawBytes` | `3,045,338` | `3,051,283` | Re-baselined (`+5,945 B`, includes Sprint 42 Studio manifest `<link>` + Sprint 43 async schema/open/restore/save & coalesced recovery guards) |
| `index.schemaChunkRawBytes` | `674,477` | `47,409` | Re-baselined (`-627,068 B`, schema-free validator) |
| `index.totalRawBytes` | `3,719,815` | `3,098,692` | Re-baselined (`-621,123 B`) |
| `index.maxSchemaDeltaBytes` | `80,000` | `80,000` | **Unchanged** |
| `maxDeltaBytes` | `1,536` | `1,536` | **Unchanged** |
| `warnDeltaBytes` | `600` | `600` | **Unchanged** |

---

## 6. Verification Matrix

- **`tests/show-schema-loader.test.mjs`:**
  - Hostile, oversized (`> 32 MiB`), malformed JSON, non-object, missing-version, and out-of-range version (`0`, `25`, `1.5`, `'24'`) inputs fail fast before requesting any schema chunk (`0` loader calls).
  - Cold-store `parseShowFileAsync` and `makeShowFileAsync` across all 24 released versions (`v1` through `v24`) load strictly `[v]` (or `[1]`/`[1, 2]` for `makeShowFileAsync` v1 downgrade checks) and round-trip cleanly.
  - `ShowSchemaNotReadyError` is never swallowed by `makeShowFile` v1 downgrade `try/catch`, `importMvr` legacy payload parsing, `readSavedDesign` (returns `{ status: 'schema-unavailable' }`, never `'corrupt'` or misleading `'inaccessible'`), or `writeSavedDesign`.
  - Cold-store `importMvr` and `createMvrXchangeProposal` across payload `v1`, `v5`, `v6`, and third-party MVR with `MVR_XCHANGE_SCHEMA_VERSIONS` pass with zero `payload-damaged` warnings; `StageDesigner` `finalizeStage` passes across `v3`, `v19`, `v20`, and `v21` with `STAGE_DESIGNER_SCHEMA_VERSIONS`; `resolveVerifiedCustomWalk` preserves IndexedDB records and audio pins on `ShowSchemaLoadError`.
  - Concurrent `ensureShowSchemas` / `parseShowFileAsync` calls share a single in-flight promise; simulated chunk load failures wrap in `ShowSchemaLoadError` and evict the failed entry for clean retry; `warmShowSchemasInPairs` caps concurrent loads at `<= 2`; `createDesignerApplyGate` invalidates stale async `StageDesigner` `Apply` continuations on cancel/discard/edit/unmount; cold `estimateShowFileVersion` matches `makeShowFileAsync` across all `v2`-only fields (`movingGroups`, `ledWall.cabinets`, `optics`, and `v2` `laser` fields); and `withShowSchemas` executes synchronously in the same tick when warm and forwards synchronous callback errors to `onError`.
  - Synthetic `scripts/check-bundle.mjs` negative tests reject `$defs` or `show-vN.schema-*.js` leaks in `index.html` startup closure, leaked SSR `preloadAllShowSchemas` calls in client `showFile-*.js`, and missing per-version schema chunks in `sw.js` `xrPrecache`.
- **`tests/show-file.test.mjs`:** All 24 frozen schema SHA-256 hashes and `v1..v23` write-lowest golden SHA-256 digests + `v24` spectacle round-trips pass unchanged.
- **`tests/e2e/e2-mvr-xchange.spec.mjs` (`PW_PRODUCTION=1`, `@safety`):** `7/7` passed (`16.2s`), confirming cold production MVR-xchange review and accept paths load all required schema versions with zero warnings or losses.
- **`tests/e2e/show-file.spec.mjs` (`@safety`):** `4/4` passed, verifying slow-boot (`> 3s`) saved-design auto-restore installs a rig-only `v18 -> v1` design without self-cancelling while preserving both IndexedDB take recovery and a still-loading `v3` session crash checkpoint (verified directly in `stageforge-session-recovery-v1` IndexedDB), `pendingSessionOfferRef` / `sessionBootLoadInFlightRef` block debounced autosave while the crash checkpoint schema loads, cold `StageDesigner` `Apply` disables while loading and drops its continuation on `Cancel -> Discard`, cold `New Show`, `Restore take`, `Restore saved design`, `ShowFiles` JSON/example opens, and `Save show JSON` cancel cleanly (emitting `0` stale downloads and preserving authored edits) when `ShowFiles` closes or an authored edit occurs before their schema chunks resolve, and rapid back-to-back edits across a cold-schema checkpoint coalesce cleanly and persist the newest snapshot without conflict.
- **`tests/e2e/xr2-pwa.spec.mjs` (`@safety`):** Cold Studio load issues `0` `show-v*.schema-*.js` window requests; Service Worker cache holds `showSchemaLoaders-*.js` + all 24 `show-v1..v24.schema-*.js` chunks with bounded `<= 5` concurrent install fetches (leaving at least one of Chromium's 6 per-origin HTTP/1.1 sockets open for foreground requests and aborting sibling workers immediately on the first failed fetch); while 100% offline (both server socket destroy and Chromium offline mode), opening legacy `native-authoring-v3.stageforge.show.json`, saving as local design, reloading Studio on frame 0, and launching `Walk in VR` (`/stageforge/xr-show.html?walk=<id>`) all succeed from the SW cache with zero failed or leaked requests.
- **`npm run gate:fast` & `npm run gate:wave`:** Passed completely (`typecheck`, `1,208/1,208` unit tests, `build`, `bundle` on both `./` and `/stageforge/`, `74/74` `@safety` browser tests, `465/465` active 4-worker hardware browser tests, `14/14` `@serial-perf` tests, and `31/31` active Electron desktop tests).
