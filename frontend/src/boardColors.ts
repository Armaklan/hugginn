/**
 * Couleurs par défaut de la barre d'outils de dessin : une couleur principale
 * (textes, traits, contours et bordures) et une couleur secondaire (fonds des
 * éléments qui en ont un : formes, cadrans, notes). Réglage local par
 * utilisateur, persisté dans localStorage comme le volume de musique — jamais
 * synchronisé ni partagé entre joueurs.
 */

export interface BoardColors {
  /** Couleur principale : textes, traits, contours et bordures. */
  primary: string;
  /** Couleur secondaire : couleur de fond (formes, cadrans, notes). */
  secondary: string;
}

/** Défauts alignés sur les couleurs historiques de création. */
export const DEFAULT_BOARD_COLORS: BoardColors = { primary: '#d7b46a', secondary: '#2a2f3a' };

/** Format accepté par les input type="color" et le backend (#rrggbb). */
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/** Couleur #rrggbb normalisée ; toute valeur invalide retombe sur `fallback`. */
export function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value === 'string' && HEX_COLOR_PATTERN.test(value.trim())) return value.trim();
  return fallback;
}

/** Normalise un couple de couleurs (valeur invalide → défaut correspondant). */
export function normalizeBoardColors(value: unknown): BoardColors {
  const candidate = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    primary: normalizeHexColor(candidate.primary, DEFAULT_BOARD_COLORS.primary),
    secondary: normalizeHexColor(candidate.secondary, DEFAULT_BOARD_COLORS.secondary),
  };
}

const storageKey = (userId: string) => `hugginn.board-colors.v1:${userId}`;

export function loadBoardColors(storage: Pick<Storage, 'getItem'>, userId: string): BoardColors {
  try {
    const raw = storage.getItem(storageKey(userId));
    if (raw === null) return { ...DEFAULT_BOARD_COLORS };
    return normalizeBoardColors(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_BOARD_COLORS };
  }
}

export function saveBoardColors(storage: Pick<Storage, 'setItem'>, userId: string, colors: BoardColors): void {
  try {
    storage.setItem(storageKey(userId), JSON.stringify(normalizeBoardColors(colors)));
  } catch {
    // Quota atteint ou stockage indisponible : les couleurs restent en mémoire.
  }
}

/**
 * Champs de couleur à appliquer aux données d'un élément créé depuis la barre
 * d'outils (à spreader dans `data`) :
 * - couleur principale sur les textes, traits et bordures (draw, text, card) ;
 * - formes et cadrans : `color` (contour / tronçons remplis) = principale,
 *   `fill` (fond) = secondaire ;
 * - notes : le post-it est un fond, `color` = secondaire ;
 * - autres types (token, image…) : aucun changement, ils gardent leurs
 *   couleurs propres (bibliothèque).
 * Les liens prennent la couleur principale via le paramètre `color` de
 * createLinkElement (elementLinks.ts).
 */
export function boardColorDefaults(type: string, colors: BoardColors): { color?: string; fill?: string } {
  const normalized = normalizeBoardColors(colors);
  switch (type) {
    case 'shape':
    case 'gauge':
      return { color: normalized.primary, fill: normalized.secondary };
    case 'note':
      return { color: normalized.secondary };
    case 'draw':
    case 'text':
    case 'card':
      return { color: normalized.primary };
    default:
      return {};
  }
}
