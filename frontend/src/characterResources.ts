import { getSheetSummary } from '../../shared/characterSheet.js';
import type { SheetSummaryResource } from '../../shared/characterSheet.js';
import type { Character } from './types';

/** « Points de Vie (PV) » → « PV » ; à défaut le libellé, tronqué à 16 caractères. */
export function shortResourceLabel(label: string): string {
  const acronym = /\(([^)]{1,8})\)\s*$/.exec(label);
  if (acronym) return acronym[1];
  return label.length > 16 ? `${label.slice(0, 15)}…` : label;
}

/**
 * Ressources du `summary` à afficher dans la liste des personnages.
 * Tableau vide pour les fiches historiques, les templates sans `summary.resources`
 * ou si l'évaluation échoue : la liste ne doit jamais planter sur une fiche.
 * Les modificateurs des états actifs sont pris en compte.
 */
export function getCharacterResources(character: Pick<Character, 'sheet' | 'values' | 'states'>): SheetSummaryResource[] {
  if (!character.sheet || !character.values) return [];
  try {
    return getSheetSummary(character.sheet, character.values, character.states).resources;
  } catch {
    return [];
  }
}
