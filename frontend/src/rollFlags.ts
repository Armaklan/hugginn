import type { DiceRollFlag } from './types';

/**
 * Teinte cosmétique d'un badge de drapeau, déduite de son identifiant :
 * « crit » pour les réussites critiques (or), « fumble » pour les échecs /
 * maladresses (rouge), '' pour les autres drapeaux (accent neutre, ex.
 * dominance Yin/Yang). Purement cosmétique : le libellé fait foi.
 */
export function rollFlagTone(flagId: string): '' | 'crit' | 'fumble' {
  if (/maladresse|echec|fumble/i.test(flagId)) return 'fumble';
  if (/crit/i.test(flagId)) return 'crit';
  return '';
}

/** Classe CSS du badge d'un drapeau (base + teinte éventuelle). */
export function rollFlagClassName(flag: DiceRollFlag): string {
  const tone = rollFlagTone(flag.id);
  return tone ? `roll-flag ${tone}` : 'roll-flag';
}
