import type { DiceRoll } from './types';

/**
 * Détail textuel d'un jet, identique partout où il est présenté (panel Dés,
 * historique, snackbar de la saisie rapide) : groupes de dés avec leurs
 * suffixes, résultats bruts, dés conservés/comptés, modificateur et libellés
 * de rôles des systèmes déclaratifs. Les drapeaux actifs (critiques…) ne sont
 * pas inclus ici : ils s'affichent en badges via le composant RollFlags.
 */
export function rollDetail(roll: DiceRoll): string {
  if (roll.groups?.length) {
    const parts = roll.groups.map((group, index) => {
      const sign = group.sign < 0 ? '− ' : index > 0 ? '+ ' : '';
      // Suffixes rappelés dans le détail ; les résultats bruts restent tous visibles.
      const explosive = group.explosive === 'once' ? 'e' : group.explosive === 'repeat' ? 'E' : '';
      const operation = group.operator && group.operand !== undefined ? `${group.operator}${group.operand}` : '';
      // Systèmes déclaratifs : le libellé du rôle remplace la notation classique.
      const base = group.label
        ? `${sign}${group.label} [${group.results.join(', ')}]`
        : `${sign}${group.count}d${group.sides}${explosive}${operation} [${group.results.join(', ')}]`;
      if (group.operator === 'g' || group.operator === 'l') {
        const kept = group.keptResults ?? [];
        return `${base} → ${kept.length === 1 ? 'conservé' : 'conservés'} [${kept.join(', ')}]`;
      }
      if (group.operator === '>' || group.operator === '<') {
        const matched = group.matchedResults ?? [];
        return `${base} → ${matched.length} réussite${matched.length > 1 ? 's' : ''}${matched.length ? ` [${matched.join(', ')}]` : ''}`;
      }
      return base;
    });
    if (roll.modifier) parts.push(`${roll.modifier > 0 ? '+ ' : '− '}${Math.abs(roll.modifier)}`);
    return parts.join(' ');
  }
  return `[${roll.results.join(', ')}]${roll.modifier ? ` ${roll.modifier > 0 ? '+' : ''}${roll.modifier}` : ''}`;
}
