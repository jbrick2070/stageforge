import { LUX_ASSUMPTIONS, LUX_LEGEND_STOPS, luxColorForCell } from '../data/luxOverlay';
import type { LuxOverlaySummary } from '../engine/luxOverlayView';
import { useLive, type LiveStore } from '../state/liveTelemetry';
import './LuxOverlayLegend.css';

interface LuxOverlayLegendProps {
  store: LiveStore<LuxOverlaySummary | null>;
  phone: boolean;
  cell: { lux: number; unknownLumensHits: number } | null;
}

function swatch([r, g, b, a]: readonly [number, number, number, number]): string {
  return `rgba(${r}, ${g}, ${b}, ${a / 255})`;
}

const luxRamp = `linear-gradient(to right, ${LUX_LEGEND_STOPS.map(({ fraction, color }) => (
  `${swatch(color)} ${fraction * 100}%`
)).join(', ')})`;
const dark = luxColorForCell({ lux: 0, unknownLumensHits: 0 }, 1);
const unknown = luxColorForCell({ lux: 0, unknownLumensHits: 1 }, 1);
const unknownHatch = swatch(unknown.hatch ?? unknown.color);
const unknownStripes = `repeating-linear-gradient(135deg, ${swatch(unknown.color)} 0 3px, ${unknownHatch} 3px 5px)`;
const luxNumber = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
const shortLuxNumber = new Intl.NumberFormat(undefined, { notation: 'compact', maximumSignificantDigits: 3 });

function formatLux(value: number): string {
  if (value >= 10_000) return shortLuxNumber.format(value);
  if (value > 0 && value < 0.01) return '<0.01';
  return luxNumber.format(value);
}

export function LuxOverlayLegend({ store, phone, cell }: LuxOverlayLegendProps) {
  const summary = useLive(store);
  const grid = summary?.grid;
  const scale = summary?.scaleMaxLux ?? 0;

  return (
    <aside className="lux-overlay-legend" aria-label="Lux overlay legend" data-testid="lux-overlay-legend">
      <div className="lux-legend-heading">
        <h2>Illuminance <span>(lx)</span></h2>
        {phone && <span className="lux-legend-cap">Phone cap active</span>}
      </div>
      <div>
        <div className="lux-legend-ramp" style={{ background: luxRamp }} aria-hidden="true" />
        <div className="lux-legend-scale" aria-label="Illuminance scale in lux">
          {LUX_LEGEND_STOPS.map(({ fraction }) => <span key={fraction}>{formatLux(scale * fraction)}</span>)}
        </div>
      </div>
      <div className="lux-legend-states">
        <span><i style={{ background: swatch(dark.color) }} aria-hidden="true" />Out of beam (0 lx)</span>
        <span><i style={{ background: unknownStripes }} aria-hidden="true" />Unknown lumens</span>
        {!cell && <span className="lux-legend-cell">Select a cell</span>}
      </div>
      <div className="lux-legend-metrics">
        <span data-testid="lux-overlay-resolution">{grid ? `${grid.cellSizeM.toFixed(2)} m · ${grid.cellCount.toLocaleString()} cells` : 'Sampling receiver grid…'}</span>
        {summary && <span>Peak {formatLux(summary.maxLux)} lx · Mean lit {formatLux(summary.meanLitLux)} lx</span>}
      </div>
      {summary && (
        <p>Moving heads · {summary.characterizedFixtures} characterized · {summary.unknownLumensFixtures} unknown</p>
      )}
      {cell && (
        <p className="lux-legend-cell" data-testid="lux-overlay-cell">
          Cell snapshot · {formatLux(cell.lux)} lx characterized · {cell.unknownLumensHits} unknown-lumen {cell.unknownLumensHits === 1 ? 'fixture' : 'fixtures'}
        </p>
      )}
      <p className="lux-legend-assumptions">
        {LUX_ASSUMPTIONS} (platforms, flat LED walls, scenic boxes, risers and marquees).
      </p>
    </aside>
  );
}
