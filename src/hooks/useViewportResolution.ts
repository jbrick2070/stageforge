import { useEffect, useState } from 'react';

export interface ViewportResolution {
  width: number;
  height: number;
  dpr: number;
  renderWidth: number;
  renderHeight: number;
}

function readViewportResolution(): ViewportResolution {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 800, dpr: 1, renderWidth: 1280, renderHeight: 800 };
  }
  const width = Math.max(1, Math.round(window.innerWidth));
  const height = Math.max(1, Math.round(window.innerHeight));
  const rawDpr = Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
    ? window.devicePixelRatio
    : 1;
  const dpr = Math.round(rawDpr * 100) / 100;
  return {
    width,
    height,
    dpr,
    renderWidth: Math.round(width * dpr),
    renderHeight: Math.round(height * dpr),
  };
}

export function formatDprLabel(dpr: number): string {
  return `${dpr.toFixed(dpr % 1 === 0 ? 0 : dpr * 10 % 1 === 0 ? 1 : 2)}x`;
}

export function useViewportResolution(): ViewportResolution {
  const [res, setRes] = useState<ViewportResolution>(readViewportResolution);

  useEffect(() => {
    const sync = () => {
      const next = readViewportResolution();
      setRes((prev) =>
        prev.width === next.width && prev.height === next.height && prev.dpr === next.dpr ? prev : next,
      );
    };
    window.addEventListener('resize', sync);
    window.visualViewport?.addEventListener('resize', sync);
    return () => {
      window.removeEventListener('resize', sync);
      window.visualViewport?.removeEventListener('resize', sync);
    };
  }, []);

  return res;
}
