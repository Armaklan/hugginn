export type ThemeId = 'standard' | 'fantasy' | 'scifi' | 'cyberpunk' | 'belle-epoque';

export const THEME_IDS: ThemeId[];
export const DEFAULT_THEME: ThemeId;
export function normalizeThemeId(value: unknown): ThemeId;
export function isThemeId(value: unknown): value is ThemeId;
