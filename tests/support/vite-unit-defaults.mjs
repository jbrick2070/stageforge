// Loaded into unit-test processes by scripts/run-gate.mjs: sends the tests' `import ... from 'vite'` to the shim.
// registerHooks needs Node 22.15; older Node (the README allows 22.12) runs the tests without the shim.
import * as nodeModule from 'node:module';

const SHIM = new URL('./vite-unit-shim.mjs', import.meta.url).href;

nodeModule.registerHooks?.({
  resolve(specifier, context, nextResolve) {
    const fromOurCode = context.parentURL !== SHIM && !context.parentURL?.includes('/node_modules/');
    return specifier === 'vite' && fromOurCode ? { url: SHIM, shortCircuit: true } : nextResolve(specifier, context);
  },
});
