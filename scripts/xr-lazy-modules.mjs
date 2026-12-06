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
]);
