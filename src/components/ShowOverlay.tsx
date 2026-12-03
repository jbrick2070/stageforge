import { useEffect, useRef, useState } from 'react';
import { Gamepad2 } from 'lucide-react';
import { useLive, type LiveStore } from '../state/liveTelemetry';
import type { ControllerConnection, ControllerFamily } from '../input/useShowGamepad';
import type { AudioMetrics } from '../types/show';

interface Props {
  audioStore: LiveStore<AudioMetrics>;
  controller: ControllerConnection;
  cinema: boolean;
  showControllerGuide?: boolean;
}

// Labels follow standard Gamepad API positions 0–10.
const buttonNames = {
  Xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'L3'],
  PlayStation: ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Create / Share', 'Options', 'L3'],
  Switch: ['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', '−', '+', 'L-stick press'],
};
const playStationFaceNames = ['Cross', 'Circle', 'Square', 'Triangle'];
const preferenceKey = 'stageforge.controllerButtonNames';

function savedFamily(): ControllerFamily {
  try {
    const saved = localStorage.getItem(preferenceKey);
    if (saved === 'PlayStation' || saved === 'Switch') return saved;
  } catch {
    // The guide still works when storage is unavailable.
  }
  return 'Xbox';
}

function isAppleMobile() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

export function ShowOverlay({ audioStore, controller, cinema, showControllerGuide = true }: Props) {
  const [preferredFamily, setPreferredFamily] = useState(savedFamily);
  const family = controller.family ?? preferredFamily;
  const names = buttonNames[family];
  const face = (index: number) => family === 'PlayStation'
    ? <span role="img" aria-label={playStationFaceNames[index]}>{names[index]}</span>
    : names[index];
  const demo = useLive(audioStore).demo;
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (menu.current?.open && e.target instanceof Node && !menu.current.contains(e.target)) menu.current.open = false;
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && menu.current?.open) {
        menu.current.open = false;
        menu.current.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, []);
  return <div className="stage-show-hud">
    {demo && <div className="demo-progress" data-section={demo.sectionId} data-section-index={demo.sectionIndex} data-bar={demo.bar + 1} data-finished={demo.finished} data-before-downbeat={demo.beforeDownbeat ? 'true' : undefined}>
      <div><strong>{demo.beforeDownbeat ? 'Count-in' : demo.finished ? 'Show complete' : demo.label}</strong>
        <span>Bar {demo.bar + 1} / {demo.totalBars}</span></div>
      <progress aria-label="Demo performance" value={demo.step} max={demo.totalSteps} />
    </div>}
    {!cinema && showControllerGuide && <details ref={menu} className="controller-guide">
      <summary aria-label="Game controller guide" title="Game controller guide" data-connected={controller.status === 'connected'}>
        <Gamepad2 size={16} /> <span>Controller</span>
      </summary>
      <div className="controller-card">
        <strong>Game controller</strong>
        <p>{controller.status === 'connected' ? `Connected: ${family} controller` :
          controller.status === 'unsupported' ? 'Controller input is unavailable in this browser.' :
          <>Works with Xbox, PlayStation, Switch Pro and most Bluetooth controllers. Pair it or plug it in,
            then press any button with this page open.
            {isAppleMobile() && ' On iPhone and iPad, pair it in Settings → Bluetooth.'}</>}</p>
        {controller.status !== 'connected' && <label className="controller-names">
          Button names
          <select value={preferredFamily} onChange={event => {
            const next = event.currentTarget.value as ControllerFamily;
            setPreferredFamily(next);
            try {
              localStorage.setItem(preferenceKey, next);
            } catch {
              // Keep the selection for this page even when storage is unavailable.
            }
          }}>
            {Object.keys(buttonNames).map(name => <option key={name}>{name}</option>)}
          </select>
        </label>}
        <dl>
          <dt>{face(0)}</dt><dd>Play / pause</dd>
          <dt>D-pad ← / →</dt><dd>Previous / next cue</dd>
          <dt>D-pad ↑ / ↓</dt><dd>Master dimmer ±5%</dd>
          <dt>{names[4]} / {names[5]}</dt><dd>Previous / next camera</dd>
          <dt>Right stick</dt><dd>Orbit camera</dd>
          <dt>{face(1)} / {face(2)} / {face(3)}</dt><dd>Hold blinders / laser / CO₂</dd>
          <dt>{names[6]} / {names[7]}</dt><dd>Hold smoke / strobe</dd>
          <dt>{names[10]} (hold)</dt><dd>Toggle Beat sync</dd>
          <dt>{names[8]} / {names[9]}</dt><dd>Auto-LD / cinema</dd>
        </dl>
      </div>
    </details>}
  </div>;
}
