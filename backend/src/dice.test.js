import test from 'node:test';
import assert from 'node:assert/strict';
import { rollDice, rollFormula, MAX_EXPLOSION_ROLLS } from './dice.js';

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

test('les suffixes g et l conservent les dés demandés sans perdre les résultats bruts', () => {
  const highest = rollDice('3d10g1', sequence([4, 9, 7]));
  assert.deepEqual(highest.results, [4, 9, 7]);
  assert.deepEqual(highest.groups[0].keptResults, [9]);
  assert.equal(highest.groups[0].operator, 'g');
  assert.equal(highest.groups[0].operand, 1);
  assert.equal(highest.groups[0].total, 9);
  assert.equal(highest.total, 9);
  assert.equal(highest.formula, '3d10g1');

  const lowest = rollDice('3d10l2', sequence([9, 2, 5]));
  assert.deepEqual(lowest.results, [9, 2, 5]);
  assert.deepEqual(lowest.groups[0].keptResults, [2, 5]);
  assert.equal(lowest.groups[0].operator, 'l');
  assert.equal(lowest.groups[0].operand, 2);
  assert.equal(lowest.total, 7);

  const ties = rollDice('4d10g2', sequence([8, 8, 3, 8]));
  assert.deepEqual(ties.groups[0].keptResults, [8, 8], 'les égalités conservent exactement le nombre demandé');
  assert.equal(ties.total, 16);
});

test('les comparaisons comptent les dés avec des seuils stricts', () => {
  const above = rollDice('3d10>7', sequence([7, 8, 10]));
  assert.deepEqual(above.results, [7, 8, 10]);
  assert.deepEqual(above.groups[0].matchedResults, [8, 10], '7 n’est pas supérieur à 7');
  assert.equal(above.groups[0].operator, '>');
  assert.equal(above.groups[0].operand, 7);
  assert.equal(above.total, 2);

  const below = rollDice('3d10<6', sequence([5, 6, 1]));
  assert.deepEqual(below.groups[0].matchedResults, [5, 1], '6 n’est pas inférieur à 6');
  assert.equal(below.groups[0].operator, '<');
  assert.equal(below.groups[0].operand, 6);
  assert.equal(below.total, 2);
  assert.equal(rollDice('3d10>7', sequence([1, 2, 3])).total, 0);
  assert.equal(rollDice('3d10<6', sequence([6, 7, 8])).total, 0);
});

test('les nouveaux opérateurs se combinent aux groupes, signes et modificateurs', () => {
  const mixed = rollDice('2d6+3d10g1-1', sequence([4, 5, 2, 9, 7]));
  assert.equal(mixed.formula, '2d6+3d10g1-1');
  assert.equal(mixed.total, 17, '4 + 5 + max(2, 9, 7) - 1');

  const subtracted = rollDice('1d20-3d10l2', sequence([10, 9, 2, 5]));
  assert.equal(subtracted.total, 3, '10 - (2 + 5)');

  const counted = rollDice('3d10>7+2', sequence([8, 7, 9]));
  assert.equal(counted.total, 4, '2 dés comptés + 2');

  const explosive = rollDice('2d6eg1', sequence([6, 1, 4]));
  assert.deepEqual(explosive.results, [6, 1, 4]);
  assert.deepEqual(explosive.groups[0].keptResults, [6]);
  assert.equal(explosive.total, 6);
  assert.equal(explosive.formula, '2d6eg1');
});

test('les opérateurs de conservation et de comptage refusent les paramètres invalides', () => {
  for (const formula of ['0d10', '0d10g1', '3d10g0', '3d10g4', '3d10l0', '3d10l4', '3d10g', '3d10>', '3d10<', '3d10>>7', '3d10g1e']) {
    assert.throws(() => rollDice(formula), /Formule invalide/, formula);
  }
});

// --- Couleurs imposées (#rrggbb) ---------------------------------------------

test('le suffixe #rrggbb colore un groupe de dés et reste dans la formule canonique', () => {
  const roll = rollDice('1d10#FF0000', sequence([7]));
  assert.equal(roll.groups[0].color, '#ff0000', 'la couleur est normalisée en minuscules');
  assert.equal(roll.formula, '1d10#ff0000');
  assert.equal(roll.total, 7);

  const mixed = rollDice('1d10#000000+1d10#ffffff+2d6', sequence([1, 2, 3, 4]));
  assert.deepEqual(mixed.groups.map((group) => group.color), ['#000000', '#ffffff', undefined]);
  assert.equal(mixed.formula, '1d10#000000+1d10#ffffff+2d6');
  assert.equal(mixed.total, 10);
});

test('la couleur se combine aux autres suffixes (explosion, conservation, comptage)', () => {
  const explosive = rollDice('1d6e#00ff00', sequence([6, 4]));
  assert.equal(explosive.groups[0].color, '#00ff00');
  assert.equal(explosive.groups[0].explosive, 'once');
  assert.equal(explosive.formula, '1d6e#00ff00');

  const kept = rollDice('3d10g1#123456', sequence([4, 9, 7]));
  assert.equal(kept.groups[0].color, '#123456');
  assert.equal(kept.groups[0].operator, 'g');
  assert.deepEqual(kept.groups[0].keptResults, [9]);
  assert.equal(kept.formula, '3d10g1#123456');

  const counted = rollDice('3d10>7#abcdef', sequence([8, 7, 9]));
  assert.equal(counted.groups[0].color, '#abcdef');
  assert.equal(counted.total, 2);
});

test('les couleurs invalides sont refusées', () => {
  for (const formula of ['1d10#12345', '1d10#1234567', '1d10#gggggg', '1d10#', '1d10 #ff0000 x', '1d10#ff0000#00ff00']) {
    assert.throws(() => rollDice(formula), /Formule invalide/, formula);
  }
});

// --- Systèmes de dés déclaratifs (rollFormula) --------------------------------

/** Système Qin : 2d10 (Yin noir, Yang blanc) à faces 0..9, différence absolue,
 *  doubles = critique (sauf double 0 = échec critique). */
const QIN_SYSTEM = {
  id: 'dQin',
  label: 'Qin — Yin/Yang',
  dice: [
    { role: 'yin', count: 1, sides: 10, min: 0, color: '#000000', label: 'Yin' },
    { role: 'yang', count: 1, sides: 10, min: 0, color: '#ffffff', label: 'Yang' },
  ],
  result: 'abs(yin - yang)',
  flags: [
    { id: 'critique', label: 'Réussite critique', when: '(yin == yang) * (yin > 0)' },
    { id: 'maladresse', label: 'Échec critique', when: '(yin == yang) * (yin == 0)' },
  ],
};

test('rollFormula lance un système déclaratif : faces 0..N-1, rôles, couleurs', () => {
  const roll = rollFormula('dQin', { systems: [QIN_SYSTEM], random: sequence([7, 3]) });
  assert.equal(roll.system, 'dQin');
  assert.equal(roll.formula, 'dQin');
  assert.equal(roll.total, 4, 'différence absolue |7 - 3|');
  assert.deepEqual(roll.results, [7, 3]);
  assert.equal(roll.groups.length, 2);
  assert.deepEqual(
    roll.groups.map((group) => [group.role, group.label, group.results, group.zeroBased, group.color]),
    [['yin', 'Yin', [7], true, '#000000'], ['yang', 'Yang', [3], true, '#ffffff']],
  );
  assert.equal(roll.flags, undefined, 'aucun drapeau actif');
});

test('rollFormula : le 0 vaut 0 (pas 10) et le double 0 est un échec critique', () => {
  const roll = rollFormula('dQin', { systems: [QIN_SYSTEM], random: sequence([0, 0]) });
  assert.deepEqual(roll.results, [0, 0]);
  assert.equal(roll.total, 0);
  assert.deepEqual(roll.flags, [{ id: 'maladresse', label: 'Échec critique' }]);

  const zeroContreCinq = rollFormula('dQin', { systems: [QIN_SYSTEM], random: sequence([0, 5]) });
  assert.equal(zeroContreCinq.total, 5, '|0 - 5| = 5');
  assert.equal(zeroContreCinq.flags, undefined);
});

test('rollFormula : les doubles (hors 0) sont une réussite critique', () => {
  const roll = rollFormula('dQin', { systems: [QIN_SYSTEM], random: sequence([5, 5]) });
  assert.equal(roll.total, 0, 'la différence de deux dés égaux vaut 0');
  assert.deepEqual(roll.flags, [{ id: 'critique', label: 'Réussite critique' }]);
});

test('rollFormula accepte un modificateur sur le jeton de système', () => {
  const bonus = rollFormula('dQin+2', { systems: [QIN_SYSTEM], random: sequence([7, 3]) });
  assert.equal(bonus.formula, 'dQin+2');
  assert.equal(bonus.modifier, 2);
  assert.equal(bonus.total, 6, '4 + 2');

  const malus = rollFormula('dQin - 3', { systems: [QIN_SYSTEM], random: sequence([1, 4]) });
  assert.equal(malus.formula, 'dQin-3');
  assert.equal(malus.total, 0, '3 - 3');

  // Modificateurs multiples : le cas des expressions de fiches résolues.
  const multiple = rollFormula('dQin+2+0-1', { systems: [QIN_SYSTEM], random: sequence([7, 3]) });
  assert.equal(multiple.modifier, 1);
  assert.equal(multiple.total, 5, '4 + 2 + 0 - 1');
  assert.equal(multiple.formula, 'dQin+1', 'formule canonique avec le modificateur somme');
});

test('rollFormula : jeton inconnu, repli sur le parseur classique', () => {
  assert.throws(() => rollFormula('dInconnu', { systems: [QIN_SYSTEM] }), /Système de dés « dInconnu » inconnu/);
  assert.throws(() => rollFormula('dQin', { systems: [] }), /inconnu dans cette campagne/);

  // Les formules classiques ne sont pas confondues avec des jetons de système.
  const classic = rollFormula('2d6+3', { systems: [QIN_SYSTEM], random: sequence([4, 5]) });
  assert.equal(classic.formula, '2d6+3');
  assert.equal(classic.total, 12);
  assert.equal(classic.system, undefined);
  const abbreviated = rollFormula('d20', { systems: [QIN_SYSTEM], random: sequence([16]) });
  assert.equal(abbreviated.formula, '1d20');
  assert.equal(abbreviated.total, 16);
  // La reconnaissance du jeton est insensible à la casse.
  const upper = rollFormula('DQIN', { systems: [QIN_SYSTEM], random: sequence([2, 6]) });
  assert.equal(upper.system, 'dQin');
  assert.equal(upper.total, 4);
});

test('rollFormula : un rôle à plusieurs dés résout vers la somme de ses dés', () => {
  const system = {
    id: 'dDouble',
    label: 'Double',
    dice: [{ role: 'pool', count: 2, sides: 6, min: 1 }],
    result: 'pool * 2',
    flags: [],
  };
  const roll = rollFormula('dDouble', { systems: [system], random: sequence([3, 4]) });
  assert.deepEqual(roll.results, [3, 4]);
  assert.equal(roll.total, 14, '(3 + 4) * 2');
  assert.equal(roll.groups[0].zeroBased, undefined, 'min=1 : pas de marquage zeroBased');
});
