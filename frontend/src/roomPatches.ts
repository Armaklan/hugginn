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
 * Patchs optimistes en attente de confirmation serveur.
 *
 * Le client applique ses patchs localement dès le geste (glisser, redimensionnement,
 * z-order…) puis les envoie au serveur avec un numéro de séquence `seq`. Tant que le
 * serveur n'a pas accusé réception (champ `ack` des messages `state`), un état entrant
 * peut être plus ancien que la position optimiste : les patchs en attente sont alors
 * réappliqués par-dessus pour que l'élément ne « recule » pas sous l'effet de l'écho
 * de ses propres envois. Les changements des autres joueurs, eux, sont toujours acceptés.
 *
 * `seq = 0` : geste en cours, pas encore envoyé (jamais confirmé automatiquement).
 */
export interface PendingPatch { patch: Partial<BoardElement>; seq: number }
export type PendingPatches = Map<string, PendingPatch>;

/** Enregistre des patchs optimistes ; `seq = 0` pour un geste en cours non envoyé. */
export function recordPendingPatches(pending: PendingPatches, patches: ElementPatch[], seq: number): void {
  for (const entry of patches) pending.set(entry.id, { patch: entry.patch, seq });
}

/** Retire les patchs dont la mutation est confirmée par le serveur (`0 < seq <= ack`). */
export function confirmPendingPatches(pending: PendingPatches, ack: number): void {
  if (!Number.isFinite(ack) || ack <= 0) return;
  for (const [id, entry] of pending) {
    if (entry.seq > 0 && entry.seq <= ack) pending.delete(id);
  }
}

/** Retire les patchs d'une mutation rejetée par le serveur (erreur portant son `seq`). */
export function dropPendingSeq(pending: PendingPatches, seq: number): void {
  for (const [id, entry] of pending) {
    if (entry.seq === seq) pending.delete(id);
  }
}

/** Réapplique les patchs en attente sur un état entrant (même scène). */
export function applyPendingPatches(room: RoomState, pending: PendingPatches): RoomState {
  if (!pending.size) return room;
  const patches: ElementPatch[] = [...pending.entries()].map(([id, entry]) => ({ id, patch: entry.patch }));
  return applyElementPatches(room, room.sceneId, patches);
}
