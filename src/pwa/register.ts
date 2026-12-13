import { createLiveStore } from '../state/liveTelemetry.ts';

export type StageForgePwaStatus =
  'unsupported' | 'registering' | 'ready' | 'offline-cached' | 'updating' | 'disabled';

type PwaLocation = Pick<Location, 'protocol' | 'hostname' | 'search'>;

export const stageForgePwaStatus = createLiveStore<StageForgePwaStatus>('unsupported');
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

export function registerStageForgePwa(): Promise<void> {
  const mode = registrationMode(import.meta.env.PROD, window.location);
  if (mode === 'disabled') {
    stageForgePwaStatus.set('disabled');
    return Promise.resolve();
  }
  if (!('serviceWorker' in navigator)) return Promise.resolve();
  return registrationTask ??= import('./registerWorker').then(({ startRegistration }) =>
    startRegistration(mode, stageForgePwaStatus.set),
  ).catch((error) => {
    console.warn('[StageForge PWA] Registration startup failed', error);
    stageForgePwaStatus.set('disabled');
  });
}
