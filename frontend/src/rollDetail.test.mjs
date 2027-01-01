import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

async function loadTypeScriptModule(relativePath) {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(relativePath, import.meta.url))],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const source = Buffer.from(result.outputFiles[0].text).toString('base64');
  return import(`data:text/javascript;base64,${source}`);
}

const { rollDetail } = await loadTypeScriptModule('./rollDetail.ts');

const baseRoll = { id: 'r1', author: 'Alice', avatar: '', color: '#fff', formula: '2d6+3', results: [4, 5], modifier: 3, total: 12, createdAt: '' };

test('rollDetail détaille les groupes classiques avec signes et modificateur', () => {
  const roll = {
    ...baseRoll,
    groups: [
      { count: 2, sides: 6, sign: 1, results: [4, 5] },
      { count: 1, sides: 4, sign: -1, results: [2] },
    ],
    modifier: 3,
  };
  assert.equal(rollDetail(roll), '2d6 [4, 5] − 1d4 [2] + 3');
});

test('rollDetail rappelle les suffixes explosifs et les opérateurs de conservation', () => {
  const explosive = { ...baseRoll, groups: [{ count: 1, sides: 6, sign: 1, results: [6, 4], explosive: 'once' }], modifier: 0 };
  assert.equal(rollDetail(explosive), '1d6e [6, 4]');

  const kept = { ...baseRoll, groups: [{ count: 3, sides: 10, sign: 1, results: [4, 9, 7], operator: 'g', operand: 1, keptResults: [9] }], modifier: 0 };
  assert.equal(rollDetail(kept), '3d10g1 [4, 9, 7] → conservé [9]');

  const keptMany = { ...baseRoll, groups: [{ count: 3, sides: 10, sign: 1, results: [9, 2, 5], operator: 'l', operand: 2, keptResults: [2, 5] }], modifier: 0 };
  assert.equal(rollDetail(keptMany), '3d10l2 [9, 2, 5] → conservés [2, 5]');
});

test('rollDetail compte les réussites des comparaisons strictes', () => {
  const counted = { ...baseRoll, groups: [{ count: 3, sides: 10, sign: 1, results: [7, 8, 10], operator: '>', operand: 7, matchedResults: [8, 10] }], modifier: 0 };
  assert.equal(rollDetail(counted), '3d10>7 [7, 8, 10] → 2 réussites [8, 10]');

  const none = { ...baseRoll, groups: [{ count: 2, sides: 10, sign: 1, results: [1, 2], operator: '<', operand: 6, matchedResults: [1, 2] }], modifier: 0 };
  assert.equal(rollDetail(none), '2d10<6 [1, 2] → 2 réussites [1, 2]');
});

test('rollDetail présente les jets de systèmes déclaratifs avec leurs rôles (drapeaux en badges séparés)', () => {
  const qin = {
    ...baseRoll,
    formula: 'dQin',
    system: 'dQin',
    results: [7, 3],
    modifier: 0,
    total: 4,
    groups: [
      { count: 1, sides: 10, sign: 1, results: [7], role: 'yin', label: 'Yin', zeroBased: true, color: '#000000' },
      { count: 1, sides: 10, sign: 1, results: [3], role: 'yang', label: 'Yang', zeroBased: true, color: '#ffffff' },
    ],
    flags: [{ id: 'yin-dominant', label: 'Yin dominant' }],
  };
  assert.equal(rollDetail(qin), 'Yin [7] + Yang [3]', 'les drapeaux ne sont pas dans le texte : badges RollFlags');

  const critique = { ...qin, results: [5, 5], total: 0, groups: [
    { count: 1, sides: 10, sign: 1, results: [5], role: 'yin', label: 'Yin', zeroBased: true },
    { count: 1, sides: 10, sign: 1, results: [5], role: 'yang', label: 'Yang', zeroBased: true },
  ], flags: [{ id: 'critique', label: 'Réussite critique' }] };
  assert.equal(rollDetail(critique), 'Yin [5] + Yang [5]');

  // Modificateur sur un jet de système.
  const avecBonus = { ...qin, modifier: 2, total: 6 };
  assert.equal(rollDetail(avecBonus), 'Yin [7] + Yang [3] + 2');
});

test('rollDetail gère les anciens jets sans groupes et les modificateurs négatifs', () => {
  const legacy = { ...baseRoll, formula: '1d20 + 5', results: [16], modifier: 5, total: 21, groups: undefined };
  assert.equal(rollDetail(legacy), '[16] +5');

  const negative = { ...baseRoll, results: [16], modifier: -2, total: 14, groups: undefined };
  assert.equal(rollDetail(negative), '[16] -2');
});
