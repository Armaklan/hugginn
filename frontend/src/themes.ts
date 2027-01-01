import { DEFAULT_THEME, isHexColor, isThemeId, normalizeThemeId, sanitizeThemeCustom, THEME_BASE_KEYS, THEME_IDS, type ThemeBaseKey, type ThemeCustom, type ThemeId } from '../../shared/themes.js';

export type { ThemeBaseKey, ThemeCustom, ThemeId } from '../../shared/themes.js';
export { DEFAULT_THEME, isThemeId, normalizeThemeId, THEME_BASE_KEYS, THEME_IDS, sanitizeThemeCustom };

/** Thèmes graphiques de campagne.
 *
 *  Le thème est une donnée de campagne (comme les musiques) : le MJ le choisit,
 *  le serveur le diffuse dans la projection de salle et chaque client l'applique
 *  à son document via `applyTheme`. Les couleurs vivent en variables CSS
 *  (`--bg`, `--panel`, `--accent`…) définies dans `styles/base.css` pour le
 *  thème standard ; les autres thèmes surchargent ces variables en ligne sur
 *  `<html>` à partir des palettes ci-dessous, dérivées d'une quinzaine de
 *  couleurs de base par une recette commune (`derivePalette`). La recette a un
 *  mode « dark » (défaut) et un mode « light » qui inverse les rampes de texte
 *  et d'accent pour rester lisible sur fond clair (thème fantasy parchemin). */

// --- Utilitaires couleur purs ------------------------------------------------

function channel(hex: string, index: number): number {
  return parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16);
}

function toHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
}

/** Mélange deux couleurs hex dans l'espace srgb (t = part de b, 0..1). */
export function mixHex(a: string, b: string, t: number): string {
  const ratio = Math.max(0, Math.min(1, t));
  return '#' + toHex(channel(a, 0) + (channel(b, 0) - channel(a, 0)) * ratio)
    + toHex(channel(a, 1) + (channel(b, 1) - channel(a, 1)) * ratio)
    + toHex(channel(a, 2) + (channel(b, 2) - channel(a, 2)) * ratio);
}

export const lighten = (hex: string, t: number) => mixHex(hex, '#ffffff', t);
export const darken = (hex: string, t: number) => mixHex(hex, '#000000', t);

// --- Recette de palette ------------------------------------------------------

/** Couleurs de base d'un thème : tout le reste en dérive. */
export interface ThemeBases {
  bg: string;
  panel: string;
  panelRaised: string;
  line: string;
  text: string;
  textSoft: string;
  textMuted: string;
  textFaint: string;
  textGhost: string;
  textWarm: string;
  accent: string;
  accentBright: string;
  gold: string;
  green: string;
  danger: string;
}

/** Variables CSS couleur pilotées par les thèmes (sans les polices). */
export const COLOR_VARS = [
  '--bg', '--bg-sidebar', '--bg-topbar', '--bg-board',
  '--panel', '--panel-raised',
  '--surface-field', '--surface-raised', '--surface-deep',
  '--surface-1', '--surface-2', '--surface-3', '--surface-4',
  '--surface-row', '--surface-current', '--surface-card', '--surface-tint',
  '--surface-bar', '--surface-float', '--surface-row-hover', '--surface-d20',
  '--track', '--divider',
  '--editor-surface', '--editor-surface-low', '--editor-secondary', '--editor-primary',
  '--line', '--line-soft', '--line-softer', '--line-subtle',
  '--line-strong', '--line-stronger', '--line-accent',
  '--text', '--text-strong', '--text-body', '--text-secondary', '--text-soft',
  '--text-muted', '--text-faint', '--text-dim', '--text-ghost', '--text-mute', '--text-warm',
  '--text-nav', '--text-nav-hover', '--text-nav-dim',
  '--text-icon', '--text-icon-dim', '--text-button-dim', '--text-hover', '--text-tool',
  '--text-label', '--text-eyebrow', '--text-copy', '--text-copy-dim', '--text-chat',
  '--text-score', '--text-score-dim', '--text-table', '--text-note', '--text-formula',
  '--text-title', '--text-emphasis', '--text-emphasis-2', '--text-emphasis-3', '--text-warm-dim', '--text-chip',
  '--accent', '--accent-bright', '--accent-strong', '--accent-deep', '--accent-deeper',
  '--accent-glow', '--accent-muted', '--accent-soft', '--accent-softer',
  '--accent-pale', '--accent-pale-2', '--accent-light', '--accent-dim', '--accent-dim-2',
  '--accent-active', '--accent-border', '--accent-hover', '--accent-ink',
  '--accent-deep-hover', '--accent-deep-hover-2',
  '--accent-ice', '--accent-search', '--accent-tag', '--accent-link', '--text-hover-accent',
  '--gold', '--gold-bright', '--green', '--green-soft',
  '--danger', '--danger-text', '--danger-text-2', '--danger-warm',
  '--on-accent', '--on-accent-2', '--on-accent-3', '--on-tint',
  /** Trait de la grille du board, alpha compris (hex 8 chiffres). */ '--grid-line',
] as const;

export type ColorVar = (typeof COLOR_VARS)[number];
export type ThemePalette = Record<ColorVar, string>;
export type ThemeMode = 'dark' | 'light';

/** Bases du thème standard (elles reproduisent la palette historique) ; la
 *  recette dérivée en mode dark doit rester proche des valeurs exactes de
 *  `base.css` (vérifié par les tests). */
export const STANDARD_BASES: ThemeBases = {
  bg: '#101217', panel: '#171922', panelRaised: '#1d2029', line: '#2a2d38',
  text: '#e7e7ed', textSoft: '#b4b5c0', textMuted: '#858894', textFaint: '#777d8d',
  textGhost: '#5f6574', textWarm: '#e8e0cd',
  accent: '#9b7ed9', accentBright: '#b9a0f1',
  gold: '#d7b46a', green: '#75bd9b', danger: '#d47b6d',
};

/** Dérive toutes les variables couleur d'un thème depuis ses couleurs de base.
 *  Le mode « light » inverse les rampes (textes et accents plus foncés sur fond
 *  clair, surfaces elevated plus claires) pour garantir la lisibilité. */
export function derivePalette(bases: ThemeBases, mode: ThemeMode = 'dark'): ThemePalette {
  const { bg, panel, panelRaised, line, text, textSoft, textMuted, textFaint, textGhost, textWarm, accent, accentBright, gold, green, danger } = bases;
  const light = mode === 'light';
  /** Choisit la formule selon le mode (sombre par défaut). */
  const m = (dark: string, lightValue: string) => (light ? lightValue : dark);

  // Intermédiaires partagés ou dépendants du mode.
  const surface1 = m(mixHex(panelRaised, line, 0.3), mixHex(panelRaised, line, 0.18));
  const accentStrong = darken(accent, 0.1);
  const accentDeep = darken(accent, 0.22);
  const accentSoft = m(lighten(accentBright, 0.12), mixHex(accent, text, 0.15));
  const accentSofter = m(mixHex(accentBright, textMuted, 0.5), mixHex(accent, textMuted, 0.45));
  const accentPale = m(lighten(accentBright, 0.38), darken(accent, 0.12));
  const accentPale2 = m(lighten(accentPale, 0.35), darken(accent, 0.18));
  const accentDim = m(mixHex(accent, textFaint, 0.5), mixHex(accent, textMuted, 0.5));
  const textBody = m(darken(text, 0.06), lighten(text, 0.1));
  const surfaceRow = m(mixHex(panel, line, 0.25), mixHex(panel, line, 0.1));

  return {
    // --- Surfaces ---
    '--bg': bg,
    '--bg-sidebar': mixHex(bg, panel, 0.4),
    '--bg-topbar': mixHex(bg, panel, 0.3),
    '--bg-board': m(mixHex(bg, panel, 0.15), mixHex(bg, line, 0.08)),
    '--panel': panel,
    '--panel-raised': panelRaised,
    '--surface-field': m(mixHex(bg, panel, 0.35), mixHex(panel, line, 0.08)),
    '--surface-raised': mixHex(panel, panelRaised, 0.6),
    '--surface-deep': m(darken(bg, 0.35), darken(bg, 0.08)),
    '--surface-1': surface1,
    '--surface-2': m(mixHex(panelRaised, line, 0.25), mixHex(panelRaised, line, 0.12)),
    '--surface-3': m(mixHex(panel, accent, 0.07), mixHex(panel, accent, 0.08)),
    '--surface-4': m(mixHex(surface1, line, 0.35), mixHex(surface1, line, 0.25)),
    '--surface-row': surfaceRow,
    '--surface-current': m(mixHex(panel, line, 0.2), mixHex(panel, line, 0.14)),
    '--surface-card': m(darken(panel, 0.12), lighten(panel, 0.45)),
    '--surface-tint': m(mixHex(panel, accent, 0.12), mixHex(panel, accent, 0.1)),
    '--surface-bar': m(darken(panel, 0.15), darken(panel, 0.05)),
    '--surface-float': m(darken(bg, 0.1), lighten(panel, 0.55)),
    '--surface-row-hover': m(mixHex(surfaceRow, accent, 0.15), mixHex(surfaceRow, accent, 0.14)),
    '--surface-d20': m(mixHex(surfaceRow, gold, 0.1), mixHex(surfaceRow, gold, 0.28)),
    '--track': m(lighten(line, 0.06), mixHex(line, panel, 0.35)),
    '--divider': m(lighten(line, 0.055), mixHex(line, panel, 0.45)),
    '--editor-surface': m(darken(panel, 0.05), lighten(panel, 0.35)),
    '--editor-surface-low': m(mixHex(panel, line, 0.25), lighten(panel, 0.18)),
    '--editor-secondary': m(lighten(line, 0.01), mixHex(line, panel, 0.35)),
    '--editor-primary': m(lighten(accent, 0.28), darken(accent, 0.05)),
    // --- Bordures ---
    '--line': line,
    '--line-soft': m(lighten(line, 0.015), lighten(line, 0.05)),
    '--line-softer': m(lighten(line, 0.035), lighten(line, 0.09)),
    '--line-subtle': m(lighten(line, 0.05), lighten(line, 0.03)),
    '--line-strong': m(lighten(line, 0.08), darken(line, 0.06)),
    '--line-stronger': m(lighten(line, 0.1), darken(line, 0.12)),
    '--line-accent': m(mixHex(line, accent, 0.12), mixHex(line, accent, 0.25)),
    // --- Textes ---
    '--text': text,
    '--text-strong': m(lighten(text, 0.05), darken(text, 0.06)),
    '--text-body': textBody,
    '--text-secondary': m(darken(text, 0.2), lighten(text, 0.28)),
    '--text-soft': textSoft,
    '--text-muted': textMuted,
    '--text-faint': textFaint,
    '--text-dim': m(darken(textFaint, 0.08), lighten(textFaint, 0.1)),
    '--text-ghost': textGhost,
    '--text-mute': m(lighten(textMuted, 0.05), lighten(textMuted, 0.08)),
    '--text-warm': textWarm,
    '--text-nav': m(darken(textSoft, 0.18), mixHex(textMuted, text, 0.35)),
    '--text-nav-hover': m(darken(text, 0.02), text),
    '--text-nav-dim': m(darken(textFaint, 0.02), textFaint),
    '--text-icon': m(mixHex(textSoft, textMuted, 0.65), mixHex(textMuted, text, 0.45)),
    '--text-icon-dim': m(mixHex(textSoft, textMuted, 0.55), textMuted),
    '--text-button-dim': m(mixHex(textSoft, textMuted, 0.5), mixHex(textMuted, text, 0.2)),
    '--text-hover': m(lighten(text, 0.02), text),
    '--text-tool': m(lighten(textMuted, 0.01), mixHex(textMuted, text, 0.4)),
    '--text-label': m(mixHex(textMuted, textFaint, 0.5), mixHex(textMuted, text, 0.25)),
    '--text-eyebrow': m(mixHex(textMuted, textFaint, 0.05), textMuted),
    '--text-copy': m(mixHex(textMuted, textSoft, 0.35), mixHex(textSoft, text, 0.35)),
    '--text-copy-dim': m(lighten(textMuted, 0.04), textMuted),
    '--text-chat': m(mixHex(textSoft, textMuted, 0.15), mixHex(textSoft, text, 0.45)),
    '--text-score': m(mixHex(textSoft, textMuted, 0.1), mixHex(textSoft, text, 0.4)),
    '--text-score-dim': m(darken(textFaint, 0.18), textMuted),
    '--text-table': m(mixHex(textSoft, text, 0.35), mixHex(textSoft, text, 0.4)),
    '--text-note': m(mixHex(textMuted, textFaint, 0.25), textMuted),
    '--text-formula': m(mixHex(textSoft, accentPale, 0.55), mixHex(textMuted, text, 0.3)),
    '--text-title': m(mixHex(text, accentPale2, 0.25), text),
    '--text-emphasis': m(mixHex(text, accentSofter, 0.25), mixHex(text, textSoft, 0.25)),
    '--text-emphasis-2': m(mixHex(text, accentSofter, 0.35), mixHex(text, textSoft, 0.35)),
    '--text-emphasis-3': m(mixHex(textBody, textSoft, 0.5), mixHex(text, textSoft, 0.45)),
    '--text-warm-dim': m(mixHex(gold, textMuted, 0.35), mixHex(textWarm, textMuted, 0.5)),
    '--text-chip': m(mixHex(textMuted, textWarm, 0.55), mixHex(textWarm, textMuted, 0.5)),
    '--text-hover-accent': m(lighten(accentBright, 0.5), darken(accent, 0.05)),
    // --- Accents ---
    '--accent': accent,
    '--accent-bright': accentBright,
    '--accent-strong': accentStrong,
    '--accent-deep': accentDeep,
    '--accent-deeper': darken(accent, 0.28),
    '--accent-glow': darken(accent, 0.18),
    '--accent-muted': mixHex(accent, line, 0.45),
    '--accent-soft': accentSoft,
    '--accent-softer': accentSofter,
    '--accent-pale': accentPale,
    '--accent-pale-2': accentPale2,
    '--accent-light': m(lighten(accentBright, 0.3), darken(accent, 0.08)),
    '--accent-dim': accentDim,
    '--accent-dim-2': m(lighten(accentDim, 0.08), mixHex(accent, textMuted, 0.35)),
    '--accent-active': m(mixHex(accent, accentBright, 0.5), darken(accent, 0.05)),
    '--accent-border': m(lighten(accent, 0.12), darken(accent, 0.1)),
    '--accent-hover': m(mixHex(accent, accentStrong, 0.45), darken(accent, 0.08)),
    '--accent-ink': m(lighten(accentPale2, 0.25), darken(accent, 0.22)),
    '--accent-deep-hover': m(darken(accent, 0.12), lighten(accentDeep, 0.08)),
    '--accent-deep-hover-2': m(darken(accent, 0.16), lighten(accentDeep, 0.05)),
    '--accent-ice': lighten(accentBright, 0.55),
    '--accent-search': m(mixHex(accentSoft, textMuted, 0.35), mixHex(accent, textMuted, 0.35)),
    '--accent-tag': m(lighten(accent, 0.35), darken(accent, 0.1)),
    '--accent-link': m(lighten(accentBright, 0.18), mixHex(accent, text, 0.2)),
    // --- Sémantiques ---
    '--gold': gold,
    '--gold-bright': m(lighten(gold, 0.3), lighten(gold, 0.1)),
    '--green': green,
    '--green-soft': m(lighten(green, 0.15), darken(green, 0.1)),
    '--danger': danger,
    '--danger-text': m(lighten(danger, 0.4), darken(danger, 0.15)),
    '--danger-text-2': m(lighten(danger, 0.28), darken(danger, 0.2)),
    '--danger-warm': m(mixHex(danger, textWarm, 0.4), mixHex(danger, text, 0.25)),
    // --- Texte sur accent plein (reste clair) ou sur teinte translucide ---
    '--on-accent': '#ffffff',
    '--on-accent-2': mixHex('#ffffff', accentBright, 0.1),
    '--on-accent-3': mixHex('#ffffff', accentBright, 0.24),
    '--on-tint': m('#ffffff', text),
    // Grille du board : or très transparent en dark (rendu historique) ; en
    // light, un trait brun net (25 %) sinon invisible sur fond clair.
    '--grid-line': m(gold + '0b', mixHex(line, text, 0.5) + '40'),
  };
}

// --- Définitions des thèmes --------------------------------------------------

export interface ThemeDefinition {
  id: ThemeId;
  label: string;
  description: string;
  /** Couleurs de base (absentes pour le thème standard, piloté par le CSS). */
  bases?: ThemeBases;
  /** Mode de la recette : « dark » (défaut) ou « light » (fonds clairs). */
  mode?: ThemeMode;
  /** Retouches ponctuelles appliquées après la recette. */
  overrides?: Partial<ThemePalette>;
  /** Familles Google Fonts chargées à la demande (format css2). */
  fonts: string[];
  fontBody: string;
  fontDisplay: string;
}

export const THEMES: ThemeDefinition[] = [
  {
    id: 'standard',
    label: 'Standard',
    description: 'Le thème historique de Hugginn : nuit bleutée et accents violets.',
    fonts: [],
    fontBody: "'DM Sans', sans-serif",
    fontDisplay: "'Space Grotesk', sans-serif",
  },
  {
    id: 'fantasy',
    label: 'Fantasy',
    description: 'Parchemin clair, encre brune et or : une table de heroic fantasy luminée.',
    mode: 'light',
    bases: {
      bg: '#e9dfc6', panel: '#f4eddb', panelRaised: '#fbf6ea', line: '#c4ae82',
      text: '#3a2e1c', textSoft: '#6d5f45', textMuted: '#7d6c4c', textFaint: '#8a7550',
      textGhost: '#a89673', textWarm: '#7c5e2c',
      accent: '#8a6a1c', accentBright: '#9c7c33',
      gold: '#8a6c24', green: '#4e7a38', danger: '#a34a38',
    },
    fonts: ['Cinzel:wght@600;700', 'EB+Garamond:wght@400;500;600'],
    fontBody: "'EB Garamond', Georgia, serif",
    fontDisplay: "'Cinzel', Georgia, serif",
  },
  {
    id: 'scifi',
    label: 'Science-fiction',
    description: 'Espace profond et hologrammes cyan : une table aux confins de la galaxie.',
    bases: {
      bg: '#050a14', panel: '#0a1322', panelRaised: '#0f1c30', line: '#1d3a56',
      text: '#dbe9f7', textSoft: '#a9c2da', textMuted: '#6d89a6', textFaint: '#54708c',
      textGhost: '#3d5470', textWarm: '#cfe3f5',
      accent: '#1e97cc', accentBright: '#7fd8f7',
      gold: '#f2b94b', green: '#3ddc97', danger: '#ff6b81',
    },
    fonts: ['Exo+2:wght@500;600;700', 'Rajdhani:wght@400;500;600'],
    fontBody: "'Rajdhani', 'DM Sans', sans-serif",
    fontDisplay: "'Exo 2', 'DM Sans', sans-serif",
  },
  {
    id: 'cyberpunk',
    label: 'Cyberpunk',
    description: 'Néons magenta et jaune sur noir : une table de basse-ville high-tech.',
    bases: {
      bg: '#07070c', panel: '#0e0e16', panelRaised: '#15151f', line: '#2c2440',
      text: '#eaeaf2', textSoft: '#b9b9cc', textMuted: '#7e7e96', textFaint: '#6f6f8a',
      textGhost: '#464658', textWarm: '#f2e9c9',
      accent: '#ff2d95', accentBright: '#ff7ac2',
      gold: '#fcee0a', green: '#05ffa1', danger: '#ff3860',
    },
    fonts: ['Orbitron:wght@600;800', 'Share+Tech+Mono'],
    fontBody: "'Share Tech Mono', ui-monospace, monospace",
    fontDisplay: "'Orbitron', 'DM Sans', sans-serif",
  },
  {
    id: 'belle-epoque',
    label: 'Belle Époque',
    description: 'Salon tamisé, rose poudré et sépia : une table de mystère mondain.',
    bases: {
      bg: '#151009', panel: '#201811', panelRaised: '#2b2016', line: '#463526',
      text: '#f2e8d5', textSoft: '#d8c7a8', textMuted: '#a58f6f', textFaint: '#836f52',
      textGhost: '#63523c', textWarm: '#f0dfc0',
      accent: '#b76e79', accentBright: '#d9a3ab',
      gold: '#d7b46a', green: '#7d9471', danger: '#a34d5e',
    },
    fonts: ['Playfair+Display:wght@600;700', 'Cormorant+Garamond:wght@500;600'],
    fontBody: "'Cormorant Garamond', Georgia, serif",
    fontDisplay: "'Playfair Display', Georgia, serif",
  },
];

export function themeDefinition(id: ThemeId): ThemeDefinition {
  return THEMES.find((theme) => theme.id === id) ?? THEMES[0];
}

/** Palette complète d'un thème ; `null` pour le standard sans personnalisation
 *  (valeurs du CSS :root). Avec `custom`, les couleurs de base surchargées sont
 *  fusionnées puis toute la palette est redérivée par la recette. */
export function paletteForTheme(id: ThemeId, custom?: ThemeCustom | null): ThemePalette | null {
  const definition = themeDefinition(id);
  const hasCustom = Boolean(custom && Object.keys(custom).length);
  if (!definition.bases && !hasCustom) return null;
  const bases = { ...(definition.bases ?? STANDARD_BASES), ...custom };
  return { ...derivePalette(bases, definition.mode), ...definition.overrides };
}

/** Étend un hex #rgb en #rrggbb minuscule (les input type=color l'exigent). */
export function fullHex(hex: string): string {
  const trimmed = hex.trim().toLowerCase();
  return /^#[0-9a-f]{3}$/.test(trimmed)
    ? '#' + trimmed.slice(1).split('').map((c) => c + c).join('')
    : trimmed;
}

/** Couleurs de base effectivement appliquées (thème + personnalisation) :
 *  point de départ du sélecteur de personnalisation du MJ. */
export function effectiveBases(id: ThemeId, custom?: ThemeCustom | null): Record<ThemeBaseKey, string> {
  const definition = themeDefinition(id);
  const merged = { ...(definition.bases ?? STANDARD_BASES), ...custom };
  const out = {} as Record<ThemeBaseKey, string>;
  for (const key of THEME_BASE_KEYS) out[key] = fullHex(String(merged[key] ?? '#000000'));
  return out;
}

/** Calcule la personnalisation éparse à envoyer au serveur à partir du brouillon
 *  du sélecteur : seules les couleurs différentes des bases du thème sont
 *  conservées. null = aucune personnalisation (retour au thème pur). */
export function customFromDraft(id: ThemeId, draft: Record<string, string>): ThemeCustom | null {
  const bases = themeDefinition(id).bases ?? STANDARD_BASES;
  const out: ThemeCustom = {};
  for (const key of THEME_BASE_KEYS) {
    const value = draft[key];
    if (value && isHexColor(value) && value.trim().toLowerCase() !== String(bases[key] ?? '').toLowerCase()) {
      out[key] = value.trim().toLowerCase();
    }
  }
  return Object.keys(out).length ? out : null;
}

/** Champs de couleurs de base exposés dans le sélecteur de personnalisation. */
export const THEME_BASE_FIELDS: { key: ThemeBaseKey; label: string; group: 'Fonds' | 'Textes' | 'Accents' }[] = [
  { key: 'bg', label: 'Fond général', group: 'Fonds' },
  { key: 'panel', label: 'Panneaux', group: 'Fonds' },
  { key: 'panelRaised', label: 'Surfaces élevées', group: 'Fonds' },
  { key: 'line', label: 'Bordures', group: 'Fonds' },
  { key: 'text', label: 'Texte principal', group: 'Textes' },
  { key: 'textSoft', label: 'Texte doux', group: 'Textes' },
  { key: 'textMuted', label: 'Texte atténué', group: 'Textes' },
  { key: 'textFaint', label: 'Texte discret', group: 'Textes' },
  { key: 'textGhost', label: 'Texte fantôme', group: 'Textes' },
  { key: 'textWarm', label: 'Texte chaud (titres)', group: 'Textes' },
  { key: 'accent', label: 'Accent', group: 'Accents' },
  { key: 'accentBright', label: 'Accent clair', group: 'Accents' },
  { key: 'gold', label: 'Or (jets, récompenses)', group: 'Accents' },
  { key: 'green', label: 'Vert (succès, en ligne)', group: 'Accents' },
  { key: 'danger', label: 'Rouge (danger, erreur)', group: 'Accents' },
];

/** URL Google Fonts d'un thème, ou `null` s'il n'a pas de police dédiée. */
export function themeFontsUrl(definition: ThemeDefinition): string | null {
  if (!definition.fonts.length) return null;
  return `https://fonts.googleapis.com/css2?family=${definition.fonts.join('&family=')}&display=swap`;
}

/** Couleurs d'aperçu pour la carte d'un thème dans le sélecteur. */
export function themeSwatch(id: ThemeId, custom?: ThemeCustom | null): { bg: string; panel: string; accent: string; text: string } {
  const palette = paletteForTheme(id, custom);
  if (palette) {
    return { bg: palette['--bg'], panel: palette['--panel'], accent: palette['--accent'], text: palette['--text'] };
  }
  return { bg: STANDARD_BASES.bg, panel: STANDARD_BASES.panel, accent: STANDARD_BASES.accent, text: STANDARD_BASES.text };
}

// --- Application au document -------------------------------------------------

const THEME_STORAGE_KEY = 'hugginn.theme.v1';
const THEME_CUSTOM_STORAGE_KEY = 'hugginn.theme-custom.v1';
const FONTS_LINK_ID = 'hugginn-theme-fonts';

/** Dernier thème appliqué sur ce poste (pour éviter un flash au rechargement). */
export function cachedTheme(): ThemeId {
  try {
    return normalizeThemeId(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

/** Dernière personnalisation de couleurs appliquée sur ce poste (anti-flash). */
export function cachedThemeCustom(): ThemeCustom | null {
  try {
    return sanitizeThemeCustom(JSON.parse(localStorage.getItem(THEME_CUSTOM_STORAGE_KEY) ?? 'null'));
  } catch {
    return null;
  }
}

function setThemeFontsLink(url: string | null): void {
  const existing = document.getElementById(FONTS_LINK_ID) as HTMLLinkElement | null;
  if (!url) {
    existing?.remove();
    return;
  }
  const link = existing ?? document.createElement('link');
  link.id = FONTS_LINK_ID;
  link.rel = 'stylesheet';
  if (link.getAttribute('href') !== url) link.setAttribute('href', url);
  if (!existing) document.head.appendChild(link);
}

/** Applique un thème à tout le document : variables CSS en ligne sur <html>,
 *  attribut `data-theme` (retouches CSS dédiées), polices et couleur de barre
 *  navigateur. `custom` surcharge quelques couleurs de base avant dérivation de
 *  la palette (personnalisation du MJ). Le thème standard sans personnalisation
 *  retire toute surcharge et rend la main au CSS. */
export function applyTheme(id: ThemeId, custom?: ThemeCustom | null): void {
  const themeId = normalizeThemeId(id);
  const root = document.documentElement;
  const cleanCustom = sanitizeThemeCustom(custom) ?? undefined;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, themeId);
    if (cleanCustom) localStorage.setItem(THEME_CUSTOM_STORAGE_KEY, JSON.stringify(cleanCustom));
    else localStorage.removeItem(THEME_CUSTOM_STORAGE_KEY);
  } catch { /* stockage indisponible */ }

  const palette = paletteForTheme(themeId, cleanCustom);
  if (themeId === DEFAULT_THEME && !palette) {
    root.removeAttribute('data-theme');
    for (const name of COLOR_VARS) root.style.removeProperty(name);
    root.style.removeProperty('--font-body');
    root.style.removeProperty('--font-display');
    setThemeFontsLink(null);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', STANDARD_BASES.bg);
    return;
  }

  const definition = themeDefinition(themeId);
  root.setAttribute('data-theme', themeId);
  if (palette) {
    for (const name of COLOR_VARS) root.style.setProperty(name, palette[name]);
  }
  root.style.setProperty('--font-body', definition.fontBody);
  root.style.setProperty('--font-display', definition.fontDisplay);
  setThemeFontsLink(themeFontsUrl(definition));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', palette?.['--bg'] ?? STANDARD_BASES.bg);
}
