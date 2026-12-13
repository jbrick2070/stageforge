import { useEffect, useRef, useState } from 'react';
import {
  downloadDetroitOfflineCache, inspectDetroitOfflineCache, removeDetroitOfflineCache,
  type DetroitOfflineStatus,
} from '../pwa/concertMediaCache';

export default function DetroitOfflineAudio() {
  const base = import.meta.env.BASE_URL;
  const [status, setStatus] = useState<DetroitOfflineStatus>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const download = useRef<AbortController | null>(null);

  useEffect(() => {
    let mounted = true;
    void inspectDetroitOfflineCache(base, location.href).then((result) => {
      if (mounted) setStatus(result);
    });
    return () => {
      mounted = false;
      download.current?.abort();
      download.current = null;
    };
  }, [base]);

  async function save() {
    const controller = new AbortController();
    download.current = controller;
    setBusy(true);
    setMessage('Checking saved concert tracks…');
    const result = await downloadDetroitOfflineCache(base, location.href, {
      signal: controller.signal,
      onProgress: ({ cachedCount, totalCount, currentActTitle }) => {
        if (download.current === controller) setMessage(`${cachedCount}/${totalCount} saved · ${currentActTitle}`);
      },
    });
    if (download.current !== controller) return;
    download.current = null;
    setStatus(result);
    setMessage(result.status === 'cancelled' ? 'Download cancelled.' : result.message ?? '');
    setBusy(false);
  }

  async function remove() {
    setBusy(true);
    const removed = await removeDetroitOfflineCache();
    setStatus(await inspectDetroitOfflineCache(base, location.href));
    setMessage(removed ? '' : 'Could not remove saved concert audio.');
    setBusy(false);
  }

  if (!status?.supported) return null;

  return (
    <div className="xr-offline-ready">
      {status.ready && <p role="status">Detroit Offline Ready</p>}
      {message && <p role="status">{message}</p>}
      {download.current ? (
        <button type="button" onClick={() => download.current?.abort()}>Cancel download</button>
      ) : status.ready ? (
        <button type="button" disabled={busy} onClick={() => void remove()}>Remove offline audio</button>
      ) : (
        <button type="button" disabled={busy} onClick={() => void save()}>Save Detroit audio offline</button>
      )}
    </div>
  );
}
