import { randomInt } from 'node:crypto';

const MAX_DICE = 50;
const MIN_SIDES = 2;
const MAX_SIDES = 1000;
/** Plafond de sécurité des relances d'un dé explosif à répétition (atteindre
 *  100 maximums d'affilée est négligable, mais la boucle doit rester bornée). */
export const MAX_EXPLOSION_ROLLS = 100;
const INVALID_FORMULA = 'Formule invalide. Exemples : 1d20, 2d6+3, 1d6e (explosif), 1d6E (explosif à répétition)';
const LIMITS = `Le jet doit contenir au maximum ${MAX_DICE} dés, entre ${MIN_SIDES} et ${MAX_SIDES} faces`;

function formulaError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

/**
 * Lance un dé et applique l'explosion éventuelle. Retourne tous les résultats
 * du dé, relances comprises :
 * - 'once' (suffixe « e ») : si le dé indique son maximum, on le relance UNE
 *   fois et on ajoute le résultat (la relance n'est pas explosive) ;
 * - 'repeat' (suffixe « E ») : tant que le maximum sort, on relance et on
 *   ajoute, la relance étant explosive elle aussi (plafonné à
 *   MAX_EXPLOSION_ROLLS lancers par dé).
 * `random` suit la signature de crypto.randomInt (min inclus, max exclus).
 */
function rollDieResults(sides, explosive, random) {
  const results = [random(1, sides + 1)];
  if (explosive === 'once') {
    if (results[0] === sides) results.push(random(1, sides + 1));
    return results;
  }
  if (explosive === 'repeat') {
    while (results[results.length - 1] === sides && results.length < MAX_EXPLOSION_ROLLS) {
      results.push(random(1, sides + 1));
    }
  }
  return results;
}

export function rollDice(formula = '1d20', random = randomInt) {
  const normalized = String(formula).trim().replace(/\s+/g, '');
  if (!normalized) throw formulaError(INVALID_FORMULA);

  // Découpe la formule en termes signés : groupes de dés (2d6, 1d6e, 1d6E) ou
  // constantes (+3). Le flag "y" (sticky) impose que chaque terme commence
  // exactement où le précédent s'est terminé. Le suffixe « e »/« E » rend le
  // groupe explosif (casse préservée : les deux suffixes ont des sens distincts).
  const terms = [];
  const termPattern = /([+-]?)(?:(\d{0,2})d(\d{1,4})([eE]?)|(\d{1,4}))/yi;
  let index = 0;
  while (index < normalized.length) {
    termPattern.lastIndex = index;
    const match = termPattern.exec(normalized);
    if (!match) throw formulaError(INVALID_FORMULA);
    const sign = match[1] === '-' ? -1 : 1;
    // Hors premier terme, un opérateur + ou - est obligatoire (refuse "1d6d8" ou "123d6").
    if (terms.length > 0 && !match[1]) throw formulaError(INVALID_FORMULA);
    if (match[3] !== undefined) {
      terms.push({
        kind: 'dice',
        sign,
        count: Math.max(1, Number(match[2] || 1)),
        sides: Number(match[3]),
        explosive: match[4] === 'e' ? 'once' : match[4] === 'E' ? 'repeat' : null,
      });
    } else {
      terms.push({ kind: 'constant', sign, value: Number(match[5]) });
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
    // results contient tous les lancers du groupe, relances explosives comprises
    // (leur nombre peut donc dépasser count) : le total les additionne tous.
    const results = [];
    for (let die = 0; die < term.count; die += 1) {
      results.push(...rollDieResults(term.sides, term.explosive, random));
    }
    groups.push({
      count: term.count,
      sides: term.sides,
      sign: term.sign,
      results,
      ...(term.explosive ? { explosive: term.explosive } : {}),
    });
  }

  const results = groups.flatMap((group) => group.results);
  const diceTotal = groups.reduce((sum, group) => sum + group.sign * group.results.reduce((subtotal, value) => subtotal + value, 0), 0);
  const canonical = terms
    .map((term, position) => {
      const suffix = term.kind === 'dice' && term.explosive ? (term.explosive === 'once' ? 'e' : 'E') : '';
      const body = term.kind === 'dice' ? `${term.count}d${term.sides}${suffix}` : term.value;
      return `${term.sign < 0 ? '-' : position > 0 ? '+' : ''}${body}`;
    })
    .join('');

  return {
    formula: canonical,
    groups,
    results,
    modifier,
    total: diceTotal + modifier,
  };
}
