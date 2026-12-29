import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { stageForgePwa } from './scripts/xr2-pwa.mjs';
import { htmlAssetReferences } from './src/pwa/swLogic.ts';
import { SHOW_SCHEMA_FILES } from './src/schemas/registry.ts';
import { compactSharedShaderSources } from './scripts/compact-shared-shaders.mjs';

const schemaDir = new URL('./src/schemas/', import.meta.url);

let buildSha = 'dev';
try {
  const out = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  if (/^[0-9a-f]{4,40}$/i.test(out)) buildSha = out;
} catch {
  buildSha = 'dev';
}

/** Skip emitting Three's default Emscripten build, which needs JS eval. */
function localBasisTranscoder(): Plugin {
  return {
    name: 'stageforge-local-basis-transcoder',
    apply: 'build',
    enforce: 'pre',
    transform(source, id) {
      if (!id.replaceAll('\\', '/').endsWith('/three/examples/jsm/loaders/KTX2Loader.js')) return;
      const defaultAssets = /new URL\( '\.\.\/libs\/basis\/(basis_transcoder\.(?:js|wasm))', import\.meta\.url \)\.toString\(\)/g;
      const urls = [...source.matchAll(defaultAssets)];
      if (urls.length !== 2) this.error('Update the StageForge Basis asset mapping for this Three.js KTX2Loader.');
      return source.replace(defaultAssets, "'stageforge-basis:$1'");
    },
  };
}

/**
 * Publish the canonical JSON Schemas from src/schemas/ at the public /schemas/ URL
 * during dev and build without keeping duplicate copies or triggering Vite's public/ import warning.
 */
function showSchemas(): Plugin {
  return {
    name: 'stageforge-show-schemas',
    configureServer(server) {
      const prefix = `${server.config.base.replace(/\/?$/, '/')}schemas/`;
      server.middlewares.use((req, res, next) => {
        const urlPath = req.url?.split('?')[0];
        if (!urlPath || !urlPath.startsWith(prefix)) return next();
        const name = urlPath.slice(prefix.length);
        if (!SHOW_SCHEMA_FILES.some(file => file === name)) return next();
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(readFileSync(new URL(name, schemaDir)));
      });
    },
    generateBundle() {
      for (const name of SHOW_SCHEMA_FILES) {
        this.emitFile({
          type: 'asset',
          fileName: `schemas/${name}`,
          source: readFileSync(new URL(name, schemaDir)),
        });
      }
    },
  };
}

export default defineConfig({
  define: {
    __STAGEFORGE_BUILD__: JSON.stringify(buildSha),
  },
  plugins: [compactSharedShaderSources(), localBasisTranscoder(), react(), tailwindcss(), showSchemas(), stageForgePwa(htmlAssetReferences)],
  server: {
    port: 5173,
    host: '127.0.0.1',
  },
  build: {
    rolldownOptions: {
      input: {
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
        'xr-show': fileURLToPath(new URL('./xr-show.html', import.meta.url)),
      },
      output: {
        // three.js core and React change far less often than the app, so they get their own long-lived
        // chunks that stay cached across deploys. three's examples (GLB exporter…) keep loading on demand.
        codeSplitting: {
          groups: [
            { name: 'three', test: /[\\/]node_modules[\\/]three[\\/](build|src)[\\/]/, priority: 2 },
            { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 1 },
          ],
        },
      },
    },
  },
});
