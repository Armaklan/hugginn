import { randomInt } from 'node:crypto';

const MAX_DICE = 50;
const MIN_SIDES = 2;
const MAX_SIDES = 1000;
/** Plafond de sécurité des relances d'un dé explosif à répétition (atteindre
 *  100 maximums d'affilée est négligable, mais la boucle doit rester bornée). */
export const MAX_EXPLOSION_ROLLS = 100;
const INVALID_FORMULA = 'Formule invalide. Exemples : 1d20, 2d6+3, 3d10g1, 3d10l2, 3d10>7, 3d10<6, 1d6e (explosif), 1d6E (explosif à répétition)';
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

const sum = (values) => values.reduce((total, value) => total + value, 0);

/** Analyse le suffixe facultatif d'un groupe : explosion, conservation ou comptage. */
function parseDiceSuffix(suffix, count) {
  let rest = suffix;
  let explosive = null;
  if (rest[0] === 'e' || rest[0] === 'E') {
    explosive = rest[0] === 'e' ? 'once' : 'repeat';
    rest = rest.slice(1);
  }
  if (!rest) return { explosive };

  const keep = /^([gl])(\d{1,2})$/i.exec(rest);
  if (keep) {
    const operand = Number(keep[2]);
    if (operand < 1 || operand > count) {
      throw formulaError(`Formule invalide : le nombre de dés conservés doit être entre 1 et ${count}`);
    }
    return { explosive, operator: keep[1].toLowerCase(), operand };
  }
  const comparison = /^([<>])(\d{1,4})$/.exec(rest);
  if (comparison) return { explosive, operator: comparison[1], operand: Number(comparison[2]) };
  throw formulaError(INVALID_FORMULA);
}

/** Sélectionne les dés conservés, avec un tri stable en cas d'égalité. */
function keptDice(results, operator, operand) {
  return results
    .map((value, index) => ({ value, index }))
    .sort((a, b) => operator === 'g'
      ? b.value - a.value || a.index - b.index
      : a.value - b.value || a.index - b.index)
    .slice(0, operand);
}

export function rollDice(formula = '1d20', random = randomInt) {
  const normalized = String(formula).trim().replace(/\s+/g, '');
  if (!normalized) throw formulaError(INVALID_FORMULA);

  // Découpe la formule en termes signés : groupes de dés (2d6, 1d6e, 3d10g1,
  // 3d10>7) ou constantes (+3). Le flag "y" (sticky) impose que chaque terme
  // commence exactement où le précédent s'est terminé. Les suffixes « e »/« E »
  // restent sensibles à la casse ; « g »/« l » conservent les plus hauts/bas.
  const terms = [];
  const termPattern = /([+-]?)(?:(\d{0,2})d(\d{1,4})([eE]?(?:(?:g|l)\d{1,2}|[<>]\d{1,4})?)|(\d{1,4}))/yi;
  let index = 0;
  while (index < normalized.length) {
    termPattern.lastIndex = index;
    const match = termPattern.exec(normalized);
    if (!match) throw formulaError(INVALID_FORMULA);
    const sign = match[1] === '-' ? -1 : 1;
    // Hors premier terme, un opérateur + ou - est obligatoire (refuse "1d6d8" ou "123d6").
    if (terms.length > 0 && !match[1]) throw formulaError(INVALID_FORMULA);
    if (match[3] !== undefined) {
      const count = Number(match[2] || 1);
      if (count < 1) throw formulaError('Formule invalide : le nombre de dés doit être au moins 1');
      const { explosive, operator, operand } = parseDiceSuffix(match[4] || '', count);
      terms.push({
        kind: 'dice',
        sign,
        count,
        sides: Number(match[3]),
        explosive,
        ...(operator ? { operator, operand } : {}),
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
    // results contient tous les lancers du groupe, relances explosives comprises.
    // Les opérateurs de conservation/comptage ne suppriment pas ces résultats bruts :
    // ils restent ainsi disponibles pour le détail et l'animation 3D.
    const results = [];
    for (let die = 0; die < term.count; die += 1) {
      results.push(...rollDieResults(term.sides, term.explosive, random));
    }
    const group = {
      count: term.count,
      sides: term.sides,
      sign: term.sign,
      results,
      ...(term.explosive ? { explosive: term.explosive } : {}),
    };
    if (term.operator === 'g' || term.operator === 'l') {
      const kept = keptDice(results, term.operator, term.operand);
      group.operator = term.operator;
      group.operand = term.operand;
      group.keptResults = kept.map((entry) => entry.value);
      group.total = sum(group.keptResults);
    } else if (term.operator === '>' || term.operator === '<') {
      group.operator = term.operator;
      group.operand = term.operand;
      group.matchedResults = results.filter((value) => term.operator === '>' ? value > term.operand : value < term.operand);
      group.total = group.matchedResults.length;
    }
    groups.push(group);
  }

  const results = groups.flatMap((group) => group.results);
  const diceTotal = groups.reduce((total, group) => total + group.sign * (group.total ?? sum(group.results)), 0);
  const canonical = terms
    .map((term, position) => {
      const suffix = term.kind === 'dice'
        ? `${term.explosive === 'once' ? 'e' : term.explosive === 'repeat' ? 'E' : ''}${term.operator ? `${term.operator}${term.operand}` : ''}`
        : '';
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
