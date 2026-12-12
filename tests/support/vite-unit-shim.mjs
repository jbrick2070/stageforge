// Unit tests use Vite only for ssrLoadModule. By default every test process also prebundles browser
// dependencies into one shared folder, and two processes doing that at once crash on Windows (ENOTEMPTY).
import * as vite from 'vite';

export * from 'vite';

// Plugins such as @vitejs/plugin-react add their own include list, which would turn the bundler back on.
const noPrebundle = {
  name: 'stageforge-unit-no-prebundle',
  enforce: 'post',
  configResolved(resolved) {
    for (const environment of Object.values(resolved.environments)) environment.optimizeDeps.include = [];
  },
};

export function createServer(config = {}) {
  const optimizeDeps = config.optimizeDeps ?? {};
  if (optimizeDeps.include?.length) return vite.createServer(config);
  const server = config.server?.middlewareMode ? { ws: false, ...config.server } : config.server;
  return vite.createServer({
    ...config,
    server,
    optimizeDeps: { noDiscovery: true, ...optimizeDeps },
    plugins: [...(config.plugins ?? []), noPrebundle],
  });
}
