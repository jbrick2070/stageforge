import { useState } from 'react';
import { buildReportText, reportSummary, type VisitData } from './xrVisitReport';

export { createVisitRecorder } from './xrVisitReport';

/** The block under the Enter button after a headset visit. Loaded only when needed. Nothing is sent or saved. */
export function VisitReport({ data }: { data: VisitData }) {
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const text = buildReportText(data);
  const copy = () => {
    const clip = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    new Promise<void>((resolve) => resolve(clip!.writeText(text))).then(
      () => setNote('Copied.'),
      () => { setOpen(true); setNote('Copy did not work. Select the text under Details.'); },
    );
  };
  return (
    <section className="xr-visit" aria-labelledby="xr-visit-title" data-testid="xr-visit-report">
      <h2 id="xr-visit-title">Your last visit</h2>
      <ul>{reportSummary(data).map((line) => <li key={line}>{line}</li>)}</ul>
      <button type="button" className="xr-secondary" onClick={copy}>Copy report</button>
      <p className="xr-visit-note">Nothing is sent. Copy it if you want to share it.</p>
      <p className="xr-visit-note" role="status">{note}</p>
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Details</summary>
        <pre data-testid="xr-visit-text">{text}</pre>
      </details>
    </section>
  );
}
