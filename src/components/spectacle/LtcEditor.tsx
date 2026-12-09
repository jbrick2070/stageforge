import React from 'react';
import type { SpectacleUi } from './spectacleUi';
import type { AudioLtcConfig } from '../../types/spectacleTypes';

/**
 * Wave F5 lazy show-level Audio LTC configuration editor (`f5-ltc` slot in `SpectacleBuilderPanel`).
 *
 * Edits persisted `show.audioLtc` (`source`, `channel`, `frameRate`, `latencyCompensationMs`) as ONE undoable
 * document edit. Strictly pure UI: zero transmit imports, zero device APIs, zero new CSS utilities. Live Audio
 * LTC RX arming is session-only in Show Control (OFF by default, never persisted, never monitored to speakers).
 */

const LTC_RATES: readonly AudioLtcConfig['frameRate'][] = [24, 25, 29.97, 30];

export interface LtcEditorProps {
  ui: SpectacleUi;
  audioLtc: AudioLtcConfig | undefined;
  onChange: (label: string, next: AudioLtcConfig | undefined) => void;
}

const DEFAULT_LTC: AudioLtcConfig = {
  source: 'program-audio-channel',
  channel: 1,
  frameRate: 30,
  latencyCompensationMs: 0,
};

export default function LtcEditor({ ui: C, audioLtc, onChange }: LtcEditorProps) {
  const cfg = audioLtc ?? DEFAULT_LTC;
  const setField = <K extends keyof AudioLtcConfig>(label: string, key: K, value: AudioLtcConfig[K]) => {
    onChange(label, { ...cfg, [key]: value });
  };

  return (
    <div className="flex flex-col gap-1" data-testid="f5-ltc-editor">
      <div className={C.row}>
        <button
          type="button"
          className={audioLtc ? C.btnOn : C.btn}
          data-testid="f5-ltc-toggle-config"
          onClick={() => onChange(audioLtc ? 'Audio LTC config cleared' : 'Audio LTC config enabled', audioLtc ? undefined : { ...DEFAULT_LTC })}
        >
          {audioLtc ? 'Disable show Audio LTC' : 'Configure show Audio LTC'}
        </button>
        <span className={C.dim}>
          {audioLtc
            ? `${audioLtc.source === 'program-audio-channel' ? 'Program audio ch' : 'External input ch'} ${audioLtc.channel} · ${audioLtc.frameRate === 29.97 ? '29.97 DF' : `${audioLtc.frameRate} fps`}`
            : 'Not configured on this show (offline export uses standard media clock).'}
        </span>
      </div>

      {audioLtc && (
        <div className={C.row}>
          <label className={C.label}>
            <span className={C.dim}>Source</span>
            <select
              aria-label="Show Audio LTC source"
              data-testid="f5-ltc-source"
              className={C.select}
              value={audioLtc.source}
              onChange={(e) => setField('Audio LTC source changed', 'source', e.currentTarget.value as AudioLtcConfig['source'])}
            >
              <option value="program-audio-channel">Program audio channel (offline + live)</option>
              <option value="external-input">External audio input (live only)</option>
            </select>
          </label>
          <label className={C.label}>
            <span className={C.dim}>Ch (0–31)</span>
            <input
              key={audioLtc.channel}
              type="number"
              min={0}
              max={31}
              step={1}
              defaultValue={audioLtc.channel}
              aria-label="Show Audio LTC channel"
              data-testid="f5-ltc-channel"
              className={C.num}
              onBlur={(e) => {
                const n = Math.max(0, Math.min(31, Math.floor(Number(e.currentTarget.value))));
                if (Number.isFinite(n) && n !== audioLtc.channel) setField('Audio LTC channel changed', 'channel', n);
              }}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            />
          </label>
          <label className={C.label}>
            <span className={C.dim}>Rate</span>
            <select
              aria-label="Show Audio LTC frame rate"
              data-testid="f5-ltc-rate"
              className={C.select}
              value={audioLtc.frameRate}
              onChange={(e) => setField('Audio LTC frame rate changed', 'frameRate', Number(e.currentTarget.value) as AudioLtcConfig['frameRate'])}
            >
              {LTC_RATES.map((r) => (
                <option key={r} value={r}>{r === 29.97 ? '29.97 DF' : `${r} fps`}</option>
              ))}
            </select>
          </label>
          <label className={C.label}>
            <span className={C.dim}>Latency ms</span>
            <input
              key={audioLtc.latencyCompensationMs ?? 0}
              type="number"
              min={-1000}
              max={1000}
              step={1}
              defaultValue={audioLtc.latencyCompensationMs ?? 0}
              aria-label="Show Audio LTC latency compensation"
              data-testid="f5-ltc-latency"
              className={C.num}
              onBlur={(e) => {
                const n = Math.max(-1000, Math.min(1000, Math.round(Number(e.currentTarget.value))));
                if (Number.isFinite(n) && n !== (audioLtc.latencyCompensationMs ?? 0)) {
                  setField('Audio LTC latency changed', 'latencyCompensationMs', n);
                }
              }}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            />
          </label>
        </div>
      )}
      <div className={C.dim}>
        Receive-only SMPTE 12M LTC. Program-audio LTC channels are stripped from FFT analysis and exported audio mixes. Arm live LTC RX in Show Control (session-only, OFF by default).
      </div>
    </div>
  );
}
