import type { BoardElement } from './types';

/** Modes d'organisation de l'empilement (z) des éléments, façon Miro. */
export type ZOrderMode = 'front' | 'forward' | 'backward' | 'back';

/**
 * Réordonne les éléments selon le mode demandé et réassigne des z séquentiels
 * (1 = arrière-plan). Les ids absents du tableau sont ignorés. L'ordre relatif
 * des éléments sélectionnés entre eux est préservé ; « forward »/« backward »
 * ne font pas sauter un élément au-dessus d'un autre élément sélectionné.
 */
export function reorderElements(elements: BoardElement[], ids: string[], mode: ZOrderMode): BoardElement[] {
  const selected = new Set(ids);
  const sorted = [...elements].sort((a, b) => a.z - b.z);
  let ordered: BoardElement[];
  if (mode === 'front' || mode === 'back') {
    const chosen = sorted.filter((element) => selected.has(element.id));
    const others = sorted.filter((element) => !selected.has(element.id));
    ordered = mode === 'front' ? [...others, ...chosen] : [...chosen, ...others];
  } else {
    ordered = [...sorted];
    if (mode === 'forward') {
      for (let index = ordered.length - 2; index >= 0; index -= 1) {
        if (selected.has(ordered[index].id) && !selected.has(ordered[index + 1].id)) {
          [ordered[index], ordered[index + 1]] = [ordered[index + 1], ordered[index]];
        }
      }
    } else {
      for (let index = 1; index < ordered.length; index += 1) {
        if (selected.has(ordered[index].id) && !selected.has(ordered[index - 1].id)) {
          [ordered[index], ordered[index - 1]] = [ordered[index - 1], ordered[index]];
        }
      }
    }
  }
  return ordered.map((element, index) => (element.z === index + 1 ? element : { ...element, z: index + 1 }));
}
