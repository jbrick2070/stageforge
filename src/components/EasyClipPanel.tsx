import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Download, Play, Share2, Square } from 'lucide-react';
import type { StillCaptureHost } from '../capture/stillCapture';
import type { OfflineAudioMode } from '../capture/codecProbe';

export const AAC_TIMING_NOTICE = 'If MP4 audio timing can’t be verified, the audio may be saved as a separate WAV.';

export interface EasyClipSongState {
  readonly ms: number;
  readonly playing: boolean;
  readonly file: File | null;
}

export interface EasyClipPanelHandle {
  readonly stopListen: (pauseAudio?: boolean) => void;
  readonly restoreOnClose: (shouldRestore: boolean) => void;
}

export function clampStart(ms: number, songMs: number | null, lengthMs: number): number {
  const safe = Number.isFinite(ms) ? ms : 0;
  if (songMs == null || !Number.isFinite(songMs)) return Math.max(0, safe);
  return Math.max(0, Math.min(safe, Math.max(0, songMs - Math.max(0, lengthMs))));
}

function formatClockShort(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
}

function formatSpokenTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min === 0) return `${sec} ${sec === 1 ? 'second' : 'seconds'}`;
  if (sec === 0) return `${min} ${min === 1 ? 'minute' : 'minutes'}`;
  return `${min} ${min === 1 ? 'minute' : 'minutes'} ${sec} ${sec === 1 ? 'second' : 'seconds'}`;
}

export interface EasyClipShareButtonProps {
  readonly blob: Blob | null;
  readonly filename: string;
  readonly mimeType: string;
  readonly wav?: { readonly blob: Blob; readonly filename: string };
}

export const EasyClipShareButton: React.FC<EasyClipShareButtonProps> = ({ blob, filename, mimeType, wav }) => {
  const shareFiles = useMemo(() => {
    if (!blob) return null;
    try {
      const video = new File([blob], filename || 'stageforge-clip.mp4', { type: mimeType || blob.type || 'video/mp4' });
      return wav ? [video, new File([wav.blob], wav.filename, { type: 'audio/wav' })] : [video];
    } catch {
      return null;
    }
  }, [blob, filename, mimeType, wav]);

  const canShare = useMemo(() => {
    if (!shareFiles || typeof navigator === 'undefined') return false;
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
    try {
      return navigator.canShare({ files: shareFiles });
    } catch {
      return false;
    }
  }, [shareFiles]);

  if (!shareFiles || !canShare) return null;

  return (
    <button
      type="button"
      data-testid="easy-clip-share"
      onClick={() => {
        void navigator.share({ files: shareFiles }).catch((err) => {
          if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') return;
        });
      }}
      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/20 bg-white/10 hover:bg-white/20 text-xs font-medium text-zinc-100 cursor-pointer shrink-0"
      style={{ minHeight: 44 }}
    >
      <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
      {wav ? 'Share clip and WAV' : 'Share clip'}
    </button>
  );
};

export interface EasyClipPanelProps {
  readonly easyClip?: { readonly dropMs: number | null; readonly songMs: number | null };
  readonly lengthSec: number;
  readonly onLengthSecChange: (sec: number) => void;
  readonly startMs: number;
  readonly onStartMsChange: (ms: number) => void;
  readonly offlineAudioSummary: string;
  readonly offlineExporting: boolean;
  readonly offlineProbing: boolean;
  readonly preflightFailed: boolean;
  readonly codecAvailable: boolean;
  readonly codecAudioMode?: OfflineAudioMode;
  readonly codecAudioNotice?: string;
  readonly ledgerBlocked: boolean;
  readonly captureBlocked: boolean;
  readonly liveInputBlocked: boolean;
  readonly outputsLive: boolean;
  readonly stageDark?: boolean;
  readonly proAllowed: boolean;
  readonly filmLook?: boolean;
  readonly onFilmLookChange?: (on: boolean) => void;
  readonly getStillHost?: () => StillCaptureHost | null;
  readonly onMoreSettings: () => void;
  readonly onExport: (startMs: number) => void;
  readonly onPreviewSeek?: (ms: number) => void;
  readonly onPreviewPlay?: (want: boolean) => void;
  readonly getSongState?: () => EasyClipSongState;
  readonly onListeningChange?: (listening: boolean) => void;
  readonly onSongMoved?: () => void;
}

export const EasyClipPanel = React.forwardRef<EasyClipPanelHandle, EasyClipPanelProps>(({
  easyClip,
  lengthSec,
  onLengthSecChange,
  startMs,
  onStartMsChange,
  offlineAudioSummary,
  offlineExporting,
  offlineProbing,
  preflightFailed,
  codecAvailable,
  codecAudioMode,
  codecAudioNotice,
  ledgerBlocked,
  captureBlocked,
  liveInputBlocked,
  outputsLive,
  stageDark = false,
  proAllowed,
  filmLook = false,
  onFilmLookChange,
  getStillHost,
  onMoreSettings,
  onExport,
  onPreviewSeek,
  onPreviewPlay,
  getSongState,
  onListeningChange,
  onSongMoved,
}, ref) => {
  const lengthMs = lengthSec * 1000;
  const songMs = easyClip?.songMs ?? null;
  const maxStartMs = songMs != null && songMs > lengthMs ? songMs - lengthMs : 0;
  const showSlider = songMs != null && songMs > lengthMs;
  const clampedDrop = easyClip?.dropMs != null ? clampStart(easyClip.dropMs, songMs, lengthMs) : null;
  const dropChecked = clampedDrop != null && startMs === clampedDrop;
  const startChecked = startMs === 0 && !dropChecked;
  const canListen = Boolean(onPreviewSeek && onPreviewPlay && getSongState && !outputsLive);

  const [listening, setListening] = useState(false);
  const [previewVisible, setPreviewVisible] = useState(false);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const startedByListenRef = useRef(false);
  const sawPlayingRef = useRef(false);
  const listenStartedAtRef = useRef(0);
  const prevMsRef = useRef(0);
  const listenEndMsRef = useRef(0);
  const activeListenRef = useRef(false);
  const mountedRef = useRef(true);
  const songMovedRef = useRef(false);
  const initialSongRef = useRef<EasyClipSongState | null | undefined>(undefined);
  const drawingRef = useRef(false);
  const pendingStartRef = useRef<number | null>(null);
  const previewTimerRef = useRef<number | null>(null);

  const seekRef = useRef(onPreviewSeek);
  seekRef.current = onPreviewSeek;
  const playRef = useRef(onPreviewPlay);
  playRef.current = onPreviewPlay;
  const songStateRef = useRef(getSongState);
  songStateRef.current = getSongState;
  const outputsLiveRef = useRef(outputsLive);
  outputsLiveRef.current = outputsLive;
  const stageDarkRef = useRef(stageDark);
  stageDarkRef.current = stageDark;
  const exportingRef = useRef(offlineExporting);
  exportingRef.current = offlineExporting;
  const getStillHostRef = useRef(getStillHost);
  getStillHostRef.current = getStillHost;
  const onListeningChangeRef = useRef(onListeningChange);
  onListeningChangeRef.current = onListeningChange;
  const onSongMovedRef = useRef(onSongMoved);
  onSongMovedRef.current = onSongMoved;

  if (initialSongRef.current === undefined) {
    initialSongRef.current = getSongState ? getSongState() : null;
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
    };
  }, []);

  const restoreOnClose = useCallback((shouldRestore: boolean) => {
    if (!shouldRestore || !songMovedRef.current || outputsLiveRef.current) return;
    const init = initialSongRef.current;
    const seek = seekRef.current;
    const play = playRef.current;
    const getState = songStateRef.current;
    if (!init || !init.file || !seek || !getState) return;
    const now = getState();
    if (now.file !== init.file) return;
    seek(init.ms);
    play?.(init.playing);
  }, []);

  const stopListen = useCallback((pauseAudio = true) => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    const wasActive = activeListenRef.current;
    const shouldPause = pauseAudio && startedByListenRef.current && !outputsLiveRef.current;
    activeListenRef.current = false;
    startedByListenRef.current = false;
    sawPlayingRef.current = false;
    if (shouldPause) {
      playRef.current?.(false);
    }
    if (wasActive) {
      setListening(false);
      onListeningChangeRef.current?.(false);
    }
  }, []);

  useImperativeHandle(ref, () => ({ stopListen, restoreOnClose }), [stopListen, restoreOnClose]);

  const waitCameraSettle = useCallback(async (host: StillCaptureHost): Promise<void> => {
    const cam = host.camera;
    const snap = () => `${cam.position.x.toFixed(3)},${cam.position.y.toFixed(3)},${cam.position.z.toFixed(3)},${cam.quaternion.x.toFixed(4)},${cam.quaternion.y.toFixed(4)},${cam.quaternion.z.toFixed(4)},${cam.quaternion.w.toFixed(4)}`;
    const deadline = performance.now() + 1500;
    let prev = snap();
    let stable = 0;
    while (mountedRef.current && performance.now() < deadline && stable < 2) {
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });
      const cur = snap();
      if (cur === prev) stable++;
      else stable = 0;
      prev = cur;
    }
  }, []);

  const runPreviewQueue = useCallback(async () => {
    if (drawingRef.current) return;
    drawingRef.current = true;
    try {
      while (pendingStartRef.current !== null && mountedRef.current) {
        const targetMs = pendingStartRef.current;
        pendingStartRef.current = null;
        if (stageDarkRef.current || exportingRef.current || activeListenRef.current) {
          if (mountedRef.current) setPreviewVisible(false);
          continue;
        }
        const host = getStillHostRef.current?.() ?? null;
        if (!host) {
          if (mountedRef.current) setPreviewVisible(false);
          continue;
        }
        if (seekRef.current && !outputsLiveRef.current) {
          const st = songStateRef.current?.();
          if (st?.playing) playRef.current?.(false);
          songMovedRef.current = true;
          onSongMovedRef.current?.();
          seekRef.current(targetMs);
        }
        await waitCameraSettle(host);
        if (!mountedRef.current || stageDarkRef.current || exportingRef.current || activeListenRef.current) {
          if (mountedRef.current) setPreviewVisible(false);
          continue;
        }
        if (pendingStartRef.current !== null) continue;
        try {
          const { captureUprightPreview } = await import('../capture/stillCapture');
          if (!mountedRef.current || stageDarkRef.current || exportingRef.current || activeListenRef.current) continue;
          const freshHost = getStillHostRef.current?.() ?? null;
          if (!freshHost) {
            setPreviewVisible(false);
            continue;
          }
          const rendered = captureUprightPreview(freshHost);
          const canvas = previewCanvasRef.current;
          if (canvas) {
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.clearRect(0, 0, canvas.width, canvas.height);
              ctx.drawImage(rendered, 0, 0, canvas.width, canvas.height);
              setPreviewVisible(true);
            }
          }
        } catch {
          if (mountedRef.current) setPreviewVisible(false);
        }
      }
    } finally {
      drawingRef.current = false;
    }
  }, [waitCameraSettle]);

  const hasStillHost = Boolean(getStillHost);
  const hasPreviewAudio = Boolean(onPreviewSeek && onPreviewPlay && getSongState);
  const firstPreviewRef = useRef(true);
  useEffect(() => {
    if (!hasStillHost) return;
    if (stageDark || offlineExporting || listening) {
      setPreviewVisible(false);
      return;
    }
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    const delay = firstPreviewRef.current ? 0 : 250;
    firstPreviewRef.current = false;
    previewTimerRef.current = window.setTimeout(() => {
      previewTimerRef.current = null;
      pendingStartRef.current = startMs;
      void runPreviewQueue();
    }, delay);
  }, [startMs, stageDark, offlineExporting, listening, hasStillHost, runPreviewQueue]);

  useEffect(() => {
    if (outputsLive || !hasPreviewAudio) {
      stopListen(true);
    }
  }, [outputsLive, hasPreviewAudio, stopListen]);

  useEffect(() => {
    if (offlineExporting) {
      stopListen(true);
    }
  }, [offlineExporting, stopListen]);

  useEffect(() => () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (activeListenRef.current && startedByListenRef.current && !outputsLiveRef.current) {
      playRef.current?.(false);
    }
    activeListenRef.current = false;
    startedByListenRef.current = false;
  }, []);

  const handleToggleListen = () => {
    if (listening) {
      startedByListenRef.current = true;
      stopListen(true);
      return;
    }
    if (!seekRef.current || !playRef.current || !songStateRef.current || outputsLiveRef.current) return;
    const before = songStateRef.current();
    songMovedRef.current = true;
    onSongMovedRef.current?.();
    seekRef.current(startMs);
    startedByListenRef.current = !before.playing;
    sawPlayingRef.current = before.playing;
    listenStartedAtRef.current = performance.now();
    prevMsRef.current = startMs;
    const endByClip = startMs + lengthMs;
    const endBySong = songMs != null && Number.isFinite(songMs) ? Math.max(0, songMs - 250) : Number.POSITIVE_INFINITY;
    listenEndMsRef.current = Math.min(endByClip, endBySong);
    activeListenRef.current = true;
    setListening(true);
    onListeningChangeRef.current?.(true);
    playRef.current(true);

    pollTimerRef.current = window.setInterval(() => {
      if (outputsLiveRef.current || !songStateRef.current || !playRef.current) {
        stopListen(true);
        return;
      }
      const st = songStateRef.current();
      if (st.playing) {
        sawPlayingRef.current = true;
      } else if (sawPlayingRef.current || performance.now() - listenStartedAtRef.current > 400) {
        stopListen(false);
        return;
      }
      const wrapped = st.ms < prevMsRef.current - 200;
      prevMsRef.current = st.ms;
      if (wrapped || st.ms >= listenEndMsRef.current) {
        startedByListenRef.current = true;
        stopListen(true);
      }
    }, 100);
  };

  const optionClass = (active: boolean) =>
    `rounded-lg border px-3 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-45 ${
      active
        ? 'border-white/20 bg-white/20 text-white'
        : 'border-white/10 bg-black/40 text-zinc-300 hover:bg-white/10'
    }`;

  return (
    <section data-testid="easy-clip-panel" className="space-y-4">
      <div className="flex items-start gap-4" style={{ flexWrap: 'wrap-reverse' }}>
        <div className="flex-1 space-y-4" style={{ minWidth: 240 }}>
      {outputsLive && (
        <p className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200" role="alert">
          Exporting turns off live output to your lights and timecode. It stays off until you turn it back on.
        </p>
      )}

      <div className="space-y-1.5">
        <span className="text-[11px] font-medium text-zinc-300">Clip length (9:16 phone)</span>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Highlight clip length">
          {[10, 15, 30].map((len) => (
            <button
              key={len}
              type="button"
              role="radio"
              aria-checked={lengthSec === len}
              disabled={offlineExporting}
              data-testid={`easy-clip-len-${len}`}
              style={{ minHeight: 44 }}
              onClick={() => {
                if (listening) {
                  startedByListenRef.current = true;
                  stopListen(true);
                }
                onLengthSecChange(len);
              }}
              className={optionClass(lengthSec === len)}
            >
              {len} seconds
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <span className="text-[11px] font-medium text-zinc-300">Start</span>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Highlight clip start">
          {clampedDrop != null && (
            <button
              type="button"
              role="radio"
              aria-checked={dropChecked}
              disabled={offlineExporting}
              data-testid="easy-clip-start-drop"
              style={{ minHeight: 44 }}
              onClick={() => {
                if (listening) {
                  startedByListenRef.current = true;
                  stopListen(true);
                }
                onStartMsChange(clampedDrop);
              }}
              className={optionClass(dropChecked)}
            >
              From the drop ({formatClockShort(clampedDrop)})
            </button>
          )}
          <button
            type="button"
            role="radio"
            aria-checked={startChecked}
            disabled={offlineExporting}
            data-testid="easy-clip-start-0"
            style={{ minHeight: 44 }}
            onClick={() => {
              if (listening) {
                startedByListenRef.current = true;
                stopListen(true);
              }
              onStartMsChange(0);
            }}
            className={optionClass(startChecked)}
          >
            From the start
          </button>
        </div>

        {showSlider && (
          <div className="space-y-1 pt-1">
            <div className="flex items-center justify-between gap-2 text-xs text-zinc-300">
              <label htmlFor="easy-clip-start-slider" className="font-medium">
                Start
              </label>
              <span className="font-mono-tech text-zinc-200">
                {formatClockShort(startMs)} to {formatClockShort(startMs + lengthMs)}
              </span>
            </div>
            <input
              id="easy-clip-start-slider"
              data-testid="easy-clip-start-slider"
              type="range"
              min={0}
              max={maxStartMs}
              step={500}
              value={Math.min(startMs, maxStartMs)}
              disabled={offlineExporting}
              aria-label="Start"
              aria-valuetext={formatSpokenTime(startMs)}
              onChange={(e) => {
                if (listening) {
                  startedByListenRef.current = true;
                  stopListen(true);
                }
                onStartMsChange(clampStart(Number(e.target.value), songMs, lengthMs));
              }}
              style={{ minHeight: 44, accentColor: '#ffffff' }}
              className="w-full cursor-pointer disabled:opacity-45"
            />
          </div>
        )}
      </div>

      <p data-testid="easy-clip-sound" className="text-xs text-zinc-300">
        Sound: {offlineAudioSummary}
      </p>

      {onFilmLookChange && (
        <button
          type="button"
          role="switch"
          aria-checked={Boolean(filmLook)}
          data-testid="easy-clip-film"
          disabled={offlineExporting}
          style={{ minHeight: 44, borderColor: filmLook ? '#34d399' : undefined, background: filmLook ? 'rgba(16,185,129,0.14)' : undefined }}
          onClick={() => onFilmLookChange(!filmLook)}
          className="w-full flex items-center justify-between gap-2 rounded-lg border border-white/20 bg-white/10 hover:bg-white/20 px-3 py-2 text-left text-zinc-100 cursor-pointer disabled:opacity-45"
        >
          <span className="min-w-0">
            <span className="block text-xs font-medium">Film look</span>
            <span className="block text-xs text-zinc-400">
              Fast lights sweep smoothly, like in a filmed concert. Making the clip takes about four times as long.
            </span>
          </span>
          <span
            aria-hidden="true"
            style={{
              width: 40,
              height: 22,
              padding: 2,
              borderRadius: 999,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: filmLook ? 'flex-end' : 'flex-start',
              background: filmLook ? '#10b981' : 'rgba(255,255,255,0.2)',
              flexShrink: 0,
            }}
          >
            <span style={{ width: 18, height: 18, borderRadius: 999, background: '#fff' }} />
          </span>
        </button>
      )}

      {!offlineProbing && !preflightFailed && !codecAvailable && (
        <p className="rounded-lg bg-amber-950/50 border border-amber-500/40 px-3 py-2 text-xs text-amber-200">
          This browser can&apos;t make a clip. Try Chrome or Edge.
        </p>
      )}
      {!offlineProbing && codecAvailable && codecAudioMode === 'wav-sidecar' && (
        <p className="text-xs text-amber-200/90">
          If this clip has audio, the export will save it as a separate WAV.
        </p>
      )}
      {!offlineProbing && codecAvailable && codecAudioMode === 'aac' && (
        <p className="text-xs text-amber-200/90" data-testid="offline-aac-timing-notice">{AAC_TIMING_NOTICE}</p>
      )}
      {!offlineProbing && codecAvailable && codecAudioMode === 'opus' && codecAudioNotice && (
        <p className="text-xs text-amber-200/90">{codecAudioNotice}</p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {canListen && (
            <button
              type="button"
              data-testid="easy-clip-listen"
              disabled={offlineExporting}
              style={{ minHeight: 44 }}
              onClick={handleToggleListen}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/20 bg-white/10 hover:bg-white/20 disabled:opacity-45 text-xs font-medium text-zinc-100 cursor-pointer"
            >
              {listening ? <Square className="w-3.5 h-3.5" aria-hidden="true" /> : <Play className="w-3.5 h-3.5" aria-hidden="true" />}
              {listening ? 'Stop' : 'Listen'}
            </button>
          )}
          {proAllowed && (
            <button
              type="button"
              data-testid="easy-clip-more"
              style={{ minHeight: 44 }}
              onClick={() => {
                stopListen(true);
                onMoreSettings();
              }}
              className="px-2 text-xs text-zinc-400 underline hover:text-zinc-200 cursor-pointer"
            >
              More settings
            </button>
          )}
        </div>
        {!offlineExporting && (
          <button
            type="button"
            data-testid="easy-clip-export"
            style={{ minHeight: 44 }}
            disabled={
              offlineProbing
              || captureBlocked
              || liveInputBlocked
              || !codecAvailable
              || ledgerBlocked
            }
            onClick={() => {
              stopListen(true);
              onExport(startMs);
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export clip
          </button>
        )}
      </div>
        </div>
        {getStillHost && (
          <figure
            className="flex flex-col items-center gap-1"
            style={{
              display: previewVisible ? 'flex' : 'none',
              width: 135,
              flexShrink: 0,
              margin: '0 auto',
            }}
          >
            <canvas
              ref={previewCanvasRef}
              data-testid="easy-clip-preview"
              width={270}
              height={480}
              style={{ width: 135, height: 240, borderRadius: 8, display: 'block', background: '#000' }}
            />
            <figcaption className="text-[11px] text-zinc-400 text-center">
              This is how your clip begins
            </figcaption>
          </figure>
        )}
      </div>
    </section>
  );
});

EasyClipPanel.displayName = 'EasyClipPanel';
