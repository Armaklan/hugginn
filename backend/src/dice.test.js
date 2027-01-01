import test from 'node:test';
import assert from 'node:assert/strict';
import { rollDice, MAX_EXPLOSION_ROLLS } from './dice.js';

/** RNG déterministe : sert les valeurs de la séquence dans l'ordre (en répétant
 *  la dernière si épuisée), comme crypto.randomInt (min inclus, max exclus). */
function sequence(values) {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)];
}

test('rollDice respecte le nombre de dés, les faces et le modificateur', () => {
  const roll = rollDice('2d6 + 3');
  assert.equal(roll.results.length, 2);
  assert.equal(roll.modifier, 3);
  assert.equal(roll.formula, '2d6+3');
  assert.ok(roll.results.every((value) => value >= 1 && value <= 6));
  assert.equal(roll.total, roll.results[0] + roll.results[1] + 3);
});

test('rollDice accepte la notation abrégée d20', () => {
  const roll = rollDice('d20');
  assert.equal(roll.results.length, 1);
  assert.ok(roll.total >= 1 && roll.total <= 20);
});

test('rollDice refuse les formules invalides ou excessives', () => {
  assert.throws(() => rollDice('fireball'), /Formule invalide/);
  assert.throws(() => rollDice('51d6'), /maximum 50 dés/);
  assert.throws(() => rollDice('1d1'), /entre 2 et 1000 faces/);
});

test('rollDice lance plusieurs groupes de dés différents', () => {
  const roll = rollDice('1d10 + 1d8');
  assert.equal(roll.formula, '1d10+1d8');
  assert.equal(roll.groups.length, 2);
  assert.deepEqual(roll.groups.map((group) => [group.count, group.sides, group.sign]), [[1, 10, 1], [1, 8, 1]]);
  assert.equal(roll.results.length, 2);
  assert.equal(roll.modifier, 0);
  assert.ok(roll.groups[0].results[0] >= 1 && roll.groups[0].results[0] <= 10);
  assert.ok(roll.groups[1].results[0] >= 1 && roll.groups[1].results[0] <= 8);
  assert.equal(roll.total, roll.results[0] + roll.results[1]);
});

test('rollDice combine groupes multiples et modificateur', () => {
  const roll = rollDice('2d6+1d8+3');
  assert.equal(roll.formula, '2d6+1d8+3');
  assert.equal(roll.results.length, 3);
  assert.equal(roll.modifier, 3);
  assert.equal(roll.total, roll.results[0] + roll.results[1] + roll.results[2] + 3);
});

test('rollDice gère les signes négatifs sur les groupes et les constantes', () => {
  const roll = rollDice('1d20+1d4-2');
  assert.equal(roll.formula, '1d20+1d4-2');
  assert.equal(roll.modifier, -2);
  assert.equal(roll.groups[1].sign, 1);
  assert.equal(roll.total, roll.results[0] + roll.results[1] - 2);

  const subtracted = rollDice('2d6-1d4');
  assert.equal(subtracted.formula, '2d6-1d4');
  assert.equal(subtracted.groups[1].sign, -1);
  assert.equal(subtracted.total, subtracted.results[0] + subtracted.results[1] - subtracted.results[2]);
});

test('rollDice limite le total de dés tous groupes confondus', () => {
  assert.throws(() => rollDice('30d6+30d6'), /maximum 50 dés/);
  assert.throws(() => rollDice('1d10+1d1001'), /entre 2 et 1000 faces/);
});

test('rollDice refuse les termes collés sans opérateur ou sans dé', () => {
  assert.throws(() => rollDice('1d6d8'), /Formule invalide/);
  assert.throws(() => rollDice('123d6'), /Formule invalide/);
  assert.throws(() => rollDice('5'), /Formule invalide/);
  assert.throws(() => rollDice('1d20+'), /Formule invalide/);
});

test('dé explosif « e » : le maximum déclenche UNE relance ajoutée au total', () => {
  const roll = rollDice('1d6e', sequence([6, 4]));
  assert.deepEqual(roll.results, [6, 4]);
  assert.equal(roll.total, 10);
  assert.equal(roll.groups[0].explosive, 'once');
  assert.equal(roll.groups[0].count, 1, 'count reste le nombre de dés déclarés');
  assert.equal(roll.formula, '1d6e', 'le suffixe est préservé dans la formule canonique');
});

test('dé explosif « e » : la relance n’est PAS explosive elle-même', () => {
  // Le dé fait 6 puis la relance fait 6 aussi : on s’arrête là (une seule relance).
  const roll = rollDice('1d6e', sequence([6, 6, 1]));
  assert.deepEqual(roll.results, [6, 6], 'pas de seconde relance malgré le second maximum');
  assert.equal(roll.total, 12);
});

test('dé explosif « e » : pas de maximum, pas de relance', () => {
  const roll = rollDice('1d6e', sequence([3]));
  assert.deepEqual(roll.results, [3]);
  assert.equal(roll.total, 3);
});

test('dé explosif à répétition « E » : relance tant que le maximum sort', () => {
  const roll = rollDice('1d6E', sequence([6, 6, 6, 2]));
  assert.deepEqual(roll.results, [6, 6, 6, 2]);
  assert.equal(roll.total, 20);
  assert.equal(roll.groups[0].explosive, 'repeat');
  assert.equal(roll.formula, '1d6E');
});

test('dé explosif à répétition « E » : s’arrête dès qu’un résultat n’est pas le maximum', () => {
  const roll = rollDice('1d6E', sequence([6, 1, 6]));
  assert.deepEqual(roll.results, [6, 1], 'la séquence s’arrête au premier non-maximum');
  assert.equal(roll.total, 7);
});

test('dé explosif à répétition « E » : plafond de sécurité sur les relances', () => {
  const roll = rollDice('1d6E', () => 6);
  assert.equal(roll.results.length, MAX_EXPLOSION_ROLLS, 'boucle bornée même avec des maximums infinis');
  assert.ok(roll.results.every((value) => value === 6));
  assert.equal(roll.total, 6 * MAX_EXPLOSION_ROLLS);
});

test('dés explosifs : plusieurs dés et groupes, signes et modificateur', () => {
  // 2d6e : dé 1 fait 6 puis relance 1 ; dé 2 fait 6 puis relance 2.
  const roll = rollDice('2d6e', sequence([6, 1, 6, 2]));
  assert.deepEqual(roll.results, [6, 1, 6, 2]);
  assert.equal(roll.groups[0].count, 2);
  assert.equal(roll.total, 15);

  // Groupe soustrait : toutes les relances sont soustraites aussi.
  const subtracted = rollDice('1d20-1d6e', sequence([10, 6, 3]));
  assert.equal(subtracted.groups[1].sign, -1);
  assert.equal(subtracted.total, 10 - 6 - 3);

  // Modificateur et formule canonique avec suffixe.
  const withModifier = rollDice('1d6E + 2', sequence([6, 5]));
  assert.equal(withModifier.formula, '1d6E+2');
  assert.equal(withModifier.modifier, 2);
  assert.equal(withModifier.total, 6 + 5 + 2);

  // Mélange explosif et normal.
  const mixed = rollDice('1d6e+1d8', sequence([6, 2, 7]));
  assert.deepEqual(mixed.results, [6, 2, 7]);
  assert.equal(mixed.groups[0].explosive, 'once');
  assert.equal(mixed.groups[1].explosive, undefined, 'groupe normal sans marqueur');
  assert.equal(mixed.formula, '1d6e+1d8');
});

test('dés explosifs : notation abrégée et formules invalides refusées', () => {
  const abbreviated = rollDice('d6e', sequence([6, 2]));
  assert.deepEqual(abbreviated.results, [6, 2]);
  assert.equal(abbreviated.formula, '1d6e');

  assert.throws(() => rollDice('1d6ee'), /Formule invalide/);
  assert.throws(() => rollDice('1d6E+'), /Formule invalide/);
  assert.throws(() => rollDice('1d6x'), /Formule invalide/);
  assert.throws(() => rollDice('e'), /Formule invalide/);
  assert.throws(() => rollDice('1d6e2'), /Formule invalide/);
});
