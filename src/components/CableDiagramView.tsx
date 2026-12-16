import React from 'react';
import type { CableDiagramEdge, CableDomainDiagram } from '../data/cableDiagrams';

interface CableDiagramViewProps {
  diagram: CableDomainDiagram;
  monochrome?: boolean;
  forceTable?: boolean;
}

function clampText(raw: string, maxChars: number): string {
  const chars = [...raw];
  if (chars.length <= maxChars) return raw;
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join('')}…`;
}

function edgePalette(edge: CableDiagramEdge, monochrome: boolean): { color: string; dash?: string; width: number } {
  if (monochrome) {
    if (edge.status === 'ERROR') return { color: '#000000', dash: '6 3', width: 2.2 };
    if (edge.isValidRing) return { color: '#222222', dash: '4 3', width: 1.8 };
    if (edge.status === 'WARN') return { color: '#333333', dash: '2 2', width: 1.8 };
    return { color: '#111111', width: 1.5 };
  }
  if (edge.status === 'ERROR') return { color: '#fb7185', dash: '6 3', width: 2.2 };
  if (edge.isValidRing) return { color: '#34d399', dash: '5 3', width: 2.0 };
  if (edge.status === 'WARN') return { color: '#fbbf24', dash: '3 2', width: 1.8 };
  return { color: '#38bdf8', width: 1.6 };
}

/**
 * Pure React renderer for one G3 Cable Domain Diagram (graph SVG or structured text/table fallback).
 * Uses native React JSX with zero dangerouslySetInnerHTML and zero new Tailwind utility classes.
 */
export const CableDiagramView: React.FC<CableDiagramViewProps> = ({
  diagram,
  monochrome = false,
  forceTable = false,
}) => {
  const showTable = forceTable || diagram.mode === 'dense-fallback';
  if (showTable) {
    return (
      <div
        data-cable-diagram-domain={diagram.domain}
        data-cable-diagram-mode="dense-fallback"
        data-dense-fallback="true"
        className={monochrome ? undefined : 'space-y-2'}
      >
        {diagram.denseReason && (
          <p className={monochrome ? 'print-disclaimer' : 'rounded-lg border border-amber-400/35 bg-amber-950/25 px-3 py-1.5 text-[11px] text-amber-100/90'}>
            {diagram.denseReason}
          </p>
        )}
        <div className={monochrome ? undefined : 'overflow-x-auto'}>
          <table className={monochrome ? undefined : 'inventory-table w-full text-left border-collapse text-xs'}>
            <caption className={monochrome ? undefined : 'text-left font-mono-tech text-[11px] text-zinc-400 pb-1.5'}>
              {diagram.title} — Adjacency Fallback ({diagram.nodeCount} nodes · {diagram.edgeCount} runs)
            </caption>
            <thead>
              <tr className={monochrome ? undefined : 'border-b border-white/15 font-mono-tech text-[10px] uppercase text-zinc-400'}>
                <th scope="col" className={monochrome ? undefined : 'py-1.5 pr-3'}>#</th>
                <th scope="col" className={monochrome ? undefined : 'py-1.5 pr-3'}>Cable / Label</th>
                <th scope="col" className={monochrome ? undefined : 'py-1.5 pr-3'}>From Target · Port</th>
                <th scope="col" className={monochrome ? undefined : 'py-1.5 pr-3'}>To Target · Port</th>
                <th scope="col" className={monochrome ? undefined : 'py-1.5 pr-3'}>Pull</th>
                <th scope="col" className={monochrome ? undefined : 'py-1.5'}>Status / Topology</th>
              </tr>
            </thead>
            <tbody className={monochrome ? undefined : 'divide-y divide-white/10'}>
              {diagram.edges.map((edge) => (
                <tr
                  key={edge.runId}
                  data-cable-edge={edge.runId}
                  data-from-target={edge.fromTarget}
                  data-from-port={edge.fromPort}
                  data-to-target={edge.toTarget}
                  data-to-port={edge.toPort}
                  data-cycle-edge={edge.isCycleEdge ? 'true' : undefined}
                  className={monochrome ? undefined : 'hover:bg-white/5'}
                >
                  <td className={monochrome ? undefined : 'py-1.5 pr-3 font-mono-tech text-zinc-400'}>{edge.rowNumber}</td>
                  <td className={monochrome ? 'print-wrap' : 'py-1.5 pr-3 text-white font-medium'}>
                    {edge.cableNumber || edge.label || `#${edge.rowNumber}`}
                  </td>
                  <td className={monochrome ? 'print-wrap' : 'py-1.5 pr-3 text-zinc-200'}>
                    {edge.fromTarget}
                    {edge.fromPort ? ` · ${edge.fromPort}` : ''}
                  </td>
                  <td className={monochrome ? 'print-wrap' : 'py-1.5 pr-3 text-zinc-200'}>
                    {edge.toTarget}
                    {edge.toPort ? ` · ${edge.toPort}` : ''}
                  </td>
                  <td className={monochrome ? undefined : 'py-1.5 pr-3 font-mono-tech text-zinc-300'}>
                    {edge.stockPullLabel}
                  </td>
                  <td className={monochrome ? 'print-wrap' : 'py-1.5 font-mono-tech text-zinc-300'}>
                    {edge.status}
                    {edge.isValidRing ? ' · RING' : edge.isCycleEdge ? ' · CYCLE' : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  const bg = monochrome ? '#ffffff' : '#09090b';
  const fg = monochrome ? '#000000' : '#f4f4f5';
  const muted = monochrome ? '#444444' : '#a1a1aa';
  const cardFill = monochrome ? '#f8f8f8' : '#18181b';
  const cardStroke = monochrome ? '#111111' : '#3f3f46';
  const dangerStroke = monochrome ? '#000000' : '#fb7185';
  const pillFill = monochrome ? '#ffffff' : '#09090b';
  const pillStroke = monochrome ? '#555555' : '#27272a';
  const suffix = `${diagram.domain}-${monochrome ? 'print' : 'screen'}`;
  const arrowId = `sf-cd-arrow-${suffix}`;
  const arrowErrId = `sf-cd-arrow-err-${suffix}`;
  const arrowRingId = `sf-cd-arrow-ring-${suffix}`;

  return (
    <div className={monochrome ? undefined : 'overflow-x-auto rounded-lg border border-white/10 bg-black/50 p-2'}>
      <svg
        viewBox={`0 0 ${diagram.viewBoxWidth} ${diagram.viewBoxHeight}`}
        style={{ width: '100%', height: 'auto', maxWidth: monochrome ? '100%' : `${diagram.viewBoxWidth}px`, display: 'block' }}
        role="img"
        aria-label={`${diagram.title} cable diagram`}
        data-cable-diagram-domain={diagram.domain}
        data-cable-diagram-mode={diagram.mode}
      >
        <defs>
          <marker id={arrowId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill={monochrome ? '#111111' : '#38bdf8'} />
          </marker>
          <marker id={arrowErrId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill={monochrome ? '#000000' : '#fb7185'} />
          </marker>
          <marker id={arrowRingId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill={monochrome ? '#222222' : '#34d399'} />
          </marker>
        </defs>
        <rect x={0} y={0} width={diagram.viewBoxWidth} height={diagram.viewBoxHeight} fill={bg} />
        <text x={20} y={26} fill={fg} fontFamily="Inter, system-ui, sans-serif" fontSize={14} fontWeight={700}>
          {diagram.title}
        </text>
        <text x={20} y={42} fill={muted} fontFamily="ui-monospace, Consolas, monospace" fontSize={10}>
          {diagram.nodeCount} nodes · {diagram.edgeCount} runs
          {diagram.cycleEdgeCount > 0 ? ` · ${diagram.cycleEdgeCount} cyclic link(s)` : ''}
        </text>

        {diagram.edges.map((edge) => {
          const st = edgePalette(edge, monochrome);
          const marker =
            edge.status === 'ERROR'
              ? `url(#${arrowErrId})`
              : edge.isValidRing
                ? `url(#${arrowRingId})`
                : `url(#${arrowId})`;
          const shortEdge = clampText(edge.edgeLabel, 32);
          const pillW = Math.max(64, Math.min(210, shortEdge.length * 6.1 + 14));
          const pillH = 16;
          return (
            <g
              key={edge.runId}
              data-cable-edge={edge.runId}
              data-from-target={edge.fromTarget}
              data-from-port={edge.fromPort}
              data-to-target={edge.toTarget}
              data-to-port={edge.toPort}
              data-cycle-edge={edge.isCycleEdge ? 'true' : undefined}
            >
              <title>
                {`${edge.edgeLabel}: ${edge.fromTarget}${edge.fromPort ? ` (${edge.fromPort})` : ''} → ${edge.toTarget}${edge.toPort ? ` (${edge.toPort})` : ''}`}
              </title>
              <path
                d={edge.pathD}
                fill="none"
                stroke={st.color}
                strokeWidth={st.width}
                strokeDasharray={st.dash}
                markerEnd={marker}
              />
              <rect
                x={edge.labelX - pillW / 2}
                y={edge.labelY - pillH / 2}
                width={pillW}
                height={pillH}
                rx={4}
                fill={pillFill}
                stroke={pillStroke}
                strokeWidth={0.9}
              />
              <text
                x={edge.labelX}
                y={edge.labelY + 3.5}
                textAnchor="middle"
                fill={st.color}
                fontFamily="ui-monospace, Consolas, monospace"
                fontSize={9}
              >
                {shortEdge}
              </text>
            </g>
          );
        })}

        {diagram.nodes.map((node) => {
          const shownPorts = node.ports.slice(0, 4);
          const extraPorts = node.ports.length - shownPorts.length;
          return (
            <g key={node.id} data-cable-node={node.id} data-node-label={node.label}>
              <title>{`${node.label}${node.ports.length ? ` · Ports: ${node.ports.join(', ')}` : ''}`}</title>
              <rect
                x={node.x}
                y={node.y}
                width={node.width}
                height={node.height}
                rx={6}
                fill={cardFill}
                stroke={node.isDangling ? dangerStroke : cardStroke}
                strokeWidth={node.isDangling ? 1.8 : 1.2}
                strokeDasharray={node.isDangling || node.isOpenPlaceholder ? '4 3' : undefined}
              />
              <text x={node.x + 10} y={node.y + 18} fill={fg} fontFamily="Inter, system-ui, sans-serif" fontSize={11} fontWeight={700}>
                {clampText(node.label, 24)}
              </text>
              {shownPorts.map((port, pIdx) => (
                <text
                  key={`${node.id}-${port}-${pIdx}`}
                  x={node.x + 10}
                  y={node.y + 34 + pIdx * 13}
                  fill={muted}
                  fontFamily="ui-monospace, Consolas, monospace"
                  fontSize={9}
                >
                  • {clampText(port, 25)}
                </text>
              ))}
              {extraPorts > 0 && (
                <text
                  x={node.x + 10}
                  y={node.y + 34 + shownPorts.length * 13}
                  fill={muted}
                  fontFamily="ui-monospace, Consolas, monospace"
                  fontSize={8.5}
                >
                  +{extraPorts} more port{extraPorts === 1 ? '' : 's'}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};
