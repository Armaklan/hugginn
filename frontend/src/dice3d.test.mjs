import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Quaternion, Vector3 } from 'three';

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-dice3d-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'diceMath.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./dice3d/diceMath.ts', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
const {
  buildDie, basisQuaternion, describeRollDice, faceUpQuaternion, hashString, mulberry32, contrastTextColor, MAX_ANIMATED_DICE,
} = await import(pathToFileURL(outfile).href);
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); });

const unitLength = (vector) => Math.hypot(vector[0], vector[1], vector[2]);

test('chaque type de dé expose le bon nombre de faces numérotées de 1 à N', () => {
  for (const [sides, expected] of [[4, 4], [6, 6], [8, 8], [10, 10], [12, 12], [20, 20]]) {
    const die = buildDie(sides);
    assert.equal(die.sides, sides);
    assert.equal(die.faces.length, expected, `d${sides} doit avoir ${expected} faces`);
    assert.deepEqual(die.faces.map((face) => face.value).sort((a, b) => a - b), Array.from({ length: expected }, (_, index) => index + 1));
    for (const face of die.faces) {
      assert.ok(Math.abs(unitLength(face.normal) - 1) < 1e-6, `normale unitaire sur d${sides}`);
      assert.ok(face.triangles.length >= 1);
      assert.equal(face.triangles[0].length, 3);
    }
    assert.ok(die.radius > 0.5 && die.radius <= 1.000001, `rayon normalisé sur d${sides} (obtenu ${die.radius})`);
  }
});

test('le d10 est un trapézoèdre : 10 faces cerf-volant de 2 triangles coplanaires', () => {
  const die = buildDie(10);
  assert.equal(die.faces.length, 10);
  for (const face of die.faces) {
    assert.equal(face.triangles.length, 2, 'chaque cerf-volant est split en 2 triangles');
    const [t1, t2] = face.triangles;
    const n1 = new Vector3(...t1[0]).cross(new Vector3(...t1[1])).normalize();
    // Les deux triangles doivent être coplanaires (même normale à 1e-3 près).
    const a1 = new Vector3(...t1[1]).sub(new Vector3(...t1[0]));
    const b1 = new Vector3(...t1[2]).sub(new Vector3(...t1[0]));
    const normal1 = a1.cross(b1).normalize();
    const a2 = new Vector3(...t2[1]).sub(new Vector3(...t2[0]));
    const b2 = new Vector3(...t2[2]).sub(new Vector3(...t2[0]));
    const normal2 = a2.cross(b2).normalize();
    assert.ok(normal1.dot(normal2) > 0.999, 'triangles coplanaires');
    assert.ok(Math.abs(normal1.dot(new Vector3(...face.normal))) > 0.999, 'normale de face cohérente');
    void n1;
  }
});

test('le d10 a des proportions réalistes (aussi haut que large, pas étiré)', () => {
  const die = buildDie(10);
  const vertices = die.faces.flatMap((face) => face.triangles.flat());
  const height = Math.max(...vertices.map((v) => v[1])) - Math.min(...vertices.map((v) => v[1]));
  const width = 2 * Math.max(...vertices.map((v) => Math.hypot(v[0], v[2])));
  const ratio = height / width;
  assert.ok(ratio > 0.8 && ratio < 1.25, `ratio hauteur/largeur du d10 doit être ≈ 1 (obtenu ${ratio.toFixed(3)})`);
});

test('faceUpQuaternion amène chaque face vers le haut (+Y)', () => {
  for (const sides of [4, 6, 8, 10, 12, 20]) {
    const die = buildDie(sides);
    for (const face of die.faces) {
      const [x, y, z, w] = faceUpQuaternion(face.normal, 0.7);
      const quaternion = new Quaternion(x, y, z, w);
      const rotated = new Vector3(...face.normal).applyQuaternion(quaternion);
      assert.ok(rotated.y > 0.9999, `d${sides} face ${face.value} doit pointer vers +Y (y=${rotated.y})`);
      assert.ok(Math.abs(rotated.x) < 1e-3 && Math.abs(rotated.z) < 1e-3);
    }
  }
});

test('basisQuaternion oriente la face vers la cible avec le numéro droit à l’écran', () => {
  // Direction approximative « vers la caméra » (caméra surélevée, côté +Z).
  const target = new Vector3(0, 0.64, 0.77).normalize();
  const worldUp = new Vector3(0, 1, 0);
  const screenUp = worldUp.clone().addScaledVector(target, -worldUp.dot(target)).normalize();
  for (const sides of [4, 6, 8, 10, 12, 20]) {
    const die = buildDie(sides);
    for (const face of die.faces) {
      const normal = new Vector3(...face.normal);
      // Haut local quelconque, perpendiculaire à la normale (comme un décalque).
      const ref = Math.abs(normal.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
      const upLocal = ref.clone().addScaledVector(normal, -ref.dot(normal)).normalize();
      const [x, y, z, w] = basisQuaternion(
        face.normal,
        [upLocal.x, upLocal.y, upLocal.z],
        [target.x, target.y, target.z],
        [screenUp.x, screenUp.y, screenUp.z],
      );
      const quaternion = new Quaternion(x, y, z, w);
      assert.ok(Math.abs(quaternion.length() - 1) < 1e-6, 'quaternion unitaire');
      const rotatedNormal = normal.clone().applyQuaternion(quaternion);
      const rotatedUp = upLocal.clone().applyQuaternion(quaternion);
      assert.ok(rotatedNormal.distanceTo(target) < 1e-6, `d${sides} face ${face.value} : normale vers la cible`);
      assert.ok(rotatedUp.distanceTo(screenUp) < 1e-6, `d${sides} face ${face.value} : numéro droit à l’écran`);
    }
  }
});

test('le RNG seedé est déterministe : tous les clients voient le même lancer', () => {
  const a = mulberry32(hashString('roll-abc'));
  const b = mulberry32(hashString('roll-abc'));
  const c = mulberry32(hashString('roll-other'));
  const sequenceA = Array.from({ length: 8 }, () => a());
  const sequenceB = Array.from({ length: 8 }, () => b());
  const sequenceC = Array.from({ length: 8 }, () => c());
  assert.deepEqual(sequenceA, sequenceB);
  assert.notDeepEqual(sequenceA, sequenceC);
  assert.ok(sequenceA.every((value) => value >= 0 && value < 1));
  assert.equal(hashString('roll-abc'), hashString('roll-abc'));
});

test('describeRollDice décompose les groupes multi-dés avec leurs signes', () => {
  const roll = {
    groups: [
      { count: 1, sides: 10, sign: 1, results: [7] },
      { count: 1, sides: 8, sign: 1, results: [3] },
      { count: 2, sides: 6, sign: -1, results: [4, 5] },
    ],
    results: [7, 3, 4, 5],
  };
  const { dice, overflow } = describeRollDice(roll);
  assert.equal(overflow, 0);
  assert.deepEqual(dice.map((die) => [die.sides, die.value, die.label, die.sign]), [
    [10, 7, '7', 1],
    [8, 3, '3', 1],
    [6, 4, '4', -1],
    [6, 5, '5', -1],
  ]);
});

test('describeRollDice anime tous les dés bruts des jets avec conservation ou comptage', () => {
  const roll = {
    groups: [{ count: 3, sides: 10, sign: 1, results: [4, 9, 7], operator: 'g', operand: 1, keptResults: [9], total: 9 }],
    results: [4, 9, 7],
  };
  const { dice, overflow } = describeRollDice(roll);
  assert.equal(overflow, 0);
  assert.deepEqual(dice.map((die) => [die.sides, die.value, die.label]), [[10, 4, '4'], [10, 9, '9'], [10, 7, '7']]);
});

test('describeRollDice transforme un d100 en deux d10 (dizaines + unités)', () => {
  const roll = (value) => ({ groups: [{ count: 1, sides: 100, sign: 1, results: [value] }] });
  assert.deepEqual(describeRollDice(roll(47)).dice.map((die) => [die.value, die.label]), [[5, '40'], [7, '7']]);
  assert.deepEqual(describeRollDice(roll(10)).dice.map((die) => [die.value, die.label]), [[2, '10'], [10, '0']]);
  assert.deepEqual(describeRollDice(roll(7)).dice.map((die) => [die.value, die.label]), [[1, '00'], [7, '7']]);
  assert.deepEqual(describeRollDice(roll(100)).dice.map((die) => [die.value, die.label]), [[1, '00'], [10, '0']]);
  // Chaque valeur extraite doit correspondre à une face existante du d10.
  const die = buildDie(10);
  for (const value of [1, 7, 10, 47, 100]) {
    for (const spec of describeRollDice(roll(value)).dice) {
      assert.ok(die.faces.some((face) => face.value === spec.value), `face ${spec.value} existe sur le d10`);
    }
  }
});

test('describeRollDice plafonne le nombre de dés animés et compte le reste', () => {
  const roll = { groups: [{ count: 50, sides: 6, sign: 1, results: Array.from({ length: 50 }, (_, index) => (index % 6) + 1) }] };
  const { dice, overflow } = describeRollDice(roll);
  assert.equal(dice.length, MAX_ANIMATED_DICE);
  assert.equal(overflow, 50 - MAX_ANIMATED_DICE);
  assert.deepEqual(describeRollDice({ results: [1, 2] }), { dice: [], overflow: 0 });
});

test('contrastTextColor choisit un texte lisible selon la luminosité', () => {
  assert.equal(contrastTextColor('#ffffff'), '#1a1c22');
  assert.equal(contrastTextColor('#d7b46a'), '#1a1c22');
  assert.equal(contrastTextColor('#1a1c22'), '#ffffff');
  assert.equal(contrastTextColor('#5b8dd9'), '#ffffff');
  assert.equal(contrastTextColor('invalide'), '#ffffff');
});

test('describeRollDice propage la couleur imposée de chaque groupe à ses dés', () => {
  const roll = {
    groups: [
      { count: 1, sides: 10, sign: 1, results: [7], color: '#000000' },
      { count: 1, sides: 10, sign: 1, results: [3], color: '#ffffff' },
      { count: 2, sides: 6, sign: 1, results: [4, 5] },
    ],
  };
  const { dice } = describeRollDice(roll);
  assert.deepEqual(dice.map((die) => die.color), ['#000000', '#ffffff', undefined, undefined]);
  // Un d100 coloré propage aussi sa couleur aux deux d10 dérivés.
  const percentile = describeRollDice({ groups: [{ count: 1, sides: 100, sign: 1, results: [47], color: '#123456' }] });
  assert.deepEqual(percentile.dice.map((die) => die.color), ['#123456', '#123456']);
});

test('describeRollDice anime les dés à faces 0..N-1 (zeroBased) : le 0 vaut 0', () => {
  const roll = (results) => ({
    groups: [
      { count: 1, sides: 10, sign: 1, results: [results[0]], zeroBased: true, color: '#000000', role: 'yin' },
      { count: 1, sides: 10, sign: 1, results: [results[1]], zeroBased: true, color: '#ffffff', role: 'yang' },
    ],
  });
  // Résultat 0 : la face 10 du d10 porte le libellé « 0 ».
  const doubleZero = describeRollDice(roll([0, 0])).dice;
  assert.deepEqual(doubleZero.map((die) => [die.value, die.label, die.zeroBased]), [[10, '0', true], [10, '0', true]]);
  // Résultats 1..9 : la face porte la valeur, le libellé reste la valeur brute.
  const mixte = describeRollDice(roll([0, 5])).dice;
  assert.deepEqual(mixte.map((die) => [die.value, die.label]), [[10, '0'], [5, '5']]);
  // Chaque valeur extraite correspond à une face existante du d10.
  const die = buildDie(10);
  for (const spec of [...doubleZero, ...mixte]) {
    assert.ok(die.faces.some((face) => face.value === spec.value), `face ${spec.value} existe`);
  }
  // Sans zeroBased, le comportement historique est préservé.
  const classique = describeRollDice({ groups: [{ count: 1, sides: 10, sign: 1, results: [10] }] }).dice;
  assert.deepEqual(classique.map((die) => [die.value, die.label, die.zeroBased]), [[10, '10', undefined]]);
});
