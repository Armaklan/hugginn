import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectAttachedLinkIds,
  computeLinkGeometry,
  getAnchorPoint,
  isEllipseElement,
} from '../../shared/linkGeometry.js';

const bounds = (minX, minY, maxX, maxY) => ({ minX, minY, maxX, maxY });
const resolverOf = (descriptors) => (id) => descriptors[id] || null;
const rectA = { bounds: bounds(0, 0, 100, 100), ellipse: false };
const rectB = { bounds: bounds(300, 0, 400, 100), ellipse: false };

test('ancrage : rectangle aux directions cardinales et diagonale', () => {
  const box = bounds(0, 0, 100, 50);
  assert.deepEqual(getAnchorPoint(box, false, 1, 0), { x: 100, y: 25 });
  assert.deepEqual(getAnchorPoint(box, false, 0, 1), { x: 50, y: 50 });
  const diagonal = getAnchorPoint(box, false, 1, 1);
  assert.ok(Math.abs(diagonal.x - 75) < 1e-9 && Math.abs(diagonal.y - 50) < 1e-9);
});

test('ancrage : ellipse inscrite pour les jetons', () => {
  assert.equal(isEllipseElement({ type: 'token', data: {} }), true);
  assert.equal(isEllipseElement({ type: 'shape', data: { shape: 'ellipse' } }), true);
  assert.equal(isEllipseElement({ type: 'note', data: {} }), false);
  const diagonal = getAnchorPoint(bounds(0, 0, 100, 100), true, 1, 1);
  assert.ok(Math.abs(Math.hypot(diagonal.x - 50, diagonal.y - 50) - 50) < 1e-9);
});

test('géométrie : lien droit entre deux rectangles', () => {
  const geometry = computeLinkGeometry({ data: { from: 'a', to: 'b', curve: 0 } }, resolverOf({ a: rectA, b: rectB }));
  assert.ok(geometry);
  assert.deepEqual(geometry.start, { x: 100, y: 50 });
  assert.deepEqual(geometry.end, { x: 300, y: 50 });
  assert.equal(geometry.path, 'M 100 50 Q 200 50 300 50');
  assert.deepEqual(geometry.labelPoint, { x: 200, y: 50 });
});

test('géométrie : courbure signée et libellé à mi-courbe', () => {
  const geometry = computeLinkGeometry({ data: { from: 'a', to: 'b', curve: 0.5 } }, resolverOf({ a: rectA, b: rectB }));
  assert.deepEqual(geometry.control, { x: 200, y: 150 });
  assert.deepEqual(geometry.labelPoint, { x: 200, y: 100 });
  const flipped = computeLinkGeometry({ data: { from: 'a', to: 'b', curve: -0.5 } }, resolverOf({ a: rectA, b: rectB }));
  assert.deepEqual(flipped.control, { x: 200, y: -50 });
});

test('géométrie : flèches aux deux bouts, trait tronqué sous les pointes', () => {
  const geometry = computeLinkGeometry(
    { data: { from: 'a', to: 'b', curve: 0, arrowFrom: true, arrowTo: true } },
    resolverOf({ a: rectA, b: rectB }),
  );
  assert.deepEqual(geometry.toArrow.tip, { x: 300, y: 50 });
  assert.deepEqual(geometry.fromArrow.tip, { x: 100, y: 50 });
  assert.ok(geometry.toArrow.points[1][0] < 300);
  assert.ok(geometry.fromArrow.points[1][0] > 100);
  assert.notEqual(geometry.path, 'M 100 50 Q 200 50 300 50');
});

test('géométrie : bornes incluent renflement et libellé', () => {
  const straight = computeLinkGeometry({ data: { from: 'a', to: 'b', curve: 0 } }, resolverOf({ a: rectA, b: rectB }));
  const curved = computeLinkGeometry({ data: { from: 'a', to: 'b', curve: 0.5, label: 'Menace' } }, resolverOf({ a: rectA, b: rectB }));
  assert.ok(curved.bounds.maxY > straight.bounds.maxY + 40);
  assert.ok(curved.bounds.minX < 170 && curved.bounds.maxX > 230);
});

test('géométrie : cas dégénérés retournent null', () => {
  const resolve = resolverOf({ a: rectA, b: rectB });
  assert.equal(computeLinkGeometry({ data: { from: 'a', to: 'inconnu' } }, resolve), null);
  assert.equal(computeLinkGeometry({ data: { from: 'a', to: 'a' } }, resolve), null);
  assert.equal(computeLinkGeometry({ data: {} }, resolve), null);
  assert.equal(computeLinkGeometry(null, resolve), null);
});

test('collectAttachedLinkIds : liens touchant les ids donnés', () => {
  const elements = [
    { id: 'a', type: 'token', data: {} },
    { id: 'l1', type: 'link', data: { from: 'a', to: 'b' } },
    { id: 'l2', type: 'link', data: { from: 'b', to: 'c' } },
    { id: 'n', type: 'note', data: { from: 'a' } },
  ];
  assert.deepEqual(collectAttachedLinkIds(elements, ['a']), ['l1']);
  assert.deepEqual(collectAttachedLinkIds(elements, ['b']).sort(), ['l1', 'l2']);
  assert.deepEqual(collectAttachedLinkIds(elements, ['l1']), []);
  assert.deepEqual(collectAttachedLinkIds(elements, []), []);
});
