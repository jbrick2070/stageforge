import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';

const paths = new URL('./', import.meta.url);
const roster = JSON.parse(await readFile(new URL('costumes.json', paths), 'utf8'));
const compiler = await createServer({
  configFile: false,
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { originalCrowdGeometry } = await compiler.ssrLoadModule('/src/engine/geometryBuilders.ts');
  const references = Object.fromEntries(roster.map(({ modelId }) => {
    const geometry = originalCrowdGeometry(modelId);
    try {
      return [`costume-${modelId}`, {
        positions: Array.from(geometry.getAttribute('position').array),
        colors: Array.from(geometry.getAttribute('color').array),
        indices: Array.from(geometry.getIndex().array),
      }];
    } finally {
      geometry.dispose();
    }
  }));
  const output = new URL('work/', paths);
  await mkdir(output, { recursive: true });
  await writeFile(new URL('costume-references.json', output), JSON.stringify(references));
} finally {
  await compiler.close();
}
