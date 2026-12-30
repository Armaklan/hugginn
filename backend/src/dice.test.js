import test from 'node:test';
import assert from 'node:assert/strict';
import { rollDice } from './dice.js';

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
