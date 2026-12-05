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
]);
