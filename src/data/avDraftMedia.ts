import { avMappingMediaNames } from './showFile';
import type { NativeStage } from './showFile';

type AvMediaKind = 'video' | 'image';
export interface AvDraftMediaFile { kind: AvMediaKind; file: File }
export interface AvMediaOption { kind: AvMediaKind; name: string }

/**
 * Designer-local overlay for clips picked while a design is still a draft. Nothing here touches the
 * live media bindings: files are handed to the app only for names the applied stage still references.
 */
export class AvDraftMedia {
  private readonly files = new Map<string, AvDraftMediaFile>();

  register(kind: AvMediaKind, file: File): void {
    this.files.set(kind + ':' + file.name, { kind, file });
  }

  /** Linked media plus draft picks; a draft pick replaces a linked entry of the same kind and name. */
  options(linked: readonly AvMediaOption[]): AvMediaOption[] {
    const merged = new Map(linked.map(entry => [entry.kind + ':' + entry.name, { kind: entry.kind, name: entry.name }]));
    for (const [key, { kind, file }] of this.files) merged.set(key, { kind, name: file.name });
    return [...merged.values()];
  }

  /** Draft files the applied stage references by mapping source, one per name/kind even if shared. */
  referenced(stage: NativeStage | undefined): AvDraftMediaFile[] {
    const names = avMappingMediaNames(stage);
    return [...this.files.values()].filter(entry => names.has(entry.file.name));
  }

  clear(): void { this.files.clear(); }
}
