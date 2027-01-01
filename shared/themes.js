/** Thèmes graphiques de campagne : liste partagée backend/frontend.
 *  Le thème est une donnée de campagne (comme les musiques) : seul le MJ le
 *  change, et tous les clients de la campagne l'appliquent à leur interface. */

export const THEME_IDS = ['standard', 'fantasy', 'scifi', 'cyberpunk', 'belle-epoque'];

export const DEFAULT_THEME = 'standard';

/** Normalise une valeur entrante (stockage, API) vers un identifiant de thème
 *  connu ; toute valeur inconnue retombe sur le thème standard. */
export function normalizeThemeId(value) {
  return THEME_IDS.includes(value) ? value : DEFAULT_THEME;
}

export function isThemeId(value) {
  return THEME_IDS.includes(value);
}
