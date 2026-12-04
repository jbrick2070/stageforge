export interface ShippedSprintItem {
  id: string;
  title: string;
  hot?: boolean;
}

export interface UpcomingSprintItem {
  id: string;
  title: string;
  status: string;
  tier?: 'qa' | 'headliner' | 'bonus';
}

export const XR_HEADLINER_TEASER = {
  badge: 'LDI HEADLINER · LIVE NOW',
  pill: 'ONE TAP · QUEST · VISION PRO · PHONE',
  title: 'Universal WebXR 360° VR Stage Walkthrough',
  summary:
    'Step onto the stage from four viewpoints in a synchronized 360° lighting and laser preview with physical DMX output locked off. Works on Quest, Vision Pro, phones, and OLED display glasses — online or offline.',
} as const;

export const SHIPPED_SPRINTS: ShippedSprintItem[] = [
  { id: 'V1', title: 'Concert-Grade Demo Show · Smooth Moving-Head Motion & Real-LD Looks', hot: true },
  { id: 'V2', title: 'Fast 2D→3D Stage & Truss Builder · Direct Drag, Auto-Place & Custom GLB', hot: true },
  { id: 'XR2', title: 'One-Tap 360° WebXR & Cinema Walkthrough · Offline Festival PWA', hot: true },
  { id: 'V4', title: 'Focused Build · Light · Walk in VR Studio with Collapsible Pro Tools & I/O', hot: true },
  { id: 'D5', title: 'Linked 2D/3D Plan, Top/Front/Side Ortho, Section Clip & Lux Overlay' },
  { id: 'P1–P6', title: 'Pro Tools & I/O · 16-Universe DMX/Art-Net/sACN, MVR/DXF & Rigging CoG' },
  { id: 'UX', title: '4-Step ? Help Guide · Live UI Resolution · APC40 Performance Desk' },
];

export const UPCOMING_SPRINTS: UpcomingSprintItem[] = [
  {
    id: 'V3',
    title: 'Walk Your Custom Stage in VR · One-Tap Handoff & Headset Look Switcher',
    status: 'NEXT',
    tier: 'headliner',
  },
  {
    id: 'V2b',
    title: '3D Viewport Transform Gizmo & Snap-to-Truss Handles',
    status: 'PLANNED',
    tier: 'bonus',
  },
  {
    id: 'D4b',
    title: 'Custom Fields, DXF/MVR Layers & Color Overlays',
    status: 'PLANNED',
    tier: 'bonus',
  },
  {
    id: 'E1',
    title: 'Declarative Equipment & Venue Packs',
    status: 'PLANNED',
    tier: 'bonus',
  },
];
