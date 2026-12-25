import React, { useEffect, useRef, useState } from 'react';
import type { CueListResult } from '../audio/cueList';
import { demoTrackMsForStep, type DemoTrackMap } from '../data/demoTrack';

const MAX_FILE_BYTES = 65_536;

export interface EasyCueListPanelProps {
  fromCues: boolean;
  readSongMap: () => DemoTrackMap | null;
  onReplaceSongParts: (map: DemoTrackMap | null, expectedMap?: DemoTrackMap) => boolean;
  onClose: () => void;
}

function formatMs(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const EasyCueListPanel: React.FC<EasyCueListPanelProps> = ({
  fromCues,
  readSongMap,
  onReplaceSongParts,
  onClose,
}) => {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [parsed, setParsed] = useState<CueListResult | null>(null);
  const [previewMap, setPreviewMap] = useState<DemoTrackMap | null>(null);
  const [sourceMap, setSourceMap] = useState<DemoTrackMap | null>(null);
  const [parseEpoch, setParseEpoch] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    const cur = readSongMap();
    setSourceMap(cur);
    if (!text.trim()) {
      setParsed(null);
      setPreviewMap(null);
      return;
    }
    void import('../audio/cueList')
      .then(({ readCueList, cueListToSongMap }) => {
        if (!alive) return;
        const result = readCueList(text);
        setParsed(result);
        const map = cur && result.cues.length > 0 ? cueListToSongMap(cur, result.cues) : null;
        setPreviewMap(map);
      })
      .catch(() => {
        if (alive) setError('Could not read that cue list.');
      });
    return () => {
      alive = false;
    };
  }, [text, parseEpoch]);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError("That's too long for a cue list.");
      return;
    }
    setError('');
    void file.text().then((content) => {
      setText(content);
    }).catch(() => {
      setError('Could not open that file.');
    });
  };

  const handleApply = () => {
    if (!previewMap || !sourceMap) {
      setError("That didn't fit your song. Use at most 24 lines, inside the song's length.");
      return;
    }
    const latest = readSongMap();
    if (latest !== sourceMap) {
      setPreviewMap(null);
      setParsed(null);
      setSourceMap(latest);
      setParseEpoch((n) => n + 1);
      setError('Your song changed, check the list again.');
      return;
    }
    setError('');
    if (onReplaceSongParts(previewMap, sourceMap)) {
      onClose();
    }
  };

  const handleReset = () => {
    setError('');
    if (onReplaceSongParts(null)) {
      onClose();
    }
  };

  const skippedPreview = parsed?.skipped.slice(0, 3) ?? [];

  return (
    <div className="easy-ai-panel" data-testid="easy-cue-panel">
      <p className="easy-ai-note">
        One line for each change: a time and a word. Works with intro, verse, build, drop, breakdown, finale and outro.
      </p>
      <textarea
        data-testid="easy-cue-text"
        className="easy-ai-textarea"
        aria-label="Cue list lines"
        rows={5}
        value={text}
        placeholder={'0:00 intro\n0:32 build\n1:04 drop'}
        onChange={(e) => {
          setError('');
          setText(e.target.value);
        }}
      />
      <div className="easy-my-row">
        <button
          type="button"
          className="easy-btn"
          style={{ minHeight: 40 }}
          onClick={() => fileRef.current?.click()}
        >
          Open a file
        </button>
        <input
          ref={fileRef}
          type="file"
          hidden
          data-testid="easy-cue-file"
          accept=".txt,.csv,.tsv"
          aria-label="Open a cue list file"
          onChange={handleFile}
        />
        <button
          type="button"
          data-testid="easy-cue-apply"
          className="easy-btn easy-btn--primary"
          style={{ minHeight: 40 }}
          disabled={!previewMap}
          onClick={handleApply}
        >
          Use this cue list
        </button>
      </div>

      {parsed?.message && (
        <p className="easy-my-error" role="alert">{parsed.message}</p>
      )}
      {error && (
        <p className="easy-my-error" role="alert">{error}</p>
      )}
      {text.trim() && parsed && !parsed.message && parsed.cues.length > 0 && !previewMap && (
        <p className="easy-my-error" role="alert">
          That didn&apos;t fit your song. Use at most 24 lines, inside the song&apos;s length.
        </p>
      )}

      {previewMap && (
        <ul className="easy-cue-preview" aria-label="Understood song changes" style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12 }}>
          {previewMap.timeline.sections.slice(0, 24).map((sec) => (
            <li key={sec.index}>
              {formatMs(demoTrackMsForStep(previewMap, sec.startStep))} · {sec.role}
            </li>
          ))}
        </ul>
      )}

      {parsed && parsed.skipped.length > 0 && (
        <div className="easy-ai-note" data-testid="easy-cue-skipped" style={{ marginTop: 6 }}>
          <p style={{ margin: 0 }}>{parsed.skipped.length} lines weren&apos;t understood:</p>
          {skippedPreview.map((s) => (
            <div key={`${s.line}-${s.text}`}>{`Line ${s.line}: ${s.text}`}</div>
          ))}
        </div>
      )}

      {fromCues && (
        <div className="easy-my-row" style={{ marginTop: 8 }}>
          <button
            type="button"
            data-testid="easy-cue-reset"
            className="easy-btn"
            style={{ minHeight: 40 }}
            onClick={handleReset}
          >
            Use StageForge&apos;s own parts
          </button>
        </div>
      )}
    </div>
  );
};

export default EasyCueListPanel;
