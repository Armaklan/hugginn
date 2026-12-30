import { randomInt } from 'node:crypto';

export function rollDice(formula = '1d20') {
  const normalized = String(formula).trim().replace(/\s+/g, '');
  const match = normalized.match(/^(\d{0,2})d(\d{1,4})([+-]\d{1,4})?$/i);
  if (!match) {
    const error = new Error('Formule invalide. Exemples : 1d20, 2d6+3, d8-1');
    error.status = 400;
    throw error;
  }
  const count = Math.max(1, Number(match[1] || 1));
  const sides = Number(match[2]);
  const modifier = Number(match[3] || 0);
  if (count > 50 || sides < 2 || sides > 1000) {
    const error = new Error('Le jet doit contenir au maximum 50 dés, entre 2 et 1000 faces');
    error.status = 400;
    throw error;
  }
  const results = Array.from({ length: count }, () => randomInt(1, sides + 1));
  return {
    formula: `${count}d${sides}${modifier ? (modifier > 0 ? `+${modifier}` : modifier) : ''}`,
    results,
    modifier,
    total: results.reduce((sum, value) => sum + value, 0) + modifier,
  };
}
