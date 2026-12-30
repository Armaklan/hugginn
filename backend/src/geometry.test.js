import test from 'node:test';
import assert from 'node:assert/strict';
import { expandBoardForElement, normalizeBoard } from './geometry.js';

const board = () => normalizeBoard({ width: 1600, height: 1000 });
const element = (patch) => ({ id: 'test', type: 'image', x: 0, y: 0, width: 100, height: 100, rotation: 0, data: {}, ...patch });

test('le board s’étend à droite et en bas avec une marge', () => {
  const result = expandBoardForElement(board(), element({ x: 1700, y: 1200, width: 200, height: 100 }));
  assert.equal(result.bounds.minX, 0);
  assert.equal(result.bounds.minY, 0);
  assert.equal(result.bounds.maxX, 1980);
  assert.equal(result.bounds.maxY, 1380);
});

test('le board s’étend dans les coordonnées négatives', () => {
  const result = expandBoardForElement(board(), element({ x: -500, y: -300 }));
  assert.equal(result.bounds.minX, -580);
  assert.equal(result.bounds.minY, -380);
  assert.equal(result.bounds.maxX, 1600);
  assert.equal(result.bounds.maxY, 1000);
});

test('aucune limite arbitraire ne plaque les grandes coordonnées', () => {
  const result = expandBoardForElement(board(), element({ x: 1000000, y: -1000000, width: 5000, height: 4000 }));
  assert.equal(result.bounds.maxX, 1005080);
  assert.equal(result.bounds.minY, -1000080);
});

test('les bornes ne rétrécissent pas quand un élément revient dans la zone initiale', () => {
  const expanded = expandBoardForElement(board(), element({ x: 2000, y: 0 }));
  const movedBack = expandBoardForElement(expanded, element({ x: 10, y: 10 }));
  assert.equal(movedBack.bounds.maxX, expanded.bounds.maxX);
});

test('les points d’un dessin hors carte étendent aussi le board', () => {
  const result = expandBoardForElement(board(), element({ type: 'draw', data: { strokeWidth: 4, points: [[20, 20], [-200, 1400]] } }));
  assert.equal(result.bounds.minX, -282);
  assert.equal(result.bounds.maxY, 1482);
});
