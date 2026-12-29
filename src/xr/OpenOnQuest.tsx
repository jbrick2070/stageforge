import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import qrcode from 'qrcode-generator';
import { questBuildUrl, questOpenLink, questQrMatchesPage, questShowUrl } from './questShowUrl';
import './openOnQuest.css';

export function qrPath(text: string): { size: number; d: string } {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const size = count + 8;
  const parts: string[] = [];
  for (let y = 0; y < count; y++) {
    let x = 0;
    while (x < count) {
      if (!qr.isDark(y, x)) {
        x++;
        continue;
      }
      let run = 1;
      while (x + run < count && qr.isDark(y, x + run)) run++;
      parts.push(`M${x + 4} ${y + 4}h${run}v1h-${run}z`);
      x += run;
    }
  }
  return { size, d: parts.join('') };
}

export default function OpenOnQuest({
  showId,
  actIndex,
  buildEncoded,
}: {
  showId: string;
  actIndex: number;
  buildEncoded?: string | null;
}): ReactElement | null {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const hasBuildProp = buildEncoded !== undefined && buildEncoded !== null && buildEncoded !== '';
  const cleanBuild = hasBuildProp && /^[A-Za-z0-9_-]+$/.test(buildEncoded) ? buildEncoded : null;
  const invalidBuild = hasBuildProp && !cleanBuild;
  const showUrl = invalidBuild
    ? ''
    : cleanBuild
      ? questBuildUrl(location, cleanBuild)
      : questShowUrl(location, showId, actIndex);
  // The desktop app does not open outside addresses from here, so it only gets the copy button and the code.
  const inApp = location.protocol === 'stageforge:';
  const showQr = !invalidBuild && questQrMatchesPage(location) && (!cleanBuild || showUrl.length <= 900);
  const qr = useMemo(() => {
    if (!showQr) return null;
    try {
      return qrPath(showUrl);
    } catch {
      return null;
    }
  }, [showQr, showUrl]);
  if (invalidBuild) return null;
  const destLabel = cleanBuild
    ? 'Opens: your stage'
    : showId === 'detroit-concert'
      ? `Opens: Detroit · Act ${Math.max(1, Math.min(7, actIndex + 1))}`
      : 'Opens: Signal Tower';

  async function copy() {
    try {
      if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(showUrl);
      setManual(false);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setManual(true);
    }
  }

  return (
    <section className="xr-quest" aria-labelledby="xr-quest-title" data-testid="xr-open-on-quest">
      <h2 id="xr-quest-title">Have a Meta Quest?</h2>
      <div className="xr-quest-row">
        {!inApp && (
          <a className="xr-secondary" href={questOpenLink(showUrl)} target="_blank" rel="noopener noreferrer" data-testid="xr-quest-link">
            Open on my Quest
          </a>
        )}
        <button type="button" className="xr-secondary" data-testid="xr-quest-copy" aria-live="polite" onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy link'}
        </button>
      </div>
      {!inApp && <p className="xr-quest-note">You need to be signed in to Meta in this browser.</p>}
      {manual && (
        <input
          className="xr-quest-url"
          readOnly
          value={showUrl}
          aria-label="Show address"
          data-testid="xr-quest-url"
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
      {showQr && qr && (
        <div className="xr-quest-qr">
          <svg
            role="img"
            aria-label="QR code that opens the show"
            width={qr.size * 4}
            height={qr.size * 4}
            viewBox={`0 0 ${qr.size} ${qr.size}`}
            data-testid="xr-quest-qr"
            data-url={showUrl}
          >
            <rect width={qr.size} height={qr.size} fill="#fff" />
            <path d={qr.d} fill="#000" />
          </svg>
          <p data-testid="xr-quest-qr-dest">{destLabel}</p>
          <p>Or scan this with your phone to open the show there</p>
        </div>
      )}
    </section>
  );
}
