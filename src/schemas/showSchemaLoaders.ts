import type { ShowSchemaVersion } from './registry';
import { validateCableBookSchema, type SchemaInvalidFn } from '../data/cableBookValidate';

export const SHOW_SCHEMA_CHECK_SYMBOL = Symbol.for('stageforge.showSchemaCheck');

type SchemaCheckFn = (show: Record<string, unknown>, invalid: SchemaInvalidFn) => void;

function attachSchemaCheck<T extends Record<string, unknown>>(schema: T, check: SchemaCheckFn): T {
  const copy = { ...schema };
  Object.defineProperty(copy, SHOW_SCHEMA_CHECK_SYMBOL, { value: check });
  return copy;
}

/**
 * Lazy per-version JSON Schema loaders.
 * Reached exclusively via a single dynamic `import('../schemas/showSchemaLoaders')` from `src/data/showFile.ts`
 * so adding new `show-vNN.schema.json` releases emits one standalone chunk per version and adds +0 B to both
 * `xr-show.html` and `index.html` static startup closures.
 */
export const SHOW_SCHEMA_LOADERS: Readonly<Record<ShowSchemaVersion, () => Promise<unknown>>> = {
  1: () => import('./show-v1.schema.json').then((m) => m.default),
  2: () => import('./show-v2.schema.json').then((m) => m.default),
  3: () => import('./show-v3.schema.json').then((m) => m.default),
  4: () => import('./show-v4.schema.json').then((m) => m.default),
  5: () => import('./show-v5.schema.json').then((m) => m.default),
  6: () => import('./show-v6.schema.json').then((m) => m.default),
  7: () => import('./show-v7.schema.json').then((m) => m.default),
  8: () => import('./show-v8.schema.json').then((m) => m.default),
  9: () => import('./show-v9.schema.json').then((m) => m.default),
  10: () => import('./show-v10.schema.json').then((m) => m.default),
  11: () => import('./show-v11.schema.json').then((m) => m.default),
  12: () => import('./show-v12.schema.json').then((m) => m.default),
  13: () => import('./show-v13.schema.json').then((m) => m.default),
  14: () => import('./show-v14.schema.json').then((m) => m.default),
  15: () => import('./show-v15.schema.json').then((m) => m.default),
  16: () => import('./show-v16.schema.json').then((m) => m.default),
  17: () => import('./show-v17.schema.json').then((m) => m.default),
  18: () => import('./show-v18.schema.json').then((m) => m.default),
  19: () => import('./show-v19.schema.json').then((m) => m.default),
  20: () => import('./show-v20.schema.json').then((m) => m.default),
  21: () => import('./show-v21.schema.json').then((m) => m.default),
  22: () => import('./show-v22.schema.json').then((m) => m.default),
  23: () => import('./show-v23.schema.json').then((m) => m.default),
  24: () => import('./show-v24.schema.json').then((m) => m.default),
  25: () => import('./show-v25.schema.json').then((m) => m.default),
  26: () => import('./show-v26.schema.json').then((m) => m.default),
  27: () => import('./show-v27.schema.json').then((m) => attachSchemaCheck(m.default, validateCableBookSchema)),
  28: () => Promise.all([import('./show-v28.schema.json'), import('../data/venueArchitecture')]).then(([schemaMod, venueMod]) =>
    attachSchemaCheck(schemaMod.default, (show, invalid) => {
      validateCableBookSchema(show, invalid);
      venueMod.validateVenueSchema(show, invalid);
    }),
  ),
  29: () => Promise.all([import('./show-v29.schema.json'), import('../data/venueArchitecture')]).then(([schemaMod, venueMod]) =>
    attachSchemaCheck(schemaMod.default, (show, invalid) => {
      validateCableBookSchema(show, invalid);
      venueMod.validateVenueSchema(show, invalid);
    }),
  ),
  30: () => Promise.all([
    import('./show-v30.schema.json'),
    import('../data/venueArchitecture'),
    import('../data/avValidate'),
  ]).then(([schemaMod, venueMod, avMod]) =>
    attachSchemaCheck(schemaMod.default, (show, invalid) => {
      validateCableBookSchema(show, invalid);
      venueMod.validateVenueSchema(show, invalid);
      avMod.validateAvAndCameraSchema(show, invalid);
    }),
  ),
  31: () => Promise.all([
    import('./show-v31.schema.json'),
    import('../data/venueArchitecture'),
    import('../data/avValidate'),
  ]).then(([schemaMod, venueMod, avMod]) =>
    attachSchemaCheck(schemaMod.default, (show, invalid) => {
      validateCableBookSchema(show, invalid);
      venueMod.validateVenueSchema(show, invalid);
      avMod.validateAvAndCameraSchema(show, invalid);
    }),
  ),
};
