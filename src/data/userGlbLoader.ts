/** Dedicated dynamic-import facade so offline XR PWA precaches userGlb validation without pulling it into startup. */
import { validateUserGlb } from './userGlb';
export { validateUserGlb };

export async function loadValidatedUserGlb(bytes: Uint8Array) {
  const stats = validateUserGlb(bytes, 'm');
  const { parseUserGlbScene } = await import('../engine/userGlbParse');
  const scene = await parseUserGlbScene(bytes, stats);
  return { stats, scene };
}
