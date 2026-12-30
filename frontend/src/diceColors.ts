/** Palette des couleurs de dés, partagée avec le backend (mêmes valeurs). */
export const GM_DICE_COLOR = '#d7b46a';

export const DICE_COLORS = [
  '#d7b46a', // réservé au MJ
  '#7f9fb2',
  '#9b87b8',
  '#7dbb9b',
  '#d47b6d',
  '#c58ab5',
  '#5b8dd9',
  '#4fb3a9',
  '#c96f4a',
  '#8fbf6f',
];

export const isValidDiceColor = (color: string): boolean => /^#[0-9a-fA-F]{6}$/.test(color);

/** Texte contrasté (blanc ou encre sombre) lisible sur un fond de couleur donnée. */
export function contrastTextColor(hexColor: string): string {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(hexColor.trim());
  if (!match) return '#ffffff';
  const value = parseInt(match[1], 16);
  const r = (value >> 16) & 0xff;
  const g = (value >> 8) & 0xff;
  const b = value & 0xff;
  // Luminosité perçue (pondération Rec. 601).
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? '#1a1c22' : '#ffffff';
}
