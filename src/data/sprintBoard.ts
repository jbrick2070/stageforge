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
  badge: 'LDI HEADLINER · COMING NEXT',
  pill: 'ONE TAP · NO CONTROLLERS REQUIRED',
  title: 'Universal WebXR 360° Custom VR Show',
  summary:
    'Step directly inside a synchronized 360° lighting and laser show from Quest, Apple Vision Pro, Android XR, PCVR, or OLED display glasses — comfort-safe manual viewpoints, permanent physical-DMX interlock, and offline PWA mode right behind it.',
} as const;

export const SHIPPED_SPRINTS: ShippedSprintItem[] = [
  { id: 'P1–P6', title: '16 DMX Universes · Art-Net 4 / sACN RX · Imported GDTF Playback' },
  { id: 'D1–D3', title: 'Per-Unit 3D Placement, Unified Undo & 512-Slot Graphical DMX Patch Editor' },
  { id: 'D4a', title: 'Durable Layers, Classes & Local Visibility/Lock (Show v20)' },
  { id: 'D5', title: 'NEW · Linked 2D/3D Plan, Top/Front/Side Ortho & Section Clip Views', hot: true },
  { id: 'A6', title: '3D/2D Rigging Center-of-Gravity & Point Loads CSV' },
  { id: 'V2', title: 'Portable Digest-Verified Asset Bundles (Offline v2)' },
  { id: 'E2–E3', title: 'MVR-xchange TCP Review & PosiStageNet Live 3D Stage Tracking' },
  { id: 'UX', title: '4-Step ? Help Guide · Live UI Resolution · APC40 / VR Preview' },
];

export const UPCOMING_SPRINTS: UpcomingSprintItem[] = [
  {
    id: 'QA',
    title: 'Deep QA & Cross-Card Hardening · Automated Multi-Tier Safety Verification',
    status: 'UNDERWAY',
    tier: 'qa',
  },
  {
    id: 'XR2',
    title: 'LDI Headliner · One-Tap 360° WebXR VR Show (Quest / Vision Pro / XR Glasses)',
    status: 'HEADLINER',
    tier: 'headliner',
  },
  {
    id: 'XR2-PWA',
    title: 'LDI Headliner · Offline Installable WebXR Festival Mode',
    status: 'HEADLINER',
    tier: 'headliner',
  },
  {
    id: 'D4b',
    title: 'Custom Fields, DXF/MVR Layers & Color Overlays',
    status: 'IN GATE',
  },
  {
    id: 'D7',
    title: 'Bonus Round · Photometric Lux & Beam-Throw Analysis',
    status: 'BONUS',
    tier: 'bonus',
  },
  {
    id: 'E1',
    title: 'Bonus Round · Declarative Equipment Packs',
    status: 'BONUS',
    tier: 'bonus',
  },
  {
    id: 'A1',
    title: 'Bonus Round · Pitched LED Walls & 3D Pose Propagation',
    status: 'BONUS',
    tier: 'bonus',
  },
  {
    id: 'V4',
    title: 'Bonus Round · Venue Shell & Occupied Seating Surfaces',
    status: 'BONUS',
    tier: 'bonus',
  },
];
