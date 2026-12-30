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
