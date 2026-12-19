export type DocumentReplacementKind =
  | 'open-file'
  | 'open-example'
  | 'drop-file'
  | 'new-show'
  | 'restore-local-design'
  | 'restore-session'
  | 'restore-take'
  | 'desktop-open'
  | 'auto-restore-design';

export interface DocumentReplacementSnapshot {
  readonly canEdit: boolean;
  readonly viewerMode: boolean;
  readonly designerOpen: boolean;
  readonly recordingActive: boolean;
  readonly fileDirty: boolean;
  readonly dirtyRevision: number;
  readonly docEpoch: number;
  readonly sessionEpoch: number;
}

export interface DocumentReplacementConsent {
  readonly kind: DocumentReplacementKind;
  readonly request: number;
  readonly approvedDirtyRevision: number;
  readonly startDocEpoch: number;
  readonly startSessionEpoch: number;
  readonly label?: string;
}

export type BeginReplacementResult =
  | { readonly ok: true; readonly consent: DocumentReplacementConsent }
  | {
      readonly ok: false;
      readonly reason: 'not-editable' | 'designer-open' | 'recording-active' | 'declined';
      readonly message?: string;
    };

export type RevalidateReplacementResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'superseded' | 'designer-open' | 'recording-active' | 'revision-changed' | 'declined';
      readonly message?: string;
    };

export function formatReplacementDiscardPrompt(kind: DocumentReplacementKind, label?: string): string {
  const cleanLabel = label?.trim();
  switch (kind) {
    case 'new-show':
      return 'Discard unsaved changes and start a new show?';
    case 'restore-session':
      return 'Discard current unsaved changes and restore the recovered session?';
    case 'restore-take':
      return 'Discard current unsaved changes and restore the recovered take?';
    case 'open-example':
      return cleanLabel
        ? `Open "${cleanLabel}" and discard unsaved changes?`
        : 'Open this example show and discard unsaved changes?';
    default:
      return cleanLabel
        ? `Open "${cleanLabel}" and discard unsaved changes?`
        : 'Open this file and discard unsaved changes?';
  }
}

export function formatStaleReplacementToast(kind: DocumentReplacementKind): string | undefined {
  switch (kind) {
    case 'new-show':
      return 'New show cancelled because the current show changed while loading.';
    case 'restore-take':
      return 'Take restore cancelled because the current show changed while loading.';
    case 'restore-local-design':
      return 'Local design restore cancelled because the current show changed while loading.';
    case 'restore-session':
      return 'Session restore cancelled because the current show changed while loading.';
    case 'auto-restore-design':
      return 'Saved local design loaded — restore it in Show files.';
    default:
      return 'File open cancelled because the current show changed while loading.';
  }
}

export function beginDocumentReplacement(options: {
  readonly kind: DocumentReplacementKind;
  readonly snapshot: DocumentReplacementSnapshot;
  readonly allocateRequest: () => number;
  readonly confirm: (message: string) => boolean;
  readonly label?: string;
  readonly preconfirmed?: boolean;
  readonly customConfirm?: () => boolean;
}): BeginReplacementResult {
  const { kind, snapshot } = options;
  if (!snapshot.canEdit || snapshot.viewerMode) {
    return { ok: false, reason: 'not-editable' };
  }
  if (snapshot.designerOpen) {
    const message =
      kind === 'new-show'
        ? 'Apply or cancel the open stage plan before starting a new show.'
        : kind === 'restore-local-design' || kind === 'restore-session' || kind === 'restore-take' || kind === 'drop-file'
          ? undefined
          : 'Close the stage plan before opening a file.';
    return { ok: false, reason: 'designer-open', ...(message ? { message } : {}) };
  }
  if (snapshot.recordingActive) {
    const message =
      kind === 'new-show'
        ? 'Stop recording before starting a new show.'
        : kind === 'restore-session' || kind === 'restore-take' || kind === 'drop-file'
          ? undefined
          : 'Stop recording before replacing the current show.';
    return { ok: false, reason: 'recording-active', ...(message ? { message } : {}) };
  }
  if (options.customConfirm) {
    if (!options.customConfirm()) {
      return { ok: false, reason: 'declined' };
    }
  } else if (snapshot.fileDirty && !options.preconfirmed) {
    if (!options.confirm(formatReplacementDiscardPrompt(kind, options.label))) {
      return { ok: false, reason: 'declined' };
    }
  }
  return {
    ok: true,
    consent: {
      kind,
      request: options.allocateRequest(),
      approvedDirtyRevision: snapshot.dirtyRevision,
      startDocEpoch: snapshot.docEpoch,
      startSessionEpoch: snapshot.sessionEpoch,
      ...(options.label ? { label: options.label } : {}),
    },
  };
}

export function revalidateDocumentReplacement(
  consent: DocumentReplacementConsent,
  snapshot: DocumentReplacementSnapshot,
  currentOpenRequest: number,
): RevalidateReplacementResult {
  if (
    !snapshot.canEdit
    || snapshot.viewerMode
    || consent.startSessionEpoch !== snapshot.sessionEpoch
    || consent.request !== currentOpenRequest
  ) {
    return { ok: false, reason: 'superseded' };
  }
  if (snapshot.designerOpen) {
    const message =
      consent.kind === 'new-show' || consent.kind === 'restore-local-design' || consent.kind === 'restore-session' || consent.kind === 'restore-take'
        ? undefined
        : 'Close the stage plan before opening a file.';
    return { ok: false, reason: 'designer-open', ...(message ? { message } : {}) };
  }
  if (snapshot.recordingActive) {
    const message =
      consent.kind === 'new-show' || consent.kind === 'restore-local-design' || consent.kind === 'restore-session' || consent.kind === 'restore-take'
        ? undefined
        : 'Stop recording before replacing the current show.';
    return { ok: false, reason: 'recording-active', ...(message ? { message } : {}) };
  }
  if (
    snapshot.dirtyRevision !== consent.approvedDirtyRevision
    || snapshot.docEpoch !== consent.startDocEpoch
  ) {
    const message = formatStaleReplacementToast(consent.kind);
    return { ok: false, reason: 'revision-changed', ...(message ? { message } : {}) };
  }
  return { ok: true };
}

export function reconfirmTwoStepReplacement(
  consent: DocumentReplacementConsent,
  snapshot: DocumentReplacementSnapshot,
  currentOpenRequest: number,
  confirm: (message: string) => boolean,
  supersededMessage = 'This import was superseded by a newer file open.',
): RevalidateReplacementResult {
  if (!snapshot.canEdit || snapshot.viewerMode || consent.startSessionEpoch !== snapshot.sessionEpoch) {
    return { ok: false, reason: 'superseded' };
  }
  if (consent.request !== currentOpenRequest || snapshot.docEpoch !== consent.startDocEpoch) {
    return { ok: false, reason: 'superseded', message: supersededMessage };
  }
  if (snapshot.designerOpen) {
    return { ok: false, reason: 'designer-open', message: 'Close the stage plan before opening a file.' };
  }
  if (snapshot.recordingActive) {
    return { ok: false, reason: 'recording-active', message: 'Stop recording before replacing the current show.' };
  }
  if (snapshot.dirtyRevision !== consent.approvedDirtyRevision && snapshot.fileDirty) {
    if (!confirm(formatReplacementDiscardPrompt(consent.kind, consent.label))) {
      return { ok: false, reason: 'declined', message: 'Import cancelled to preserve unsaved changes.' };
    }
  }
  return { ok: true };
}

export type ShowSaveArchiveFormat = 'sfshow' | 'bundle' | 'show' | 'loose-show';

export interface WebSaveWritableStream {
  write(data: Uint8Array | Blob | string): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void>;
}

export interface WebSaveFileHandle {
  readonly name?: string;
  createWritable(): Promise<WebSaveWritableStream>;
  isSameEntry?(other: unknown): Promise<boolean>;
}

export interface WebSavePickerWindow {
  readonly stageforgeDesktop?: unknown;
  readonly navigator?: { readonly webdriver?: boolean };
  readonly showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: readonly {
      description: string;
      accept: Readonly<Record<string, readonly string[]>>;
    }[];
  }) => Promise<WebSaveFileHandle>;
}

export function stageArchiveExtension(format: ShowSaveArchiveFormat): string {
  switch (format) {
    case 'sfshow':
      return 'sfshow';
    case 'bundle':
      return 'stageforge.zip';
    case 'loose-show':
      return 'stageforge.loose.json';
    case 'show':
      return 'stageforge.show.json';
  }
}

export function stageArchiveSuggestedName(rigName: string, format: ShowSaveArchiveFormat): string {
  const stem = rigName
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return `${stem || 'stage'}.${stageArchiveExtension(format)}`;
}

/**
 * Use the File System Access API (`showSaveFilePicker`) for real acknowledged disk commits on
 * supporting web browsers while keeping Electron on its native bridge and keeping WebDriver's
 * unmocked `[native code]` OS dialog on the `<a download>` fallback.
 */
export function canAcknowledgeWebFilePicker(win: WebSavePickerWindow | undefined): boolean {
  if (!win || win.stageforgeDesktop) return false;
  const picker = win.showSaveFilePicker;
  if (typeof picker !== 'function') return false;
  if (win.navigator?.webdriver) {
    let source = '';
    try {
      source = Function.prototype.toString.call(picker);
    } catch {
      return false;
    }
    if (/\[native code\]/.test(source)) return false;
  }
  return true;
}

export type WebSavePickerOutcome =
  | { readonly mode: 'picked'; readonly handle: WebSaveFileHandle }
  | { readonly mode: 'cancelled' }
  | { readonly mode: 'fallback-download' };

export async function openWebSavePicker(
  win: WebSavePickerWindow | undefined,
  rigName: string,
  format: ShowSaveArchiveFormat,
): Promise<WebSavePickerOutcome> {
  if (!canAcknowledgeWebFilePicker(win) || !win?.showSaveFilePicker) {
    return { mode: 'fallback-download' };
  }
  const suggestedName = stageArchiveSuggestedName(rigName, format);
  const types =
    format === 'sfshow'
      ? [{ description: 'StageForge Show (.sfshow)', accept: { 'application/octet-stream': ['.sfshow'] } }]
      : format === 'bundle'
        ? [{ description: 'StageForge Show Bundle (.zip)', accept: { 'application/zip': ['.zip'] } }]
        : [{ description: 'StageForge Show JSON (.json)', accept: { 'application/json': ['.json'] } }];
  try {
    const handle = await win.showSaveFilePicker({ suggestedName, types });
    return { mode: 'picked', handle };
  } catch (err) {
    const name = (err as { name?: string } | null)?.name;
    if (name === 'AbortError') return { mode: 'cancelled' };
    if (name === 'SecurityError' || name === 'NotAllowedError') {
      return { mode: 'fallback-download' };
    }
    throw err;
  }
}
