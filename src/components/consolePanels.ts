import React from 'react';
import { createSpectaclePanelEngine } from '../engine/spectaclePanelEngine';
import type { SpectacleAppHost } from '../types/spectacleTypes';
import { CameraTrackPanel, type CameraTrackPanelProps } from './CameraTrackPanel';
import SpectacleBuilder from './spectacle/SpectacleBuilderPanel';

/**
 * Lazy console authoring panels. Both tabs share ONE lazy chunk and ONE startup `React.lazy` (keeps the Wave F
 * startup delta gate): the default export renders the Spectacle builder when given `spectacle`, else the Camera
 * Track panel. `SpectacleBuilderPanel` additionally lazy-loads its authoring API (`spectacleEdit`) on open.
 */
export { CameraTrackPanel };

/**
 * Boundary adapter (`FL1`): App's engine ref stops HERE. The Spectacle builder only receives the narrow frozen
 * facade (`getSpectacleMaster`, `setSpectacleMaster`, `getSpectacleStats`, `setTransformGizmo`, `getSpectacleMarkerAt`).
 */
export function SpectacleBuilderPanel({ host }: { host: SpectacleAppHost }) {
  const engineRef = host.engine;
  const engine = React.useMemo(() => createSpectaclePanelEngine(engineRef), [engineRef]);
  return React.createElement(SpectacleBuilder, { host: { ...host, engine } });
}

export default function ConsolePanel(props: CameraTrackPanelProps | { spectacle: SpectacleAppHost }) {
  return 'spectacle' in props
    ? React.createElement(SpectacleBuilderPanel, { host: props.spectacle })
    : React.createElement(CameraTrackPanel, props);
}
