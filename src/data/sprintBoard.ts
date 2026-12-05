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
    'Walk Signal Tower or your own custom stage from four viewpoints in a synchronized 360° lighting preview with physical DMX output locked off. Works on Quest, Vision Pro, phones, and OLED display glasses.',
} as const;

export const SHIPPED_SPRINTS: ShippedSprintItem[] = [
  { id: 'V1', title: 'Concert-Grade Demo Show · Smooth Moving-Head Motion & Real-LD Looks', hot: true },
  { id: 'V2', title: 'Fast 2D→3D Stage & Truss Builder · Direct Drag, Auto-Place & Custom GLB', hot: true },
  { id: 'V3', title: 'Walk Your Custom Stage in VR · One-Tap Handoff & Headset Look Switcher', hot: true },
  { id: 'V4', title: 'Focused Build · Light · Walk in VR Studio with Collapsible Pro Tools & I/O', hot: true },
  { id: 'V2b', title: '3D Viewport Transform Gizmo (G Move / R Rotate) & Lean XR Startup Diet', hot: true },
  { id: 'XR2', title: 'One-Tap 360° WebXR & Cinema Walkthrough · Offline Festival PWA' },
  { id: 'D5', title: 'Linked 2D/3D Plan, Top/Front/Side Ortho, Section Clip & Lux Overlay' },
  { id: 'P1–P6', title: 'Pro Tools & I/O · 16-Universe DMX/Art-Net/sACN, MVR/DXF & Rigging CoG' },
];

export const UPCOMING_SPRINTS: UpcomingSprintItem[] = [
  {
    id: 'XR3',
    title: 'Headset-True Walkthrough Polish · Quest & Vision Pro Hardware Pass',
    status: 'NEXT',
    tier: 'headliner',
  },
  {
    id: 'V2c',
    title: '3D Transform Gizmos for Truss Pods, Spans & Stage Props',
    status: 'PLANNED',
    tier: 'bonus',
  },
];
