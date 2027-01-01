export type ThemeId = 'standard' | 'fantasy' | 'scifi' | 'cyberpunk' | 'belle-epoque';

export const THEME_IDS: ThemeId[];
export const DEFAULT_THEME: ThemeId;
export function normalizeThemeId(value: unknown): ThemeId;
export function isThemeId(value: unknown): value is ThemeId;

export type ThemeBaseKey =
  | 'bg' | 'panel' | 'panelRaised' | 'line'
  | 'text' | 'textSoft' | 'textMuted' | 'textFaint' | 'textGhost' | 'textWarm'
  | 'accent' | 'accentBright' | 'gold' | 'green' | 'danger';

/** Personnalisation du MJ : surcharges des couleurs de base du thème courant. */
export type ThemeCustom = Partial<Record<ThemeBaseKey, string>>;

export const THEME_BASE_KEYS: ThemeBaseKey[];
export function isThemeBaseKey(key: unknown): key is ThemeBaseKey;
export function isHexColor(value: unknown): value is string;
export function sanitizeThemeCustom(value: unknown): ThemeCustom | null;
