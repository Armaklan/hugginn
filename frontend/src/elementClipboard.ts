/**
 * Logique pure du presse-papiers du tableau (Ctrl+C / Ctrl+X / Ctrl+V) :
 * construction du contenu copié depuis la sélection et planification du
 * collage (nouveaux ids, décalage, groupes, liens et notes de cartes).
 * Aucun accès DOM : fonctions pures testables, exécutées par HugginnApp.
 *
 * Règles métier :
 * - la copie étend la sélection aux groupes complets et emporte les liens
 *   dont les DEUX extrémités sont copiées ;
 * - le collage régénère tous les ids, décale les positions (points des
 *   tracés compris, qui sont en coordonnées monde absolues) et empile les
 *   copies au-dessus de l'existant ;
 * - les groupes copiés restent groupés entre eux sous un nouvel identifiant ;
 * - une carte collée reçoit une NOUVELLE note (jamais celle de l'originale)
 *   dont le contenu est recopié.
 */

import type { BoardElement, JournalNote } from './types';
import { expandIdsToGroups } from './elementGroups';

/** Note de contenu d'une carte copiée (kind 'card' uniquement). */
export interface ClipboardCardNote {
  noteId: string;
  title: string;
  content: string;
}

export interface ClipboardContent {
  /** Copies profondes des éléments, avec leurs ids d'origine. */
  elements: BoardElement[];
  /** Notes des cartes copiées, indexées par leur noteId d'origine. */
  notes: ClipboardCardNote[];
}

/** Copie profonde d'un élément (points des tracés et tags compris). */
export function cloneElement(element: BoardElement): BoardElement {
  const data = { ...element.data };
  if (data.points) data.points = data.points.map((point) => [point[0], point[1]] as [number, number]);
  if (data.tags) data.tags = [...data.tags];
  return { ...element, data };
}

/**
 * Contenu du presse-papiers pour une sélection : groupes étendus, liens
 * internes emportés, notes des cartes. Les ids restent ceux des sources.
 */
export function buildClipboard(elements: BoardElement[], notes: JournalNote[], ids: string[]): ClipboardContent {
  const expanded = new Set(expandIdsToGroups(elements, ids));
  if (!expanded.size) return { elements: [], notes: [] };
  const copied = elements.filter((element) => expanded.has(element.id));
  const copiedIds = new Set(copied.map((element) => element.id));
  // Un lien ne survit que si ses deux extrémités sont copiées.
  for (const element of elements) {
    if (element.type !== 'link' || copiedIds.has(element.id)) continue;
    const from = typeof element.data.from === 'string' ? element.data.from : '';
    const to = typeof element.data.to === 'string' ? element.data.to : '';
    if (copiedIds.has(from) && copiedIds.has(to)) {
      copied.push(element);
      copiedIds.add(element.id);
    }
  }
  const cardNotes = new Map(notes.filter((note) => note.kind === 'card').map((note) => [note.id, note]));
  const clipboardNotes: ClipboardCardNote[] = [];
  for (const element of copied) {
    if (element.type !== 'card') continue;
    const noteId = typeof element.data.noteId === 'string' ? element.data.noteId : '';
    const note = noteId ? cardNotes.get(noteId) : undefined;
    if (note) clipboardNotes.push({ noteId: note.id, title: note.title, content: note.content });
  }
  return { elements: copied.map(cloneElement), notes: clipboardNotes };
}

/** Note recopiée pour une carte collée (nouveau noteId). */
export interface PastedCardNote {
  elementId: string;
  noteId: string;
  title: string;
  content: string;
}

export interface PastePlan {
  elements: BoardElement[];
  cardNotes: PastedCardNote[];
}

/**
 * Plan de collage : nouvelles copies décalées de `offset`, ids régénérés par
 * `makeId`, z empilés au-dessus de l'existant. Les liens dont une extrémité
 * n'est pas dans le presse-papiers sont ignorés ; les cartes reçoit une
 * note neuve recopiée depuis la source.
 */
export function planPaste(
  clipboard: ClipboardContent,
  existingElements: BoardElement[],
  offset: number,
  makeId: () => string,
): PastePlan {
  const idMap = new Map<string, string>();
  const groupMap = new Map<string, string>();
  for (const element of clipboard.elements) {
    idMap.set(element.id, makeId());
    if (element.groupId && !groupMap.has(element.groupId)) groupMap.set(element.groupId, makeId());
  }
  const maxZ = existingElements.reduce((max, element) => Math.max(max, element.z || 0), 0);
  const notesById = new Map(clipboard.notes.map((note) => [note.noteId, note]));
  const elements: BoardElement[] = [];
  const cardNotes: PastedCardNote[] = [];
  clipboard.elements.forEach((source, index) => {
    const copy = cloneElement(source);
    copy.id = idMap.get(source.id) ?? makeId();
    copy.x = source.x + offset;
    copy.y = source.y + offset;
    copy.z = maxZ + index + 1;
    // Les points d'un tracé sont en coordonnées monde absolues : ils suivent
    // le même décalage que x/y.
    if (copy.data.points) {
      copy.data.points = copy.data.points.map((point) => [point[0] + offset, point[1] + offset] as [number, number]);
    }
    if (copy.groupId) {
      const mapped = groupMap.get(copy.groupId);
      if (mapped) copy.groupId = mapped;
      else delete copy.groupId;
    }
    if (copy.type === 'link') {
      const from = typeof copy.data.from === 'string' ? idMap.get(copy.data.from) : undefined;
      const to = typeof copy.data.to === 'string' ? idMap.get(copy.data.to) : undefined;
      if (!from || !to) return; // extrémité hors presse-papiers : on ignore le lien
      copy.data = { ...copy.data, from, to };
    }
    if (copy.type === 'card') {
      const sourceNoteId = typeof source.data.noteId === 'string' ? source.data.noteId : '';
      const sourceNote = sourceNoteId ? notesById.get(sourceNoteId) : undefined;
      const noteId = makeId();
      copy.data = { ...copy.data, noteId };
      const title = (sourceNote?.title ?? String(copy.data.label ?? '')).trim() || 'Carte copiée';
      cardNotes.push({
        elementId: copy.id,
        noteId,
        title,
        content: sourceNote?.content ?? '',
      });
    }
    elements.push(copy);
  });
  return { elements, cardNotes };
}
