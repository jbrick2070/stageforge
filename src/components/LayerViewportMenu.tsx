import { useState, type ReactNode } from 'react';

export function LayerViewportMenu({ children, active }: {
  active: boolean;
  children: ReactNode;
}) {
  // Let a closed menu keep rendering active markers, without loading the overlay on startup.
  const [open, setOpen] = useState(false);
  return (
    <details className="relative max-[700px]:static" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="transport-btn cursor-pointer list-none">Layers</summary>
      <div className="audio-popover right-0 left-auto max-h-[60vh] w-64 overflow-auto p-2 max-[700px]:right-2">
        {(open || active) && children}
      </div>
    </details>
  );
}
