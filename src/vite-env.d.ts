/// <reference types="vite/client" />

interface DmxNetworkInterfaceBridge {
  name: string;
  address: string;
  netmask: string;
  broadcast: string | null;
  internal: boolean;
}

interface ArtNetDiscoveredNodeBridge {
  ip: string;
  port: number;
  shortName: string;
  longName: string;
  netSwitch: number;
  subSwitch: number;
  outputs: number[];
  mac: string;
  bindIp: string;
  bindIndex: number;
}

interface DmxAuthorityBridge {
  revision: string;
  generation: number;
}

interface ArtNetInputMappingBridge {
  portAddress: number;
  universe: number;
  sender?: string;
}

interface ArtNetInputConfigBridge {
  protocol?: 'sacn';
  binding: 'loopback' | 'all' | 'interface';
  address: string;
  mappings: ArtNetInputMappingBridge[];
}

interface ArtNetInputStatusBridge {
  authority: DmxAuthorityBridge;
  phase: 'starting' | 'listening' | 'stopping' | 'off';
  port: number | null;
  error: string | null;
  anchorMs: number;
}

interface ArtNetInputRowBridge extends ArtNetInputMappingBridge {
  state: 'awaiting' | 'active' | 'stale';
  ageMs: number | null;
  sampleAtMs: number | null;
  sampleSeq: number | null;
  received: number;
  lost: number;
  data: Uint8Array;
  slotSampleAtMs?: Float64Array;
  merge?: { priority: number | null; preview: boolean; winners: number; sources: number } | null;
}

interface ArtNetInputBatchBridge {
  authority: DmxAuthorityBridge;
  batchId: number;
  sentAtMs: number;
  rows: ArtNetInputRowBridge[];
  drops: { invalid: number; unselected: number; unmapped: number; sequence: number;
    sync?: number; perAddressPriority?: number; startCode?: number; capacity?: number };
}

interface PsnInputConfigBridge {
  address: string;
  port: number;
  multicast: boolean;
}

interface PsnInputStatusBridge {
  authority: DmxAuthorityBridge;
  phase: 'starting' | 'listening' | 'stopping' | 'off';
  port: number | null;
  error: string | null;
  anchorMs: number;
}

interface PsnInputBatchBridge {
  authority: DmxAuthorityBridge;
  batchId: number;
  sentAtMs: number;
  packets: { data: Uint8Array; receivedAtMs: number }[];
  droppedInvalid: number;
  droppedCapacity: number;
}

interface DmxStatusBridge {
  enabled: boolean;
  authority?: DmxAuthorityBridge;
  state: 'idle' | 'starting' | 'running' | 'stopping';
  protocol: 'sacn' | 'artnet' | null;
  iface: string | null;
  rateHz: number;
  measuredHz: number;
  packetsSent: number;
  degraded: boolean;
  lastError: string | null;
  lastStopReason?: string | null;
  lastStopOwnerId?: number | null;
  stopEventId?: number;
  cid: string;
  universes: [number, number] | null;
  nodes: ArtNetDiscoveredNodeBridge[];
}

type DmxControlCommandBridge =
  | { type: 'listInterfaces' }
  | { type: 'getStatus' }
  | { type: 'disable' }
  | { type: 'discover'; iface: string }
  | {
      type: 'enable';
      authority: DmxAuthorityBridge;
      config: {
        protocol: 'sacn' | 'artnet';
        iface: string;
        rateHz: number;
        sourceName?: string;
        sacn?: {
          mode: 'multicast' | 'unicast';
          universes: [number, number];
          priority: number;
          ttl: number;
          targets: string[];
        };
        artnet?: {
          base: number;
          targets: string[];
          broadcast: boolean;
        };
      };
    };

interface ShowControlConfigBridge {
  oscRxEnabled: boolean;
  oscPort: number;
  oscAllowAllInterfaces: boolean;
  oscTxEnabled: boolean;
  oscTxHost: string;
  oscTxPort: number;
  artnetTcRxEnabled: boolean;
  artnetTcTxEnabled: boolean;
  artnetTcTxHost: string;
}

interface ShowControlStatusBridge {
  active: boolean;
  oscRxListening: boolean;
  oscRxPort: number | null;
  oscRxAddress: string | null;
  oscTxEnabled: boolean;
  oscTxHost: string;
  oscTxPort: number;
  artnetTcRxListening: boolean;
  artnetTcRxPort: number | null;
  artnetTcTxEnabled: boolean;
  artnetTcTxHost: string;
  oscRxCount: number;
  oscDroppedCount: number;
  artnetTcRxCount: number;
  oscError: string | null;
  artnetTcError: string | null;
}

type ShowControlEventBridge =
  | {
      source: 'osc' | 'msc';
      kind: 'trigger';
      command: 'go' | 'back' | 'stop' | 'resume' | 'reset' | 'blackout' | 'master' | 'bump' | 'tempo_tap' | 'tempo_bpm' | 'tempo_half' | 'tempo_double' | 'audio_reactive' | 'audio_mapping_amount';
      cue?: { index?: number; ref?: string };
      bumpKey?: 'blinder' | 'strobe' | 'co2' | 'smoke' | 'laser' | 'motorDrop';
      mappingId?: string;
      value?: number;
      sender?: string;
      at: number;
    }
  | {
      source: 'artnetTC' | 'mtc';
      kind: 'timecode';
      ms: number;
      fps: 24 | 25 | 29.97 | 30;
      hours?: number;
      minutes?: number;
      seconds?: number;
      frames?: number;
      locate?: boolean;
      reverse?: boolean;
      at: number;
    };

type ShowControlSendBridge =
  | { kind: 'timecode'; ms: number; fps: 24 | 25 | 29.97 | 30 }
  | { kind: 'feedback'; cue?: string; timecode?: string; bpm?: number; clock?: 'master' | 'chase' | 'caller' };

type ShowControlCommandBridge =
  | { type: 'getStatus' }
  | { type: 'stop' }
  | { type: 'configure'; config: ShowControlConfigBridge }
  | { type: 'send'; payload: ShowControlSendBridge };

interface AiBridgeStatusBridge {
  enabled: boolean;
  state: 'off' | 'starting' | 'on' | 'stopping';
  generation: number;
  port: number | null;
  url: string | null;
  token: string | null;
  activeSessions: number;
  activeToolCalls: number;
  lastError: string | null;
}

interface AiBridgeRequestBridge {
  requestId: string;
  bridgeGeneration: number;
  deadlineMs: number;
  tool: string;
  arguments: Record<string, unknown>;
}

interface AiBridgeReplyBridge {
  requestId: string;
  bridgeGeneration: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

type AiBridgeControlCommandBridge =
  | { type: 'getStatus' }
  | { type: 'disable' }
  | { type: 'enable'; config?: { port?: number } }
  | { type: 'quiesced'; generation: number };

type OutputClaimCommandBridge = {
  type: 'claim' | 'release';
  kind: 'armed' | 'serial';
  authority: DmxAuthorityBridge;
};

interface OutputClaimResultBridge {
  ok: boolean;
  reason: string | null;
}

interface DesktopRecentFileBridge {
  id: string;
  displayName: string;
  title: string;
  kind: string;
  updatedAt: number;
}

interface DesktopOpenMetaBridge {
  openToken: string;
  displayName: string;
  kind: string;
  canDirectSave: boolean;
  saveFormat: 'sfshow' | 'bundle' | 'show' | 'loose-show' | null;
  documentRevision: number;
  discardConfirmed?: boolean;
}

interface DesktopDocumentStateBridge {
  hasFile: boolean;
  docGeneration?: string | null;
  hasPendingOpen?: boolean;
  displayName: string | null;
  canDirectSave: boolean;
  saveFormat: 'sfshow' | 'bundle' | 'show' | 'loose-show' | null;
  recent: DesktopRecentFileBridge[];
}

interface DesktopSaveResultBridge {
  saved: boolean;
  cancelled?: boolean;
  stale?: boolean;
  docGeneration?: string | null;
  displayName?: string;
  canDirectSave?: boolean;
  saveFormat?: 'sfshow' | 'bundle' | 'show' | 'loose-show' | null;
}

type DesktopDocumentActionBridge =
  | { type: 'getState' }
  | { type: 'openDialog' }
  | { type: 'openMvrDialog' }
  | { type: 'openRecent'; recentId: string }
  | { type: 'clearRecent' }
  | { type: 'markUntitled' }
  | {
      type: 'ackOpen';
      openToken: string;
      ok: boolean;
      title?: string;
      restrictDirectSave?: boolean;
      resolvedSaveFormat?: 'sfshow' | 'bundle' | 'show' | 'loose-show';
    }
  | {
      type: 'saveCurrent' | 'saveAs';
      format: 'sfshow' | 'bundle' | 'show' | 'loose-show';
      suggestedName: string;
      documentRevision: number;
      title?: string;
      expectedDocGeneration?: string | null;
      bytes?: Uint8Array;
      text?: string;
    };

type DesktopDiagnosticsCommandBridge =
  | { type: 'copyReport' }
  | { type: 'checkUpdates' }
  | {
      type: 'updateRendererSnapshot';
      snapshot: {
        qualityPreset: string;
        effectiveQualityPreset: string;
        renderTier: string;
        gpuTimerStatus: string;
        gpuMs: number | null;
        cinematic?: {
          active: boolean;
          depthFxActive: boolean;
          contactAoActive: boolean;
          heroShadowsActive: boolean;
          fxObjectCount: number;
          estimatedRtBytes: number;
          passTimingsMs: {
            opaqueMs: number | null;
            depthAoMs: number | null;
            fxMs: number | null;
            shadowsMs: number | null;
            postMs: number | null;
            source: 'gpu' | 'cpu' | 'none';
          };
        } | null;
      };
    };

interface Window {
  stageforgeReactProbe?: {
    unmountApp(): void;
    mountApp(): void;
    webXrPageLatch(): unknown;
  };
  stageforgeDesktop?: {
    setRigExportState(hasExtendedPatch: boolean): void;
    setDmxEligibility(command: { authority: DmxAuthorityBridge; eligible: boolean }): Promise<boolean>;
    onDmxAuthorityRevoked(listener: (authority: DmxAuthorityBridge, reason: string) => void): () => void;
    onRigCommand(listener: (command: 'open' | 'openBundle' | 'openMvr' | 'openViewer' | 'newShow' | 'save' | 'sfshow' | 'export' | 'show' | 'bundle' | 'dxf' | 'glb' | 'csv' | 'mvr', source?: string | Uint8Array, meta?: DesktopOpenMetaBridge) => void): () => void;
    sendDmxFrame(universe: 1 | 2, data: Uint8Array, authority: DmxAuthorityBridge): boolean;
    sendDmxHeartbeat(authority: DmxAuthorityBridge): boolean;
    dmxControl(command: { type: 'listInterfaces' }): Promise<DmxNetworkInterfaceBridge[]>;
    dmxControl(command: { type: 'getStatus' }): Promise<DmxStatusBridge>;
    dmxControl(command: { type: 'disable' }): Promise<DmxStatusBridge>;
    dmxControl(command: { type: 'discover'; iface: string }): Promise<{ nodes: ArtNetDiscoveredNodeBridge[]; warning: string | null }>;
    dmxControl(command: Extract<DmxControlCommandBridge, { type: 'enable' }>): Promise<DmxStatusBridge>;
    dmxControl(command: DmxControlCommandBridge): Promise<unknown>;
    onDmxStatus(listener: (status: DmxStatusBridge) => void): () => void;
    artNetInput(command: { type: 'listInterfaces' }): Promise<Pick<DmxNetworkInterfaceBridge, 'name' | 'address'>[]>;
    artNetInput(command: { type: 'start'; authority: DmxAuthorityBridge; config: ArtNetInputConfigBridge }): Promise<ArtNetInputStatusBridge>;
    artNetInput(command: { type: 'stop' | 'document'; authority: DmxAuthorityBridge }): Promise<boolean>;
    onArtNetInputStatus(listener: (status: ArtNetInputStatusBridge) => void): () => void;
    onArtNetInputBatch(listener: (batch: ArtNetInputBatchBridge) => void): () => void;
    ackArtNetInput(ack: Pick<ArtNetInputBatchBridge, 'authority' | 'batchId'>): boolean;
    psnInput(command: { type: 'listInterfaces' }): Promise<Pick<DmxNetworkInterfaceBridge, 'name' | 'address'>[]>;
    psnInput(command: { type: 'start'; authority: DmxAuthorityBridge; config: PsnInputConfigBridge }): Promise<PsnInputStatusBridge>;
    psnInput(command: { type: 'stop' | 'document'; authority: DmxAuthorityBridge }): Promise<boolean>;
    onPsnInputStatus(listener: (status: PsnInputStatusBridge) => void): () => void;
    onPsnInputBatch(listener: (batch: PsnInputBatchBridge) => void): () => void;
    ackPsnInput(ack: Pick<PsnInputBatchBridge, 'authority' | 'batchId'>): boolean;
    mvrXchange(command: { type: 'listInterfaces' }): Promise<import('./interchange/mvr/useMvrXchange').MvrXchangeInterface[]>;
    mvrXchange(command: { type: 'start'; authority: DmxAuthorityBridge; config: import('./interchange/mvr/useMvrXchange').MvrXchangeConfig }): Promise<import('./interchange/mvr/useMvrXchange').MvrXchangeStatus>;
    mvrXchange(command: import('./interchange/mvr/useMvrXchange').MvrXchangeCommand): Promise<unknown>;
    onMvrXchangeEvent(listener: (event: import('./interchange/mvr/useMvrXchange').MvrXchangeEvent) => void): () => void;
    showControl(command: { type: 'getStatus' }): Promise<ShowControlStatusBridge>;
    showControl(command: { type: 'stop' }): Promise<ShowControlStatusBridge>;
    showControl(command: { type: 'configure'; config: ShowControlConfigBridge }): Promise<ShowControlStatusBridge>;
    showControl(command: { type: 'send'; payload: ShowControlSendBridge }): Promise<boolean>;
    showControl(command: ShowControlCommandBridge): Promise<unknown>;
    onShowControlEvent(listener: (event: ShowControlEventBridge) => void): () => void;
    onShowControlStatus(listener: (status: ShowControlStatusBridge) => void): () => void;
    setViewerMode(active: boolean): Promise<{ viewer: boolean }>;
    aiBridgeControl(command: { type: 'getStatus' }): Promise<AiBridgeStatusBridge>;
    aiBridgeControl(command: { type: 'disable' }): Promise<AiBridgeStatusBridge>;
    aiBridgeControl(command: { type: 'enable'; config?: { port?: number } }): Promise<AiBridgeStatusBridge>;
    aiBridgeControl(command: { type: 'quiesced'; generation: number }): Promise<{ ok: boolean }>;
    aiBridgeControl(command: AiBridgeControlCommandBridge): Promise<unknown>;
    onAiBridgeStatus(listener: (status: AiBridgeStatusBridge) => void): () => void;
    onAiBridgeRequest(listener: (request: AiBridgeRequestBridge) => void): () => void;
    replyAiBridgeRequest(reply: AiBridgeReplyBridge): Promise<boolean>;
    outputClaim(command: OutputClaimCommandBridge): Promise<OutputClaimResultBridge>;
    setDocumentDirty(dirty: boolean, revision: number): void;
    onSaveDownloadDone(listener: (result: { id?: number; filename: string; state: 'completed' | 'cancelled' | 'interrupted' }) => void): () => void;
    documentAction(command: { type: 'getState' }): Promise<DesktopDocumentStateBridge>;
    documentAction(command: Extract<DesktopDocumentActionBridge, { type: 'saveCurrent' | 'saveAs' }>): Promise<DesktopSaveResultBridge>;
    documentAction(command: DesktopDocumentActionBridge): Promise<unknown>;
    onRecentFiles(listener: (recent: DesktopRecentFileBridge[]) => void): () => void;
    desktopDiagnostics(command: { type: 'copyReport' }): Promise<{ ok: boolean; report: string }>;
    desktopDiagnostics(command: DesktopDiagnosticsCommandBridge): Promise<unknown>;
    exportStream(command: {
      type: 'open';
      extension: 'mp4' | 'webm' | 'wav';
      suggestedName: string;
      title?: string;
      testTargetPath?: string;
    }): Promise<{ canceled: true } | { canceled: false; handleId: string; displayName: string }>;
    exportStream(command: {
      type: 'writeAt';
      handleId: string;
      offset: number;
      chunk: Uint8Array;
    }): Promise<{ ok: true; bytesWritten: number }>;
    exportStream(command: {
      type: 'finalize';
      handleId: string;
    }): Promise<{ ok: true; displayName: string; totalBytes: number }>;
    exportStream(command: {
      type: 'abort';
      handleId: string;
    }): Promise<{ ok: true }>;
    saveEditorFile(command: {
      kind: 'png' | 'controller-preset';
      /** Must end in `.png` or `.stageforge-controller.json`; sanitized by the main process. */
      suggestedName: string;
      bytes: Uint8Array;
    }): Promise<{ canceled: true } | { canceled: false; displayName: string; totalBytes: number }>;
    aiHelperFind(): Promise<Array<{ id: 'claude'; label: string }>>;
    aiHelperRun(
      toolId: 'claude',
      prompt: string,
    ): Promise<{ ok: true; text: string } | { ok: false; error: string }>;
    aiHelperCancel(): Promise<boolean>;
  };
}
