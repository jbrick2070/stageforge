// Loaded into unit-test processes by scripts/run-gate.mjs: sends the tests' `import ... from 'vite'` to the shim.
import { registerHooks } from 'node:module';

const SHIM = new URL('./vite-unit-shim.mjs', import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const fromOurCode = context.parentURL !== SHIM && !context.parentURL?.includes('/node_modules/');
    return specifier === 'vite' && fromOurCode ? { url: SHIM, shortCircuit: true } : nextResolve(specifier, context);
  },
});
