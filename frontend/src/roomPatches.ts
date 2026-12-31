import { expandBoardForElements } from './boardGeometry';
import type { BoardElement, ElementPatch, RoomState } from './types';

/** Applique des patchs unitaires à la salle courante (optimiste, avant synchronisation). */
export function applyElementPatches(current: RoomState, sceneId: string | null, patches: ElementPatch[]): RoomState {
  if (current.sceneId !== sceneId) return current;
  const patchMap = new Map(patches.map((entry) => [entry.id, entry.patch]));
  let changed = false;
  const elements = current.elements.map((item) => {
    const patch = patchMap.get(item.id);
    if (!patch) return item;
    changed = true;
    return { ...item, ...patch, id: item.id, data: { ...item.data, ...(patch.data || {}) } };
  });
  if (!changed) return current;
  return { ...current, elements, board: expandBoardForElements(current.board, elements.filter((item) => patchMap.has(item.id))) };
}

/**
 * Patchs locaux d'un glisser ou redimensionnement en cours (non synchronisés).
 * Le geste n'est envoyé au serveur qu'au relâchement ; en attendant, ces
 * patchs sont réappliqués sur les états entrants pour que les diffusions des
 * autres joueurs ne déplacent pas l'élément sous la souris.
 */
export type TransientPatches = Map<string, Partial<BoardElement>>;

/** Enregistre les patchs d'un geste local (sync=false) ou les purge lors de
 *  la synchronisation finale (sync=true). Les patchs d'un geste sont absolus
 *  (calculés depuis la position d'origine) : on remplace, on ne fusionne pas. */
export function updateTransientPatches(transient: TransientPatches, patches: ElementPatch[], sync: boolean): void {
  for (const entry of patches) {
    if (sync) transient.delete(entry.id);
    else transient.set(entry.id, entry.patch);
  }
}

/** Réapplique les patchs de geste en cours sur un état entrant (même scène). */
export function applyTransientPatches(room: RoomState, transient: TransientPatches): RoomState {
  if (!transient.size) return room;
  const patches: ElementPatch[] = [...transient.entries()].map(([id, patch]) => ({ id, patch }));
  return applyElementPatches(room, room.sceneId, patches);
}
