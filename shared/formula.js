const MAX_TOKENS = 300;

function formulaError(message) {
  const error = new Error(`Formule invalide : ${message}`);
  error.status = 400;
  return error;
}

function ensureNumber(value, label = 'résultat') {
  const number = Number(value);
  if (!Number.isFinite(number)) throw formulaError(`${label} non numérique ou non fini`);
  return number;
}

function tokenize(source) {
  const input = String(source || '');
  const tokens = [];
  let index = 0;
  while (index < input.length) {
    const rest = input.slice(index);
    const whitespace = /^\s+/.exec(rest);
    if (whitespace) { index += whitespace[0].length; continue; }
    const number = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(rest);
    if (number) {
      tokens.push({ type: 'number', value: Number(number[0]) });
      index += number[0].length;
      continue;
    }
    const identifier = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?/.exec(rest);
    if (identifier) {
      tokens.push({ type: 'identifier', value: identifier[0] });
      index += identifier[0].length;
      continue;
    }
    const comparison = /^(?:==|!=|<=|>=)/.exec(rest);
    if (comparison) {
      tokens.push({ type: comparison[0], value: comparison[0] });
      index += 2;
      continue;
    }
    if ('+-*/%(),<>'.includes(rest[0])) {
      tokens.push({ type: rest[0], value: rest[0] });
      index += 1;
      continue;
    }
    throw formulaError(`caractère « ${rest[0]} » inattendu à la position ${index + 1}`);
  }
  if (tokens.length > MAX_TOKENS) throw formulaError(`plus de ${MAX_TOKENS} symboles`);
  tokens.push({ type: 'eof', value: '' });
  return tokens;
}

/**
 * Évalue un petit langage arithmétique sans eval ni accès aux objets globaux.
 * Les identifiants sont résolus exclusivement par le callback fourni.
 * Les comparaisons (==, !=, <, <=, >, >=) valent 1 ou 0 et la fonction if
 * (condition, siVrai, siFaux) permet des formules conditionnelles.
 * `aggregateFunctions` (optionnel) déclare des fonctions dont les arguments
 * sont des références brutes non évaluées (ex. table.colonne) :
 * nom → (references: string[]) => nombre.
 */
export function evaluateFormula(source, resolveReference, aggregateFunctions = null) {
  if (typeof source !== 'string' || !source.trim()) throw formulaError('expression vide');
  if (source.length > 500) throw formulaError('expression trop longue (500 caractères maximum)');
  const tokens = tokenize(source);
  let cursor = 0;
  const current = () => tokens[cursor];
  const match = (type) => {
    if (current().type !== type) return false;
    cursor += 1;
    return true;
  };
  const expect = (type) => {
    if (!match(type)) throw formulaError(`« ${type} » attendu à la position ${cursor + 1}`);
  };

  function primary() {
    const token = current();
    if (match('number')) return ensureNumber(token.value);
    if (match('identifier')) {
      if (match('(')) {
        // Fonctions d'agrégation fournies par l'hôte : les arguments sont des
        // références brutes (ex. table.colonne), transmises sans évaluation.
        if (aggregateFunctions && Object.prototype.hasOwnProperty.call(aggregateFunctions, token.value)) {
          const references = [];
          if (!match(')')) {
            do {
              if (!match('identifier')) throw formulaError(`référence attendue comme argument de ${token.value} à la position ${cursor + 1}`);
              references.push(tokens[cursor - 1].value);
            } while (match(','));
            expect(')');
          }
          return ensureNumber(aggregateFunctions[token.value](references), `résultat de ${token.value}`);
        }
        const args = [];
        if (!match(')')) {
          do { args.push(comparison()); } while (match(','));
          expect(')');
        }
        const functions = {
          floor: (values) => { if (values.length !== 1) throw formulaError('floor attend 1 argument'); return Math.floor(values[0]); },
          ceil: (values) => { if (values.length !== 1) throw formulaError('ceil attend 1 argument'); return Math.ceil(values[0]); },
          round: (values) => { if (values.length !== 1) throw formulaError('round attend 1 argument'); return Math.round(values[0]); },
          abs: (values) => { if (values.length !== 1) throw formulaError('abs attend 1 argument'); return Math.abs(values[0]); },
          min: (values) => { if (!values.length) throw formulaError('min attend au moins 1 argument'); return Math.min(...values); },
          max: (values) => { if (!values.length) throw formulaError('max attend au moins 1 argument'); return Math.max(...values); },
          clamp: (values) => {
            if (values.length !== 3) throw formulaError('clamp attend 3 arguments');
            return Math.min(values[2], Math.max(values[1], values[0]));
          },
          if: (values) => {
            if (values.length !== 3) throw formulaError('if attend 3 arguments');
            return values[0] !== 0 ? values[1] : values[2];
          },
        };
        const fn = Object.prototype.hasOwnProperty.call(functions, token.value) ? functions[token.value] : null;
        if (!fn) throw formulaError(`fonction inconnue « ${token.value} »`);
        return ensureNumber(fn(args), `résultat de ${token.value}`);
      }
      if (typeof resolveReference !== 'function') throw formulaError(`référence « ${token.value} » non résoluble`);
      return ensureNumber(resolveReference(token.value), `référence ${token.value}`);
    }
    if (match('(')) {
      const value = comparison();
      expect(')');
      return value;
    }
    throw formulaError(`nombre, référence ou parenthèse attendu à la position ${cursor + 1}`);
  }

  function unary() {
    if (match('+')) return unary();
    if (match('-')) return ensureNumber(-unary());
    return primary();
  }

  function term() {
    let value = unary();
    while (['*', '/', '%'].includes(current().type)) {
      const operator = current().type;
      cursor += 1;
      const right = unary();
      if (operator === '*') value *= right;
      else if (operator === '/') value /= right;
      else value %= right;
      value = ensureNumber(value, 'résultat intermédiaire');
    }
    return value;
  }

  function expression() {
    let value = term();
    while (['+', '-'].includes(current().type)) {
      const operator = current().type;
      cursor += 1;
      const right = term();
      value = operator === '+' ? value + right : value - right;
      value = ensureNumber(value, 'résultat intermédiaire');
    }
    return value;
  }

  // Comparaisons : évaluées après l'arithmétique, elles valent 1 ou 0.
  function comparison() {
    let value = expression();
    while (['==', '!=', '<', '<=', '>', '>='].includes(current().type)) {
      const operator = current().type;
      cursor += 1;
      const right = expression();
      if (operator === '==') value = value === right ? 1 : 0;
      else if (operator === '!=') value = value !== right ? 1 : 0;
      else if (operator === '<') value = value < right ? 1 : 0;
      else if (operator === '<=') value = value <= right ? 1 : 0;
      else if (operator === '>') value = value > right ? 1 : 0;
      else value = value >= right ? 1 : 0;
      value = ensureNumber(value, 'résultat intermédiaire');
    }
    return value;
  }

  const result = comparison();
  if (current().type !== 'eof') throw formulaError(`symbole « ${current().value} » inattendu`);
  return ensureNumber(result);
}
