// Unit tests use Vite only for ssrLoadModule. By default every test process also prebundles browser
// dependencies into one shared folder, and two processes doing that at once crash on Windows (ENOTEMPTY).
import * as vite from 'vite';

export * from 'vite';

export function createServer(config = {}) {
  const optimizeDeps = config.optimizeDeps ?? {};
  if (optimizeDeps.include?.length) return vite.createServer(config);
  const server = config.server?.middlewareMode ? { ws: false, ...config.server } : config.server;
  return vite.createServer({ ...config, server, optimizeDeps: { noDiscovery: true, ...optimizeDeps } });
}
