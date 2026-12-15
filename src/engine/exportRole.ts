import { Camera, Light, Line, Mesh, Points, Sprite, type Object3D } from 'three';

export type ExportRole = 'stage' | 'audience' | 'performer' | 'preview';

export function withExportRole<T extends Object3D>(object: T, role: ExportRole): T {
  object.userData.exportRole = role;
  return object;
}

export function exportRoleOf(object: Object3D): ExportRole | undefined {
  const role = object.userData.exportRole;
  return role === 'stage' || role === 'audience' || role === 'performer' || role === 'preview' ? role : undefined;
}

export function requiresExportRole(object: Object3D): boolean {
  return object instanceof Mesh || object instanceof Line || object instanceof Points || object instanceof Sprite ||
    object instanceof Light || object instanceof Camera;
}
