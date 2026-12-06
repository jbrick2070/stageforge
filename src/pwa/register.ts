import { createLiveStore } from '../state/liveTelemetry.ts';
import { CONCERT_MEDIA_CACHE_NAME, PWA_CACHE_PREFIX } from './swLogic.ts';

export type StageForgePwaStatus =
  'unsupported' | 'registering' | 'ready' | 'offline-cached' | 'updating' | 'disabled';

type PwaLocation = Pick<Location, 'protocol' | 'hostname' | 'search'>;

export const stageForgePwaStatus = createLiveStore<StageForgePwaStatus>('unsupported');

const STATUS_MESSAGE = 'stageforge-pwa-status';
const STATUS_REPLY_TIMEOUT_MS = 3000;
let registrationTask: Promise<void> | undefined;

function registrationMode(production: boolean, { protocol, hostname, search }: PwaLocation) {
  const secureWeb = protocol === 'https:' ||
    (protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1'));
  if (!production || !secureWeb) return 'disabled';
  const params = new URLSearchParams(search);
  if (params.get('sw-reset') === '1') return 'reset';
  return params.has('no-sw') ? 'disabled' : 'register';
}

export function shouldRegisterPwa(production: boolean, location: PwaLocation): boolean {
  return registrationMode(production, location) === 'register';
}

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
    const registrations = await container.getRegistrations();
    await Promise.all(registrations.filter((item) => item.scope === scope).map((item) => item.unregister()));
  } finally {
    if ('caches' in window) {
      const names = await window.caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith(PWA_CACHE_PREFIX) || name === CONCERT_MEDIA_CACHE_NAME)
          .map((name) => window.caches.delete(name)),
      );
    }
  }
}

async function startRegistration(): Promise<void> {
  const mode = registrationMode(import.meta.env.PROD, window.location);
  if (mode === 'disabled') {
    stageForgePwaStatus.set('disabled');
    return;
  }
  if (!('serviceWorker' in navigator)) return;

  const container = navigator.serviceWorker;
  const scope = new URL(import.meta.env.BASE_URL, window.location.href).href;
  const scriptUrl = new URL('sw.js', scope).href;
  if (mode === 'reset') {
    stageForgePwaStatus.set('disabled');
    await resetPwa(container, scope);
    return;
  }

  let registration: ServiceWorkerRegistration | undefined;
  let checkId = 0;
  let killed = false;
  const ownController = () => container.controller?.scriptURL === scriptUrl ? container.controller : null;

  async function refreshStatus() {
    const id = ++checkId;
    if (killed) return;
    const controller = ownController();
    if (!controller) {
      stageForgePwaStatus.set('registering');
      return;
    }
    const pending = registration?.installing ?? registration?.waiting;
    if (pending && pending !== controller && pending.state !== 'redundant') {
      stageForgePwaStatus.set('updating');
      return;
    }
    const ready = await workerHasOfflineShow(controller);
    if (!killed && id === checkId && ownController() === controller) {
      stageForgePwaStatus.set(ready ? (navigator.onLine ? 'ready' : 'offline-cached') : 'disabled');
    }
  }

  function onWorkerStateChange(event: Event) {
    if (killed) return;
    const worker = event.currentTarget as ServiceWorker;
    if (worker.state === 'redundant' && !ownController()) stageForgePwaStatus.set('disabled');
    else if (worker.state === 'activated' || worker.state === 'redundant') void refreshStatus();
  }

  function observeUpdate() {
    const pending = registration?.installing ?? registration?.waiting;
    pending?.addEventListener('statechange', onWorkerStateChange);
    void refreshStatus();
  }

  function update() {
    if (!killed && registration?.active && navigator.onLine) void registration.update().catch(() => {});
  }

  async function connect() {
    if (killed) return;
    try {
      const existing = await container.getRegistration(scope);
      if (killed) return;
      if (existing?.scope === scope) registration = existing;
      else if (navigator.onLine) registration = await container.register(scriptUrl, { scope, updateViaCache: 'none' });
      else {
        stageForgePwaStatus.set('disabled');
        return;
      }
    } catch {
      if (!ownController()) stageForgePwaStatus.set('disabled');
      return;
    }
    registration.addEventListener('updatefound', observeUpdate);
    observeUpdate();
    update();
  }

  // Keep the current show and editor session intact when the next worker takes control.
  const refresh = () => void refreshStatus();
  container.addEventListener('controllerchange', refresh);
  window.addEventListener('online', () => {
    refresh();
    if (registration) update();
    else void connect();
  });
  window.addEventListener('offline', refresh);
  container.addEventListener('message', ({ data, source }) => {
    if (data?.type === 'stageforge-sw-killswitch' && source && 'scriptURL' in source && source.scriptURL === scriptUrl) {
      killed = true;
      stageForgePwaStatus.set('disabled');
    }
  });

  // Check existing offline installations without waiting for a network update check.
  void refreshStatus();
  await connect();
}

export function registerStageForgePwa(): Promise<void> {
  return registrationTask ??= startRegistration().catch(() => stageForgePwaStatus.set('disabled'));
}
