import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';

export default async function setupBrowserSources() {
  const existingDir = process.env.PW_BROWSER_SOURCE_DIR;
  if (existingDir && existsSync(join(existingDir, 'StageEngine.js'))) {
    // Gate runner prepared a shared source fixture directory for this frozen candidate;
    // keep it alive across browser cohorts and let the gate runner remove it in finally.
    return () => {};
  }
  const outDir = await mkdtemp(join(tmpdir(), 'stageforge-browser-sources-'));
  try {
    // Some browser tests instantiate source modules directly. Build those entry points
    // separately from the shipped app and let the test fixture serve them.
    await build({
      configFile: false,
      base: './',
      logLevel: 'error',
      publicDir: false,
      build: {
        outDir,
        minify: false,
        modulePreload: false,
        rolldownOptions: {
          input: [
            'src/audio/AudioEngine.ts',
            'src/data/crowdFilmCast.ts',
            'src/data/crowdModels.ts',
            'src/data/crowdPlacement.ts',
            'src/data/demoShow.ts',
            'src/data/measure.ts',
            'src/data/presets.ts',
            'src/data/showSeed.ts',
            'src/data/showFile.ts',
            'src/data/stageDesign.ts',
            'src/data/stagePlan.ts',
            'src/engine/StageEngine.ts',
            'src/xr/audienceExperience.ts',
          ],
          preserveEntrySignatures: 'strict',
          output: { entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js' },
        },
      },
    });
    process.env.PW_BROWSER_SOURCE_DIR = outDir;
  } catch (error) {
    await rm(outDir, { recursive: true, force: true });
    throw error;
  }
  return () => rm(outDir, { recursive: true, force: true });
}
