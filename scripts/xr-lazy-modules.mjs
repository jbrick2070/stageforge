/**
 * Single source of truth for lazy modules loaded dynamically by `xr-show.html`.
 * Every entry is precached in `dist/sw.js` (including its transitive static JS/CSS/asset closure)
 * so offline XR sessions never fail a dynamic import, while staying strictly outside
 * `xr-show.html`'s static startup closure.
 */
export const XR_LAZY_PRECACHE_MODULES = Object.freeze([
  Object.freeze({
    id: 'xrHandoffVerify',
    facadeSuffix: '/src/xr/xrHandoffVerify.ts',
    chunkPattern: /(?:^|\/)xrHandoffVerify-[^/]+\.js$/,
    requireDeferredSchema: true,
  }),
  Object.freeze({
    id: 'xrHandoff',
    facadeSuffix: '/src/xr/xrHandoff.ts',
    chunkPattern: /(?:^|\/)xrHandoff-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    // S109 "Have a Meta Quest?" block on the landing page (only loaded when this browser cannot enter VR).
    id: 'OpenOnQuest',
    facadeSuffix: '/src/xr/OpenOnQuest.tsx',
    chunkPattern: /(?:^|\/)OpenOnQuest-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'goboAtlas',
    facadeSuffix: '/src/engine/goboAtlas.ts',
    chunkPattern: /(?:^|\/)goboAtlas-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'verifiedFixtureCatalog',
    facadeSuffix: '/src/data/verifiedFixtureCatalog.ts',
    chunkPattern: /(?:^|\/)verifiedFixtureCatalog-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'opticalScenerySystem',
    facadeSuffix: '/src/engine/opticalScenerySystem.ts',
    chunkPattern: /(?:^|\/)opticalScenerySystem-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'venueGrounding',
    facadeSuffix: '/src/engine/venueGrounding.ts',
    chunkPattern: /(?:^|\/)venueGrounding-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'concertCrowdArchetypes',
    facadeSuffix: '/src/engine/concertCrowdArchetypes.ts',
    chunkPattern: /(?:^|\/)concertCrowdArchetypes-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'djPerformer',
    facadeSuffix: '/src/engine/djPerformer.ts',
    chunkPattern: /(?:^|\/)djPerformer-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'venueReflectionSystem',
    facadeSuffix: '/src/engine/venueReflectionSystem.ts',
    chunkPattern: /(?:^|\/)venueReflectionSystem-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'beamProfileResolver',
    facadeSuffix: '/src/engine/beamProfileResolver.ts',
    chunkPattern: /(?:^|\/)beamProfileResolver-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'pixelFxEngine',
    facadeSuffix: '/src/engine/pixelFxEngine.ts',
    chunkPattern: /(?:^|\/)pixelFxEngine-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'curtainBladeBatch',
    facadeSuffix: '/src/engine/curtainBladeBatch.ts',
    chunkPattern: /(?:^|\/)curtainBladeBatch-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'confettiSystem',
    facadeSuffix: '/src/engine/confettiSystem.ts',
    chunkPattern: /(?:^|\/)confettiSystem-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'spatialPaGraph',
    facadeSuffix: '/src/xr/spatialPaGraph.ts',
    chunkPattern: /(?:^|\/)spatialPaGraph-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'cinemaLookInput',
    facadeSuffix: '/src/xr/cinemaLookInput.ts',
    chunkPattern: /(?:^|\/)cinemaLookInput-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'sbsStereoView',
    facadeSuffix: '/src/xr/sbsStereoView.ts',
    chunkPattern: /(?:^|\/)sbsStereoView-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'xrShowScene',
    facadeSuffix: '/src/xr/xrShowScene.ts',
    chunkPattern: /(?:^|\/)xrShowScene-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'userGlbLoader',
    facadeSuffix: '/src/data/userGlbLoader.ts',
    chunkPattern: /(?:^|\/)userGlbLoader-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'userGlbMeshopt',
    facadeSuffix: '/src/engine/userGlbMeshopt.ts',
    chunkPattern: /(?:^|\/)userGlbMeshopt-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'userGlbBasis',
    facadeSuffix: '/src/engine/userGlbBasis.ts',
    chunkPattern: /(?:^|\/)userGlbBasis-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'xrTakePlayer',
    facadeSuffix: '/src/xr/xrTakePlayer.ts',
    chunkPattern: /(?:^|\/)xrTakePlayer-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'xrOpenBundle',
    facadeSuffix: '/src/xr/xrOpenBundle.ts',
    chunkPattern: /(?:^|\/)xrOpenBundle-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    // Wave F lazy engine-side spectacle adapter + runtime (loaded by StageEngine only for a non-empty v24
    // spectacle; 0 B at startup). The runtime is reached only through this adapter's narrow frozen facade.
    id: 'spectacleHost',
    facadeSuffix: '/src/engine/spectacleHost.ts',
    chunkPattern: /(?:^|\/)spectacleHost-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    // F2 stage flames subsystem (auto-loaded by the spectacle runtime only when the document has flames).
    id: 'flameSystem',
    facadeSuffix: '/src/spectacle/flames/flameSystem.ts',
    chunkPattern: /(?:^|\/)flameSystem-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    // F2 dancing fountains + underwater RGBW lights (auto-loaded only when the document has fountains / lights).
    id: 'fountainSystem',
    facadeSuffix: '/src/spectacle/fountains/fountainSystem.ts',
    chunkPattern: /(?:^|\/)fountainSystem-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    // F3 outdoor sky fireworks (auto-loaded only when the document has firework racks / shell events).
    id: 'fireworkSystem',
    facadeSuffix: '/src/spectacle/fireworks/fireworkSystem.ts',
    chunkPattern: /(?:^|\/)fireworkSystem-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    // F4 drone swarm (auto-loaded only when the document places drone groups).
    id: 'droneSwarm',
    facadeSuffix: '/src/spectacle/drones/droneSwarm.ts',
    chunkPattern: /(?:^|\/)droneSwarm-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    // F6 outdoor Lagoon waterfront venue (auto-loaded only when spectacle.environment.kind === 'lagoon-night').
    id: 'lagoonVenue',
    facadeSuffix: '/src/spectacle/venue/lagoonVenue.ts',
    chunkPattern: /(?:^|\/)lagoonVenue-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    // Venue V4 lazy 3D shell mesh builder + geometry resolver (auto-loaded only when stage.venue is present).
    id: 'venueShellMesh',
    facadeSuffix: '/src/engine/venueShellMesh.ts',
    chunkPattern: /(?:^|\/)venueShellMesh-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    // Comfy Tatami venue PBR texture loader (auto-loaded in browser; 0 B in static startup closure).
    id: 'venuePbrTextures',
    facadeSuffix: '/src/engine/venuePbrTextures.ts',
    chunkPattern: /(?:^|\/)venuePbrTextures-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'VisitReport',
    facadeSuffix: '/src/xr/VisitReport.tsx',
    chunkPattern: /(?:^|\/)VisitReport-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    // Sprint 132: XR audio engine + DemoScore synth stay out of xr-show.html static startup
    // while remaining precached in sw.js so offline XR sessions never fail.
    id: 'xrShowAudio',
    facadeSuffix: '/src/xr/xrShowAudio.ts',
    chunkPattern: /(?:^|\/)xrShowAudio-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'crowdNeighbours',
    facadeSuffix: '/src/engine/crowdNeighbours.ts',
    chunkPattern: /(?:^|\/)crowdNeighbours-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'ledWallGlow',
    facadeSuffix: '/src/engine/ledWallGlow.ts',
    chunkPattern: /(?:^|\/)ledWallGlow-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'stageDetail',
    facadeSuffix: '/src/engine/stageDetail.ts',
    chunkPattern: /(?:^|\/)stageDetail-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'easyShare',
    facadeSuffix: '/src/data/easyShare.ts',
    chunkPattern: /(?:^|\/)easyShare-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'xrStageBuild',
    facadeSuffix: '/src/xr/xrStageBuild.ts',
    chunkPattern: /(?:^|\/)xrStageBuild-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
  Object.freeze({
    id: 'xrEasyLooks',
    facadeSuffix: '/src/xr/xrEasyLooks.ts',
    chunkPattern: /(?:^|\/)xrEasyLooks-[^/]+\.js$/,
    requireDeferredSchema: false,
  }),
]);
