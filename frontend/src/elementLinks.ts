import type { BoardElement } from './types';
import {
  collectAttachedLinkIds,
  LINK_DEFAULT_COLOR,
  LINK_DEFAULT_CURVE,
  LINK_DEFAULT_FONT_SIZE,
  LINK_DEFAULT_STROKE_WIDTH,
} from '../../shared/linkGeometry.js';

/** Élément lien neuf entre deux éléments, avec les apparences par défaut.
 *  `color` permet d'imposer la couleur principale de la barre d'outils ;
 *  sans lui, le défaut historique (LINK_DEFAULT_COLOR) s'applique. */
export function createLinkElement(from: string, to: string, z: number, id: string, color: string = LINK_DEFAULT_COLOR): BoardElement {
  return {
    id,
    type: 'link',
    // Rectangle de repli : le serveur le recalcule depuis la géométrie courante.
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    rotation: 0,
    z,
    data: {
      from,
      to,
      color,
      strokeWidth: LINK_DEFAULT_STROKE_WIDTH,
      curve: LINK_DEFAULT_CURVE,
      arrowFrom: false,
      arrowTo: true,
      dashed: false,
      label: '',
      fontSize: LINK_DEFAULT_FONT_SIZE,
    },
  };
}

/**
 * Planifie une suppression avec cascade : les liens attachés aux éléments
 * supprimés partent avec eux. `roots` sont les ids à envoyer au serveur (qui
 * cascade lui-même) ; `all` est l'ensemble à retirer de l'état local optimiste.
 * Un lien sélectionné avec son extrémité n'est envoyé qu'une fois, en tant que
 * cascade de cette extrémité, pour éviter un 404 serveur.
 */
export function planCascadeDelete(elements: BoardElement[], ids: string[]): { roots: string[]; all: string[] } {
  const attached = new Set(collectAttachedLinkIds(elements, ids));
  const roots = ids.filter((id) => !attached.has(id));
  return { roots, all: [...new Set([...ids, ...attached])] };
}
