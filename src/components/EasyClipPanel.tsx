import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Download, Play, Share2, Square } from 'lucide-react';

export interface EasyClipSongState {
  readonly ms: number;
  readonly playing: boolean;
  readonly file: File | null;
}

export interface EasyClipPanelHandle {
  readonly stopListen: (pauseAudio?: boolean) => void;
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
}

export const EasyClipShareButton: React.FC<EasyClipShareButtonProps> = ({ blob, filename, mimeType }) => {
  const shareFile = useMemo(() => {
    if (!blob) return null;
    try {
      return new File([blob], filename || 'stageforge-clip.mp4', { type: mimeType || blob.type || 'video/mp4' });
    } catch {
      return null;
    }
  }, [blob, filename, mimeType]);

  const canShare = useMemo(() => {
    if (!shareFile || typeof navigator === 'undefined') return false;
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
    try {
      return navigator.canShare({ files: [shareFile] });
    } catch {
      return false;
    }
  }, [shareFile]);

  if (!shareFile || !canShare) return null;

  return (
    <button
      type="button"
      data-testid="easy-clip-share"
      onClick={() => {
        void navigator.share({ files: [shareFile] }).catch((err) => {
          if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') return;
        });
      }}
      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/20 bg-white/10 hover:bg-white/20 text-xs font-medium text-zinc-100 cursor-pointer shrink-0"
      style={{ minHeight: 44 }}
    >
      <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
      Share clip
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
  readonly codecAvailable: boolean;
  readonly codecAudioAvailable: boolean;
  readonly ledgerBlocked: boolean;
  readonly captureBlocked: boolean;
  readonly liveInputBlocked: boolean;
  readonly outputsLive: boolean;
  readonly proAllowed: boolean;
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
  codecAvailable,
  codecAudioAvailable,
  ledgerBlocked,
  captureBlocked,
  liveInputBlocked,
  outputsLive,
  proAllowed,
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
  const pollTimerRef = useRef<number | null>(null);
  const startedByListenRef = useRef(false);
  const sawPlayingRef = useRef(false);
  const listenStartedAtRef = useRef(0);
  const prevMsRef = useRef(0);
  const listenEndMsRef = useRef(0);
  const activeListenRef = useRef(false);

  const seekRef = useRef(onPreviewSeek);
  seekRef.current = onPreviewSeek;
  const playRef = useRef(onPreviewPlay);
  playRef.current = onPreviewPlay;
  const songStateRef = useRef(getSongState);
  songStateRef.current = getSongState;
  const outputsLiveRef = useRef(outputsLive);
  outputsLiveRef.current = outputsLive;
  const onListeningChangeRef = useRef(onListeningChange);
  onListeningChangeRef.current = onListeningChange;
  const onSongMovedRef = useRef(onSongMoved);
  onSongMovedRef.current = onSongMoved;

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

  useImperativeHandle(ref, () => ({ stopListen }), [stopListen]);

  useEffect(() => {
    if (outputsLive || !onPreviewSeek || !onPreviewPlay || !getSongState) {
      stopListen(true);
    }
  }, [outputsLive, onPreviewSeek, onPreviewPlay, getSongState, stopListen]);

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
                if (listening) stopListen(true);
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
                if (listening) stopListen(true);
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
              if (listening) stopListen(true);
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
                if (listening) stopListen(true);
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

      {!offlineProbing && !codecAvailable && (
        <p className="rounded-lg bg-amber-950/50 border border-amber-500/40 px-3 py-2 text-xs text-amber-200">
          This browser can&apos;t make a clip. Try Chrome or Edge.
        </p>
      )}
      {!offlineProbing && codecAvailable && !codecAudioAvailable && (
        <p className="text-xs text-amber-200/90">
          This browser makes the clip without sound.
        </p>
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
    </section>
  );
});

EasyClipPanel.displayName = 'EasyClipPanel';
