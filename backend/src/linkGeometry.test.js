import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectAttachedLinkIds,
  computeLinkGeometry,
  getAnchorPoint,
  isEllipseElement,
  LINK_DEFAULT_COLOR,
  LINK_DEFAULT_CURVE,
} from '../../shared/linkGeometry.js';

const bounds = (minX, minY, maxX, maxY) => ({ minX, minY, maxX, maxY });

/** Résolveur simple : descripteurs fixes indexés par id. */
function resolverOf(descriptors) {
  return (id) => descriptors[id] || null;
}

const rectA = { bounds: bounds(0, 0, 100, 100), ellipse: false };
const rectB = { bounds: bounds(300, 0, 400, 100), ellipse: false };

test('ancrage rectangle : au centre des bords dans les directions cardinales', () => {
  const box = bounds(0, 0, 100, 50);
  assert.deepEqual(getAnchorPoint(box, false, 1, 0), { x: 100, y: 25 });
  assert.deepEqual(getAnchorPoint(box, false, -1, 0), { x: 0, y: 25 });
  assert.deepEqual(getAnchorPoint(box, false, 0, 1), { x: 50, y: 50 });
  assert.deepEqual(getAnchorPoint(box, false, 0, -1), { x: 50, y: 0 });
  // Diagonale : intersection avec le bord le plus proche (ici le bas).
  const diagonal = getAnchorPoint(box, false, 1, 1);
  assert.ok(Math.abs(diagonal.x - 75) < 1e-9 && Math.abs(diagonal.y - 50) < 1e-9);
  // Direction nulle : repli sur le centre.
  assert.deepEqual(getAnchorPoint(box, false, 0, 0), { x: 50, y: 25 });
});

test('ancrage ellipse : sur le périmètre de l’ellipse inscrite', () => {
  const box = bounds(0, 0, 100, 100);
  assert.deepEqual(getAnchorPoint(box, true, 1, 0), { x: 100, y: 50 });
  const diagonal = getAnchorPoint(box, true, 1, 1);
  // Sur le cercle de rayon 50 centré en (50, 50).
  assert.ok(Math.abs(Math.hypot(diagonal.x - 50, diagonal.y - 50) - 50) < 1e-9);
});

test('isEllipseElement : jetons et formes ellipse uniquement', () => {
  assert.equal(isEllipseElement({ type: 'token', data: {} }), true);
  assert.equal(isEllipseElement({ type: 'shape', data: { shape: 'ellipse' } }), true);
  assert.equal(isEllipseElement({ type: 'shape', data: { shape: 'rect' } }), false);
  assert.equal(isEllipseElement({ type: 'note', data: {} }), false);
  assert.equal(isEllipseElement(null), false);
});

test('lien droit : ancres sur les bordures, contrôle au milieu, libellé à mi-courbe', () => {
  const geometry = computeLinkGeometry(
    { data: { from: 'a', to: 'b', curve: 0 } },
    resolverOf({ a: rectA, b: rectB }),
  );
  assert.ok(geometry);
  assert.deepEqual(geometry.start, { x: 100, y: 50 });
  assert.deepEqual(geometry.end, { x: 300, y: 50 });
  assert.deepEqual(geometry.control, { x: 200, y: 50 });
  assert.equal(geometry.path, 'M 100 50 Q 200 50 300 50');
  assert.deepEqual(geometry.labelPoint, { x: 200, y: 50 });
  assert.equal(geometry.fromArrow, null);
  assert.equal(geometry.toArrow, null);
  assert.equal(geometry.color, LINK_DEFAULT_COLOR);
});

test('lien courbé : le contrôle est décalé perpendiculairement, le libellé suit la courbe', () => {
  const geometry = computeLinkGeometry(
    { data: { from: 'a', to: 'b', curve: 0.5 } },
    resolverOf({ a: rectA, b: rectB }),
  );
  assert.ok(geometry);
  // Direction (1, 0) : perpendiculaire (0, 1),span = 200 → contrôle à (200, 150).
  assert.deepEqual(geometry.control, { x: 200, y: 150 });
  // Point à t=0.5 : 0.25*start + 0.5*control + 0.25*end.
  assert.deepEqual(geometry.labelPoint, { x: 200, y: 100 });
  // Courbure négative : de l'autre côté.
  const flipped = computeLinkGeometry(
    { data: { from: 'a', to: 'b', curve: -0.5 } },
    resolverOf({ a: rectA, b: rectB }),
  );
  assert.deepEqual(flipped.control, { x: 200, y: -50 });
});

test('courbure par défaut et bornage hors [-1, 1]', () => {
  const fallback = computeLinkGeometry({ data: { from: 'a', to: 'b' } }, resolverOf({ a: rectA, b: rectB }));
  const expected = computeLinkGeometry({ data: { from: 'a', to: 'b', curve: LINK_DEFAULT_CURVE } }, resolverOf({ a: rectA, b: rectB }));
  assert.deepEqual(fallback.control, expected.control);
  const clamped = computeLinkGeometry({ data: { from: 'a', to: 'b', curve: 42 } }, resolverOf({ a: rectA, b: rectB }));
  const maxed = computeLinkGeometry({ data: { from: 'a', to: 'b', curve: 1 } }, resolverOf({ a: rectA, b: rectB }));
  assert.deepEqual(clamped.control, maxed.control);
  const nonNumeric = computeLinkGeometry({ data: { from: 'a', to: 'b', curve: 'beaucoup' } }, resolverOf({ a: rectA, b: rectB }));
  assert.deepEqual(nonNumeric.control, expected.control);
});

test('flèches : polygones orientés et trait tronqué sous la pointe', () => {
  const geometry = computeLinkGeometry(
    { data: { from: 'a', to: 'b', curve: 0, arrowFrom: true, arrowTo: true } },
    resolverOf({ a: rectA, b: rectB }),
  );
  assert.ok(geometry);
  assert.ok(geometry.fromArrow && geometry.toArrow);
  // La flèche d'arrivée pointe vers la cible (+x), celle de départ vers la source (-x).
  assert.deepEqual(geometry.toArrow.tip, { x: 300, y: 50 });
  assert.deepEqual(geometry.fromArrow.tip, { x: 100, y: 50 });
  const toBaseX = geometry.toArrow.points[1][0];
  assert.ok(toBaseX < 300, 'la base de la flèche d’arrivée est avant la pointe');
  const fromBaseX = geometry.fromArrow.points[1][0];
  assert.ok(fromBaseX > 100, 'la base de la flèche de départ est après la pointe');
  // Le tracé ne touche plus les ancres : il est tronqué sous les flèches.
  assert.notEqual(geometry.path, 'M 100 50 Q 200 50 300 50');
  const startMatch = geometry.path.match(/^M ([\d.]+) /);
  assert.ok(Number(startMatch[1]) > 100);
  // Sans flèche, pas de polygone.
  const plain = computeLinkGeometry({ data: { from: 'a', to: 'b', curve: 0 } }, resolverOf({ a: rectA, b: rectB }));
  assert.equal(plain.fromArrow, null);
  assert.equal(plain.toArrow, null);
});

test('bornes : incluent le renflement de la courbe et le libellé', () => {
  const straight = computeLinkGeometry({ data: { from: 'a', to: 'b', curve: 0 } }, resolverOf({ a: rectA, b: rectB }));
  const curved = computeLinkGeometry(
    { data: { from: 'a', to: 'b', curve: 0.5, label: 'Menace' } },
    resolverOf({ a: rectA, b: rectB }),
  );
  // La courbe bombée vers +y dépasse largement le lien droit, sans changer minY.
  assert.ok(curved.bounds.maxY > straight.bounds.maxY + 40);
  assert.ok(Math.abs(curved.bounds.minY - straight.bounds.minY) < 1e-9);
  // Le libellé « Menace » à (200, 100) élargit les bornes horizontales.
  assert.ok(curved.bounds.minX < 200 - 30);
  assert.ok(curved.bounds.maxX > 200 + 30);
  // Bornes cohérentes et finies.
  for (const key of ['minX', 'minY', 'maxX', 'maxY']) {
    assert.ok(Number.isFinite(curved.bounds[key]), key);
  }
  assert.ok(curved.bounds.minX < curved.bounds.maxX);
  assert.ok(curved.bounds.minY < curved.bounds.maxY);
});

test('cas dégénérés : extrémité manquante, centres confondus, ids absents', () => {
  const resolve = resolverOf({ a: rectA, b: rectB });
  assert.equal(computeLinkGeometry({ data: { from: 'a', to: 'inconnu' } }, resolve), null);
  assert.equal(computeLinkGeometry({ data: { from: 'inconnu', to: 'b' } }, resolve), null);
  assert.equal(computeLinkGeometry({ data: { to: 'b' } }, resolve), null);
  assert.equal(computeLinkGeometry({ data: { from: 42, to: 'b' } }, resolve), null);
  assert.equal(computeLinkGeometry(null, resolve), null);
  // Même élément aux deux bouts : centres confondus.
  assert.equal(computeLinkGeometry({ data: { from: 'a', to: 'a' } }, resolve), null);
  // Deux boîtes concentriques de même centre.
  const same = { bounds: bounds(0, 0, 100, 100), ellipse: false };
  const other = { bounds: bounds(25, 25, 75, 75), ellipse: false };
  assert.equal(computeLinkGeometry({ data: { from: 'a', to: 'b' } }, resolverOf({ a: same, b: other })), null);
});

test('collectAttachedLinkIds : liens touchant l’un des ids, une seule passe suffit', () => {
  const elements = [
    { id: 'a', type: 'token', data: {} },
    { id: 'b', type: 'token', data: {} },
    { id: 'l1', type: 'link', data: { from: 'a', to: 'b' } },
    { id: 'l2', type: 'link', data: { from: 'b', to: 'c' } },
    { id: 'l3', type: 'link', data: { from: 'x', to: 'y' } },
    { id: 'n', type: 'note', data: { from: 'a' } },
  ];
  assert.deepEqual(collectAttachedLinkIds(elements, ['a']).sort(), ['l1']);
  assert.deepEqual(collectAttachedLinkIds(elements, ['b']).sort(), ['l1', 'l2']);
  assert.deepEqual(collectAttachedLinkIds(elements, ['a', 'b']).sort(), ['l1', 'l2']);
  assert.deepEqual(collectAttachedLinkIds(elements, ['l1']), []);
  assert.deepEqual(collectAttachedLinkIds(elements, []), []);
  assert.deepEqual(collectAttachedLinkIds(null, ['a']), []);
});
