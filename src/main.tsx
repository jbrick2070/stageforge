import React from 'react';
import ReactDOM from 'react-dom/client';
import App, { webXrPageLatchDiagnostics } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { peekSavedDesignSchemaVersions } from './data/savedDesign';
import { ensureShowSchemas } from './data/showFile';
import { registerStageForgePwa } from './pwa/register';
import './index.css';

const rootElement = document.getElementById('root')!;
let root = ReactDOM.createRoot(rootElement);
let mounted = false;
let concertCrowd: typeof import('./engine/concertCrowdArchetypes') | undefined;

function appTree() {
  return (
    <React.StrictMode>
      <ErrorBoundary>
        <App concertCrowd={concertCrowd} />
      </ErrorBoundary>
    </React.StrictMode>
  );
}

function mountInitialApp() {
  if (mounted) return;
  mounted = true;
  root.render(appTree());
}

void registerStageForgePwa();

const bootDesignSchemas = peekSavedDesignSchemaVersions();
const crowdReady = import('./engine/concertCrowdArchetypes').then(module => { concertCrowd = module; }, () => {});
let bootTimeout = 0;
void Promise.race([
  Promise.all([bootDesignSchemas.length ? ensureShowSchemas(bootDesignSchemas).catch(() => {}) : undefined, crowdReady]),
  new Promise<void>((resolve) => { bootTimeout = window.setTimeout(resolve, 3000); }),
]).finally(() => {
  window.clearTimeout(bootTimeout);
  mountInitialApp();
});

if (new URLSearchParams(window.location.search).has('probe')) {
  window.stageforgeReactProbe = {
    unmountApp() {
      if (!mounted) return;
      root.unmount();
      mounted = false;
    },
    mountApp() {
      if (mounted) return;
      root = ReactDOM.createRoot(rootElement);
      root.render(appTree());
      mounted = true;
    },
    webXrPageLatch: webXrPageLatchDiagnostics,
  };
}
