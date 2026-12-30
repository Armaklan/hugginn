import { randomInt } from 'node:crypto';

const MAX_DICE = 50;
const MIN_SIDES = 2;
const MAX_SIDES = 1000;
const INVALID_FORMULA = 'Formule invalide. Exemples : 1d20, 2d6+3, 1d10+1d8';
const LIMITS = `Le jet doit contenir au maximum ${MAX_DICE} dés, entre ${MIN_SIDES} et ${MAX_SIDES} faces`;

function formulaError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

export function rollDice(formula = '1d20') {
  const normalized = String(formula).trim().replace(/\s+/g, '');
  if (!normalized) throw formulaError(INVALID_FORMULA);

  // Découpe la formule en termes signés : groupes de dés (2d6) ou constantes (+3).
  // Le flag "y" (sticky) impose que chaque terme commence exactement où le précédent s'est terminé.
  const terms = [];
  const termPattern = /([+-]?)(?:(\d{0,2})d(\d{1,4})|(\d{1,4}))/yi;
  let index = 0;
  while (index < normalized.length) {
    termPattern.lastIndex = index;
    const match = termPattern.exec(normalized);
    if (!match) throw formulaError(INVALID_FORMULA);
    const sign = match[1] === '-' ? -1 : 1;
    // Hors premier terme, un opérateur + ou - est obligatoire (refuse "1d6d8" ou "123d6").
    if (terms.length > 0 && !match[1]) throw formulaError(INVALID_FORMULA);
    if (match[3] !== undefined) {
      terms.push({ kind: 'dice', sign, count: Math.max(1, Number(match[2] || 1)), sides: Number(match[3]) });
    } else {
      terms.push({ kind: 'constant', sign, value: Number(match[4]) });
    }
    index = termPattern.lastIndex;
  }
  if (!terms.some((term) => term.kind === 'dice')) throw formulaError(INVALID_FORMULA);

  const groups = [];
  let modifier = 0;
  let totalDice = 0;
  for (const term of terms) {
    if (term.kind === 'constant') {
      modifier += term.sign * term.value;
      continue;
    }
    totalDice += term.count;
    if (totalDice > MAX_DICE || term.sides < MIN_SIDES || term.sides > MAX_SIDES) throw formulaError(LIMITS);
    const results = Array.from({ length: term.count }, () => randomInt(1, term.sides + 1));
    groups.push({ count: term.count, sides: term.sides, sign: term.sign, results });
  }

  const results = groups.flatMap((group) => group.results);
  const diceTotal = groups.reduce((sum, group) => sum + group.sign * group.results.reduce((subtotal, value) => subtotal + value, 0), 0);
  const canonical = terms
    .map((term, position) => `${term.sign < 0 ? '-' : position > 0 ? '+' : ''}${term.kind === 'dice' ? `${term.count}d${term.sides}` : term.value}`)
    .join('');

  return {
    formula: canonical,
    groups,
    results,
    modifier,
    total: diceTotal + modifier,
  };
}
