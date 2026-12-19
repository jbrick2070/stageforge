import type { StageForgePwaStatus } from './register';
import { concertMediaCacheName, scopedPwaCachePrefix } from './swLogic';
import { purgeLegacyScopeEntries } from './swLegacy';

const STATUS_MESSAGE = 'stageforge-pwa-status';
const STATUS_REPLY_TIMEOUT_MS = 3000;
const RETRY_DELAYS_MS = [500, 1500];

function workerHasOfflineShow(worker: ServiceWorker): Promise<boolean> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const finish = (ready: boolean) => {
      clearTimeout(timer);
      port1.close();
      resolve(ready);
    };
    const timer = setTimeout(() => finish(false), STATUS_REPLY_TIMEOUT_MS);
    port1.onmessage = ({ data }) => finish(data?.type === STATUS_MESSAGE && data.ready === true);
    try {
      worker.postMessage({ type: STATUS_MESSAGE }, [port2]);
    } catch {
      port2.close();
      finish(false);
    }
  });
}

async function resetPwa(container: ServiceWorkerContainer, scope: string): Promise<void> {
  try {
    const registration = await container.getRegistration(scope);
    if (registration?.scope === scope) await registration.unregister();
  } finally {
    if ('caches' in window) {
      // Only this registration path's caches: another deployment on the origin keeps working offline.
      const prefix = scopedPwaCachePrefix(scope);
      const concert = concertMediaCacheName(scope);
      const names = await window.caches.keys();
      await Promise.all(
        names.filter((name) => name.startsWith(prefix) || name === concert).map((name) => window.caches.delete(name)),
      );
      await purgeLegacyScopeEntries(window.caches, scope, { migrate: false });
    }
  }
}

export async function startRegistration(
  mode: 'register' | 'reset',
  setStatus: (status: StageForgePwaStatus) => void,
): Promise<void> {
  const container = navigator.serviceWorker;
  const scope = new URL(import.meta.env.BASE_URL, window.location.href).href;
  const scriptUrl = new URL('sw.js', scope).href;
  if (mode === 'reset') {
    setStatus('disabled');
    await resetPwa(container, scope);
    return;
  }

  let registration: ServiceWorkerRegistration | undefined;
  let connecting = false;
  let coldAttempts = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let checkId = 0;
  let killed = false;
  const watched = new WeakSet<ServiceWorker>();
  const ownController = () => container.controller?.scriptURL === scriptUrl ? container.controller : null;

  async function refreshStatus() {
    const id = ++checkId;
    if (killed) return;
    const controller = ownController();
    if (!controller) return;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    // The active controller can remain in use for the lifetime of the tab while an update waits.
    const ready = await workerHasOfflineShow(controller);
    if (!killed && id === checkId && ownController() === controller) {
      setStatus(ready ? (navigator.onLine ? 'ready' : 'offline-cached') : 'disabled');
    }
  }

  function retryColdInstall() {
    if (killed || ownController() || retryTimer !== undefined) return;
    if (!navigator.onLine || coldAttempts > RETRY_DELAYS_MS.length) {
      setStatus('disabled');
      return;
    }
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void connect();
    }, RETRY_DELAYS_MS[Math.max(0, coldAttempts - 1)]);
  }

  function observeUpdate(updateFound?: Event) {
    const pending = registration?.installing ?? registration?.waiting;
    const controller = ownController();
    const incumbent = pending === controller ? null : controller;
    if (pending && !watched.has(pending)) {
      watched.add(pending);
      pending.addEventListener('statechange', () => {
        if (pending.state === 'redundant' && !registration?.active) retryColdInstall();
        // Keep the incumbent captured after the registration's pending slots clear.
        if (!incumbent || ownController() !== incumbent) void refreshStatus();
      });
      if (pending.state === 'redundant' && !registration?.active) retryColdInstall();
    }
    if (!updateFound || !incumbent) void refreshStatus();
  }

  function update() {
    if (!killed && registration?.active && navigator.onLine) {
      void registration.update().catch((error) => console.warn('[StageForge PWA] Update check failed', error));
    }
  }

  async function connect() {
    if (killed || connecting) return;
    if (!ownController() && navigator.onLine) {
      if (coldAttempts > RETRY_DELAYS_MS.length) return;
      coldAttempts++;
    }
    connecting = true;
    try {
      if (!ownController()) setStatus('registering');
      const found = await container.getRegistration(scope);
      if (killed) return;
      const existing = found?.scope === scope ? found : undefined;
      const hadActiveWorker = !!existing?.active;
      let next = existing;
      if (!existing?.active && !existing?.waiting && !existing?.installing && navigator.onLine) {
        next = await container.register(scriptUrl, { scope, updateViaCache: 'none' });
      }
      if (killed) return;
      if (next !== registration) {
        registration?.removeEventListener('updatefound', observeUpdate);
        registration = next;
        registration?.addEventListener('updatefound', observeUpdate);
      }
      observeUpdate();
      if (!registration?.active && !registration?.waiting && !registration?.installing) retryColdInstall();
      if (hadActiveWorker) update();
    } catch (error) {
      console.warn('[StageForge PWA] Registration failed', error);
      retryColdInstall();
    } finally {
      connecting = false;
    }
  }

  const refresh = () => void refreshStatus();
  container.addEventListener('controllerchange', refresh);
  window.addEventListener('online', () => {
    refresh();
    if (ownController()) update();
    else {
      coldAttempts = 0;
      clearTimeout(retryTimer);
      retryTimer = undefined;
      void connect();
    }
  });
  window.addEventListener('offline', refresh);
  container.addEventListener('message', ({ data, source }) => {
    if (source && 'scriptURL' in source && source.scriptURL === scriptUrl && data?.type === 'stageforge-sw-killswitch') {
      killed = true;
      clearTimeout(retryTimer);
      setStatus('disabled');
    }
  });

  // An offline launch may already have a controller before any registration promise resolves.
  refresh();
  await connect();
}
