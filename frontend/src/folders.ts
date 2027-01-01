import type { Folder } from './types';

/** Type de collection de dossiers : personnages, musiques ou journal. */
export type FolderKind = 'characters' | 'music' | 'journal';

/** Identifiant du pseudo-dossier « Sans dossier » (éléments non rangés).
 *  Stable pour que son état plié survive aux rechargements, comme les autres. */
export const UNFILED_FOLDER_ID = '__unfiled__';

/** Pseudo-dossier regroupant les éléments sans dossier réel. */
export function unfiledFolder(label = 'Sans dossier'): Folder {
  return { id: UNFILED_FOLDER_ID, name: label, itemIds: [], createdAt: '', updatedAt: '' };
}

/**
 * Regroupe les éléments par dossier. Les identifiants orphelins (élément
 * supprimé) sont ignorés ; les éléments sans dossier restent dans `unfiled`,
 * dans leur ordre d'origine. Un élément présent dans plusieurs dossiers
 * (donnée corrompue) n'apparaît que dans le premier.
 */
export function groupByFolders<T extends { id: string }>(items: T[], folders: Folder[]): {
  groups: { folder: Folder; items: T[] }[];
  unfiled: T[];
} {
  const byId = new Map(items.map((item) => [item.id, item]));
  const assigned = new Set<string>();
  const groups = folders.map((folder) => {
    const folderItems: T[] = [];
    for (const id of folder.itemIds) {
      const item = byId.get(id);
      if (!item || assigned.has(id)) continue;
      assigned.add(id);
      folderItems.push(item);
    }
    return { folder, items: folderItems };
  });
  const unfiled = items.filter((item) => !assigned.has(item.id));
  return { groups, unfiled };
}

/** Associe chaque élément à son dossier courant (premier dossier gagnant). */
export function folderIdByItemId(folders: Folder[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const folder of folders) {
    for (const id of folder.itemIds) {
      if (!map.has(id)) map.set(id, folder.id);
    }
  }
  return map;
}

/**
 * Applique un rangement localement (miroir de la logique serveur) : retire
 * l'élément de tous les dossiers puis l'ajoute au dossier cible
 * (null = « sans dossier »). Utilisé pour l'affichage optimiste en attendant
 * la diffusion serveur.
 */
export function applyAssignment(folders: Folder[], itemId: string, folderId: string | null): Folder[] {
  return folders.map((folder) => {
    const itemIds = folder.itemIds.filter((id) => id !== itemId);
    if (folder.id === folderId) itemIds.push(itemId);
    return itemIds.length === folder.itemIds.length ? folder : { ...folder, itemIds };
  });
}

/** Actions de gestion des dossiers d'une collection, réservées au MJ. */
export interface FolderActions {
  onCreate: (name: string) => Promise<void>;
  onRename: (folderId: string, name: string) => Promise<void>;
  onDelete: (folderId: string) => Promise<void> | void;
  onAssign: (itemId: string, folderId: string | null) => Promise<void> | void;
}

/**
 * Ajoute un dossier à la liste locale s'il n'y est pas déjà. Indispensable :
 * le serveur diffuse l'état WebSocket AVANT de répondre à la requête REST,
 * donc la diffusion (qui contient déjà le dossier) peut arriver avant la
 * réponse — un ajout aveugle le dupliquerait jusqu'à la prochaine resynchronisation.
 */
export function appendFolderIfMissing(folders: Folder[], folder: Folder): Folder[] {
  return folders.some((entry) => entry.id === folder.id) ? folders : [...folders, folder];
}

/** Type MIME du drag'n'drop de rangement, propre à chaque collection pour
 *  qu'un élément ne puisse pas être déposé dans le dossier d'une autre. */
export function dragMimeForKind(kind: FolderKind): string {
  if (kind === 'characters') return 'application/x-hugginn-character';
  if (kind === 'music') return 'application/x-hugginn-track';
  return 'application/x-hugginn-note';
}

/** Bascule l'état plié d'un dossier dans la liste des ids pliés. */
export function toggleFolderCollapsed(collapsedIds: string[], folderId: string): string[] {
  return collapsedIds.includes(folderId)
    ? collapsedIds.filter((id) => id !== folderId)
    : [...collapsedIds, folderId];
}

// --- État plié/déplié : réglage LOCAL par utilisateur, campagne et type -------
// Comme le volume de musique ou les layouts de panels, il n'est jamais
// synchronisé : chaque joueur plie les dossiers à sa convenance.

interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

const storageKey = (roomId: string, kind: FolderKind) => `hugginn:folders-collapsed:${roomId}:${kind}`;

function defaultStorage(): StorageLike | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

/** Identifiants des dossiers pliés pour ce client (tableau vide si absent/illisible). */
export function loadCollapsedFolderIds(roomId: string, kind: FolderKind, storage: StorageLike | null = defaultStorage()): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(storageKey(roomId, kind));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Persiste les dossiers pliés de ce client (erreurs de quota ignorées). */
export function saveCollapsedFolderIds(roomId: string, kind: FolderKind, ids: string[], storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(storageKey(roomId, kind), JSON.stringify(ids));
  } catch {
    /* mode privé ou quota atteint : l'état reste valable pour la session */
  }
}
