/**
 * Cibles des liens « Lien vers » : éléments du tableau (navigation caméra) et
 * cibles EXTERNES au tableau — personnage (fiche), note du journal, scène.
 *
 * Sérialisation dans `data.linkTo` sous la forme « kind:id » (ex. « character:abc »).
 * Les identifiants nus historiques (sans préfixe) restent lus comme des
 * identifiants d'élément du tableau : les liens créés avant ce format continuent
 * de fonctionner. Les identifiants générés (uuid) ne contiennent jamais « : ».
 *
 * Module pur, sans accès DOM : fonctions testables, utilisées par Board.tsx
 * (navigation et prise de cible), SelectionToolbar.tsx (menu) et HugginnApp.tsx
 * (ouverture des cibles externes).
 */

import type { RoomState } from './types';

export type LinkTargetKind = 'element' | 'character' | 'note' | 'scene';

export interface LinkTarget {
  kind: LinkTargetKind;
  id: string;
}

export const LINK_TARGET_KINDS: LinkTargetKind[] = ['element', 'character', 'note', 'scene'];

export const LINK_TARGET_LABELS: Record<LinkTargetKind, string> = {
  element: 'Élément du tableau',
  character: 'Personnage',
  note: 'Note du journal',
  scene: 'Scène',
};

/** Sérialise une cible pour `data.linkTo`. */
export function formatLinkTarget(kind: LinkTargetKind, id: string): string {
  return `${kind}:${id}`;
}

/**
 * Lit une cible depuis `data.linkTo`. Retourne null si la valeur est invalide
 * (absente, non textuelle, préfixe inconnu, identifiant vide). Un identifiant
 * nu (sans « : ») est interprété comme un élément du tableau (format historique).
 */
export function parseLinkTarget(value: unknown): LinkTarget | null {
  if (typeof value !== 'string' || !value) return null;
  const separator = value.indexOf(':');
  if (separator === -1) return { kind: 'element', id: value };
  if (separator === 0) return null;
  const kind = value.slice(0, separator);
  const id = value.slice(separator + 1);
  if (!id || !(LINK_TARGET_KINDS as string[]).includes(kind)) return null;
  return { kind: kind as LinkTargetKind, id };
}

/** Groupe de cibles externes proposé dans le menu « Lien vers ». */
export interface LinkTargetGroup {
  kind: LinkTargetKind;
  label: string;
  items: { id: string; label: string }[];
}

/**
 * Groupes de cibles EXTERNES proposés dans le menu « Lien vers » : personnages
 * de la campagne, notes du journal (hors notes de cartes, masquées comme dans
 * le journal et la recherche) et scènes visibles par le client. Les groupes
 * vides sont omis. Les éléments du tableau ne sont pas listés : on les désigne
 * en cliquant directement dessus.
 */
export function externalLinkTargetGroups(room: Pick<RoomState, 'characters' | 'notes' | 'scenes'>): LinkTargetGroup[] {
  // Replis défensifs : danciennes salles ou fixtures peuvent omettre les tableaux.
  const characters = room.characters || [];
  const notes = room.notes || [];
  const scenes = room.scenes || [];
  const groups: LinkTargetGroup[] = [
    {
      kind: 'character',
      label: 'Personnages',
      items: characters.map((character) => ({ id: character.id, label: character.name || 'Sans nom' })),
    },
    {
      kind: 'note',
      label: 'Notes du journal',
      items: notes
        .filter((note) => note.kind !== 'card')
        .map((note) => ({ id: note.id, label: note.title || 'Sans titre' })),
    },
    {
      kind: 'scene',
      label: 'Scènes',
      items: scenes.map((scene) => ({ id: scene.id, label: scene.name || 'Sans nom' })),
    },
  ];
  return groups.filter((group) => group.items.length > 0);
}
