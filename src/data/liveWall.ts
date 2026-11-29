/**
 * A live picture on the main LED wall: a shared window or screen (a VJ app's output such as Resolume's,
 * a browser tab) or a camera, which includes a virtual camera. While the feed is up the look holds only
 * this marker in place of a media file. A saved show never carries it, so a show opened later comes back
 * with its own media or pattern.
 */
export const LIVE_WALL_URL = 'stageforge-live:wall';
export type LiveWallSource = 'window' | 'camera';
