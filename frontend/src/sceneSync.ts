import type { RoomState } from './types';

export type InitResolution =
  | { action: 'accept' }
  | { action: 'ignore' }
  | { action: 'join'; sceneId: string };

/**
 * Décide si un init WebSocket est acceptable. Un init explicitement demandé
 * sur une ancienne scène ne doit pas écraser une navigation ou une activation
 * plus récente, même lorsque la révision de campagne est identique.
 */
export function resolveInit(current: RoomState | null, localSceneId: string | null, incoming: RoomState): InitResolution {
  if (current && incoming.revision < current.revision) return { action: 'ignore' };
  if (current && localSceneId) {
    const activeChanged = incoming.activeSceneId !== current.activeSceneId;
    const targetSceneId = activeChanged ? incoming.activeSceneId : localSceneId;
    if (targetSceneId && targetSceneId !== incoming.sceneId) return { action: 'join', sceneId: targetSceneId };
  }
  return { action: 'accept' };
}
