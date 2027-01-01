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

/** Couleurs de base personnalisables par le MJ : ce sont les entrées de la
 *  recette de palette (frontend/src/themes.ts derivePalette). En modifier une
 *  répercute cohéremment toute la palette dérivée. */
export const THEME_BASE_KEYS = [
  'bg', 'panel', 'panelRaised', 'line',
  'text', 'textSoft', 'textMuted', 'textFaint', 'textGhost', 'textWarm',
  'accent', 'accentBright', 'gold', 'green', 'danger',
];

export function isThemeBaseKey(key) {
  return THEME_BASE_KEYS.includes(key);
}

/** Couleur hex #rgb ou #rrggbb (casse indifférente). */
export function isHexColor(value) {
  return typeof value === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value.trim());
}

/** Assainit une personnalisation stockée ou reçue : ne garde que les clés de
 *  base connues et les couleurs valides (minuscules). Retourne null s'il ne
 *  reste rien — la migration des anciennes salles est ainsi silencieuse. */
export function sanitizeThemeCustom(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!isThemeBaseKey(key) || !isHexColor(raw)) continue;
    out[key] = raw.trim().toLowerCase();
  }
  return Object.keys(out).length ? out : null;
}
