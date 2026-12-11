import { Download } from 'lucide-react';
import type { RigLoadPosition, RigLoadsReport } from '../data/rigLoads';

interface RigCenterOfGravitySummaryProps {
  loads: RigLoadsReport;
  print?: boolean;
  onExport?: () => void;
}

function formatWorldPoint(point: RigLoadPosition | null): string {
  if (!point) return 'Unavailable';
  return `${point.x.toFixed(2)}, ${point.y.toFixed(2)}, ${point.z.toFixed(2)}`;
}

export function RigCenterOfGravitySummary({ loads, print, onExport }: RigCenterOfGravitySummaryProps) {
  const rigCenter = loads.centerOfGravity;
  const rows = [
    { scope: 'rig', id: undefined, label: 'Overall rig', center: rigCenter },
    ...loads.pods.map((pod) => ({
      scope: 'pod', id: pod.podId, label: pod.podName, center: pod.centerOfGravity,
    })),
  ];

  return (
    <section
      data-testid="center-of-gravity-report"
      aria-label="Center of gravity"
      className={print ? undefined : 'space-y-2 rounded-xl border border-white/10 bg-black/30 p-3 text-xs text-zinc-200'}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-sm text-white">Center of gravity</h3>
        {onExport && (
          <button
            type="button"
            onClick={onExport}
            className="gear-touch-control inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/50 px-3 py-1.5 text-xs font-semibold text-cyan-100 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export point loads CSV
          </button>
        )}
      </div>
      <p className="text-zinc-400">World coordinates in metres. +X stage right, +Y up, +Z downstage.</p>
      {rigCenter.coverage !== 'complete' && (
        <div
          role="note"
          data-testid="center-of-gravity-warning"
          className={print ? 'print-shortages mt-2' : 'rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-amber-100'}
        >
          <strong>{rigCenter.coverage === 'incomplete' ? 'Incomplete mass coverage.' : 'Estimated mass coverage.'}</strong>{' '}
          <span>The coordinates and totals reflect modeled mass. {rigCenter.unknownReasons.join(' ')}</span>
        </div>
      )}
      <div className={print ? undefined : 'overflow-x-auto'}>
        <table className={print ? undefined : 'w-full text-left'} aria-label="Modeled centers of gravity">
          <thead className="text-zinc-400">
            <tr>
              <th scope="col" className="pr-3 pb-1 font-medium">Load</th>
              <th scope="col" className="pr-3 pb-1 font-medium">Suspended X, Y, Z (m)</th>
              <th scope="col" className="pr-3 pb-1 font-medium">Roof X, Y, Z (m)</th>
              <th scope="col" className="pb-1 font-medium">Coverage</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ scope, id, label, center }) => (
              <tr
                key={scope === 'rig' ? scope : `pod-${id}`}
                data-cog-scope={scope}
                data-cog-pod-id={id}
                data-cog-x={center.suspendedCentroid?.x}
                data-cog-y={center.suspendedCentroid?.y}
                data-cog-z={center.suspendedCentroid?.z}
                data-cog-coverage={center.coverage}
                className="border-t border-white/10"
              >
                <th scope="row" className="print-wrap py-1.5 pr-3 font-semibold [overflow-wrap:anywhere]">{label}</th>
                <td className="py-1.5 pr-3 font-mono-tech whitespace-nowrap">{formatWorldPoint(center.suspendedCentroid)}</td>
                <td className="py-1.5 pr-3 font-mono-tech whitespace-nowrap">{formatWorldPoint(center.roofCentroid)}</td>
                <td className={`py-1.5 capitalize ${center.coverage === 'complete' ? 'text-zinc-200' : 'text-amber-200'}`}>
                  {center.coverage}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
