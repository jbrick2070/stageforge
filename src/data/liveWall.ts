/**
 * A live picture on the main LED wall: a shared window or screen (a VJ app's output such as Resolume's,
 * a browser tab) or a camera, which includes a virtual camera. While the feed is up the look holds only
 * this marker in place of a media file. A saved show never carries it, so a show opened later comes back
 * with its own media or pattern.
 */
export const LIVE_WALL_URL = 'stageforge-live:wall';
export type LiveWallSource = 'window' | 'camera';

/** A camera the browser can open: a webcam, a capture card, or a virtual camera such as OBS's. */
export interface LiveCamera {
  id: string;
  label: string;
}

/**
 * The cameras a browser lists, by name. A browser only names its cameras once one has been allowed,
 * so before that this is empty and the picker has nothing to show.
 */
export function listedCameras(devices: readonly Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'label'>[]): LiveCamera[] {
  const cameras: LiveCamera[] = [];
  for (const device of devices) {
    if (device.kind !== 'videoinput' || !device.deviceId || !device.label) continue;
    if (!cameras.some(camera => camera.id === device.deviceId)) cameras.push({ id: device.deviceId, label: device.label });
  }
  return cameras;
}

/** The camera with this name, if it is still there. */
export function rememberedCamera(cameras: readonly LiveCamera[], name: string | null): LiveCamera | null {
  return name ? cameras.find(camera => camera.label === name) ?? null : null;
}

/** The camera this device last put on the wall is remembered by name. It is a device preference, never part of a show. */
export const LIVE_CAMERA_STORAGE_KEY = 'stageforge.liveWall.camera.v1';
const MAX_CAMERA_NAME = 200;
/** Reading `localStorage` itself can throw (a sandboxed frame, storage blocked), so it is never a bare default. */
const deviceStorage = (): Storage | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function loadCameraChoice(storage: Pick<Storage, 'getItem'> | undefined = deviceStorage()): string | null {
  try {
    const name = storage?.getItem(LIVE_CAMERA_STORAGE_KEY);
    return name && name.length <= MAX_CAMERA_NAME ? name : null;
  } catch {
    return null;
  }
}

/** False when the browser refuses (private window, storage full): the choice then lasts for this visit only. */
export function saveCameraChoice(name: string, storage: Pick<Storage, 'setItem'> | undefined = deviceStorage()): boolean {
  try {
    if (!storage || !name || name.length > MAX_CAMERA_NAME) return false;
    storage.setItem(LIVE_CAMERA_STORAGE_KEY, name);
    return true;
  } catch {
    return false;
  }
}

export interface OpenedLiveCamera {
  stream: MediaStream;
  /** Every camera, by name, now that one is open. */
  cameras: LiveCamera[];
  /** The camera that opened, when the browser says which one it is. */
  camera: LiveCamera | null;
}

/**
 * Open a camera for the wall: the one picked on this visit, else the one this device used last, else
 * whichever the browser offers. On a first use the browser has not named its cameras yet, so the remembered
 * one can only be found after another has opened; it is then swapped in. A picked camera that has gone
 * (unplugged, or its app closed) falls back to any camera. A refusal is never asked twice.
 */
export async function openLiveCamera(
  media: Pick<MediaDevices, 'enumerateDevices' | 'getUserMedia'>,
  pickedId: string | null,
  rememberedName: string | null,
): Promise<OpenedLiveCamera> {
  const list = async () => { try { return listedCameras(await media.enumerateDevices()); } catch { return []; } };
  const open = (id: string | null) => media.getUserMedia({ video: id ? { deviceId: { exact: id } } : true });
  const before = await list();
  const wanted = before.find(camera => camera.id === pickedId) ?? rememberedCamera(before, rememberedName);
  let stream: MediaStream;
  try {
    stream = await open(wanted?.id ?? null);
  } catch (error) {
    const refused = ['NotAllowedError', 'SecurityError', 'AbortError'].includes((error as { name?: string } | null)?.name ?? '');
    if (!wanted || refused) throw error;
    stream = await open(null);
  }
  const cameras = await list();
  const opened = (from: MediaStream) => {
    const id = from.getVideoTracks()[0]?.getSettings?.().deviceId;
    return cameras.find(camera => camera.id === id) ?? null;
  };
  const late = wanted ? null : rememberedCamera(cameras, rememberedName);
  if (late && late.id !== opened(stream)?.id) {
    try {
      const other = await open(late.id);
      stream.getTracks().forEach(track => track.stop());
      stream = other;
    } catch { /* the camera that opened stays */ }
  }
  return { stream, cameras, camera: opened(stream) };
}
