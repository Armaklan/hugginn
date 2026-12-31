import type { BoardElement, ElementPatch } from './types';

/** Retourne l'« unité de sélection » d'un élément : lui seul, ou tout son groupe. */
export function groupMembers(elements: BoardElement[], id: string): string[] {
  const element = elements.find((entry) => entry.id === id);
  if (!element?.groupId) return element ? [id] : [];
  return elements.filter((entry) => entry.groupId === element.groupId).map((entry) => entry.id);
}

/** Étend une liste d'ids pour inclure les groupes complets de chaque élément. */
export function expandIdsToGroups(elements: BoardElement[], ids: string[]): string[] {
  const expanded = new Set<string>();
  for (const id of ids) {
    for (const member of groupMembers(elements, id)) expanded.add(member);
  }
  return [...expanded];
}

/** Patchs qui regroupent les éléments sélectionnés (groupes étendus) sous un nouvel identifiant. */
export function groupPatches(elements: BoardElement[], ids: string[], groupId: string): ElementPatch[] {
  return expandIdsToGroups(elements, ids)
    .filter((id) => elements.find((entry) => entry.id === id)?.groupId !== groupId)
    .map((id) => ({ id, patch: { groupId } }));
}

/** Vrai si la sélection touche au moins un élément groupé (bascule Ctrl+G : dégrouper dans ce cas, grouper sinon). */
export function selectionHasGroup(elements: BoardElement[], ids: string[]): boolean {
  return elements.some((entry) => ids.includes(entry.id) && Boolean(entry.groupId));
}

/** Patchs qui dissolvent tous les groupes touchés par la sélection (groupId null). */
export function ungroupPatches(elements: BoardElement[], ids: string[]): ElementPatch[] {
  const groupIds = new Set(
    expandIdsToGroups(elements, ids)
      .map((id) => elements.find((entry) => entry.id === id)?.groupId)
      .filter((groupId): groupId is string => Boolean(groupId)),
  );
  if (!groupIds.size) return [];
  return elements
    .filter((entry) => entry.groupId && groupIds.has(entry.groupId))
    .map((entry) => ({ id: entry.id, patch: { groupId: null } }));
}
