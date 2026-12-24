import { useLayoutEffect, useMemo, type RefObject } from 'react';
import { BufferAttribute, BufferGeometry, Color, Points, PointsMaterial } from 'three';
import { linkedSelectionObjects } from '../data/linkedSelection';
import type { NativeStage } from '../data/showFile';
import type { LayerView, LayerViewAction } from '../data/stageOrganization';
import { LayerViewControls } from './LayerViewControls';
import { buildStageOverlay } from '../data/stageOverlay';
import type { StageEngine } from '../engine/StageEngine';
import type { RigConfig } from '../types/show';
import { StageOverlayControls, type StageOverlayControlProps } from './StageOverlayControls';

export function ViewportStageOverlay({ rig, stage, view, onView, readOnly, mode, onMode, engineRef, showMarkers }: StageOverlayControlProps & {
  rig: RigConfig;
  stage?: NativeStage;
  view: LayerView;
  onView: LayerViewAction;
  readOnly: boolean;
  engineRef: RefObject<StageEngine | null>;
  showMarkers: boolean;
}) {
  const overlay = useMemo(() => mode === 'off' ? undefined : buildStageOverlay(
    linkedSelectionObjects(rig, stage, view), stage?.organization, mode, rig, stage,
  ), [rig, stage, view, mode]);

  useLayoutEffect(() => {
    const engine = engineRef.current;
    const markers = overlay?.markers;
    if (!showMarkers || !engine || !markers?.length) return;
    const positions = new Float32Array(markers.length * 3);
    const colors = new Float32Array(positions.length);
    const color = new Color();
    markers.forEach(({ position, color: hex }, index) => {
      const offset = index * 3;
      positions.set([position.x, position.y, position.z], offset);
      color.set(hex).toArray(colors, offset);
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute('color', new BufferAttribute(colors, 3));
    const material = new PointsMaterial({
      vertexColors: true, size: 7, sizeAttenuation: false, depthTest: false, depthWrite: false,
      transparent: true, toneMapped: false, fog: false,
    });
    const points = new Points(geometry, material);
    points.matrixAutoUpdate = false;
    points.renderOrder = 20;
    return engine.mountStageOverlay(points);
  }, [engineRef, overlay, showMarkers]);

  return <>
    <StageOverlayControls organization={stage?.organization} mode={mode} onMode={onMode} legend={overlay?.legend} />
    <LayerViewControls organization={stage?.organization} view={view} onView={onView} readOnly={readOnly} flat />
  </>;
}
