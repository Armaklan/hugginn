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

const { getDragPatch, getResizePatch } = await loadTypeScriptModule('./elementInteractions.ts');
const { centerCameraOnElement, focusCameraOnElement, expandBoardForElement, normalizeBounds, MIN_CAMERA_SCALE, MAX_CAMERA_SCALE } = await loadTypeScriptModule('./boardGeometry.ts');
const element = (patch = {}) => ({ id: 'element', type: 'image', x: 100, y: 100, width: 200, height: 100, rotation: 0, data: {}, ...patch });

test('le déplacement accepte des coordonnées négatives', () => {
  const patch = getDragPatch(element(), { x: 100, y: 100 }, { x: -500, y: -300 });
  assert.equal(patch.x, -500);
  assert.equal(patch.y, -300);
});

test('déplacer un dessin translate aussi tous ses points', () => {
  const draw = element({ type: 'draw', x: 0, y: 0, data: { points: [[0, 0], [100, 100]] } });
  const patch = getDragPatch(draw, { x: 0, y: 0 }, { x: -50, y: 25 });
  assert.deepEqual(patch.data.points, [[-50, 25], [50, 125]]);
  assert.equal(patch.x, -50);
  assert.equal(patch.y, 25);
});

test('la poignée bas-droit modifie largeur et hauteur', () => {
  const patch = getResizePatch(element(), 'br', { x: 300, y: 200 }, { x: 450, y: 300 });
  assert.deepEqual(patch, { x: 100, y: 100, width: 350, height: 200 });
});

test('la poignée haut-gauche déplace le coin opposé sans le bouger', () => {
  const patch = getResizePatch(element(), 'tl', { x: 100, y: 100 }, { x: 50, y: 50 });
  assert.deepEqual(patch, { x: 50, y: 50, width: 250, height: 150 });
});

test('les poignées de bord ne modifient que leur axe', () => {
  const right = getResizePatch(element(), 'rc', { x: 300, y: 150 }, { x: 500, y: 150 });
  assert.deepEqual(right, { x: 100, y: 100, width: 400, height: 100 });
  const top = getResizePatch(element(), 'tc', { x: 200, y: 100 }, { x: 200, y: 0 });
  assert.deepEqual(top, { x: 100, y: 0, width: 200, height: 200 });
});

test('le redimensionnement impose une taille minimale de 24', () => {
  const patch = getResizePatch(element(), 'br', { x: 300, y: 200 }, { x: 0, y: 0 });
  assert.equal(patch.width, 24);
  assert.equal(patch.height, 24);
});

test('un post-it conserve une zone minimale lisible de 120 × 90', () => {
  const patch = getResizePatch(element({ type: 'note', width: 230, height: 150 }), 'br', { x: 330, y: 250 }, { x: 0, y: 0 });
  assert.equal(patch.width, 120);
  assert.equal(patch.height, 90);
});

test('aucun maximum ne limite le redimensionnement', () => {
  const patch = getResizePatch(element({ x: 0, y: 0, width: 100, height: 100 }), 'lc', { x: 0, y: 50 }, { x: -1000000, y: 50 });
  assert.equal(patch.x, -1000000);
  assert.equal(patch.width, 1000100);
});

test('redimensionner un dessin met ses points à l’échelle', () => {
  const draw = element({ type: 'draw', x: 0, y: 0, width: 100, height: 100, data: { points: [[0, 0], [100, 100]] } });
  const patch = getResizePatch(draw, 'br', { x: 100, y: 100 }, { x: 200, y: 300 });
  assert.equal(patch.width, 200);
  assert.equal(patch.height, 300);
  assert.deepEqual(patch.data.points, [[0, 0], [200, 300]]);
});

test('le delta est converti dans le repère d’un élément rotaté', () => {
  const rotated = element({ x: 0, y: 0, width: 100, height: 50, rotation: 90 });
  const patch = getResizePatch(rotated, 'rc', { x: 100, y: 25 }, { x: 100, y: 125 });
  assert.ok(Math.abs(patch.width - 200) < 0.00001);
  assert.ok(Math.abs(patch.height - 50) < 0.00001);
});

test('les bornes frontend extensibles fonctionnent aussi en négatif et sans plafond', () => {
  const board = { width: 1600, height: 1000, bounds: normalizeBounds({ width: 1600, height: 1000 }), background: '', gridSize: 50, gridVisible: true, backgroundColor: '' };
  const expanded = expandBoardForElement(board, element({ x: -1000000, y: 2000000, width: 500, height: 500 }));
  assert.equal(expanded.bounds.minX, -1000080);
  assert.equal(expanded.bounds.maxY, 2000580);
});

test('centrer une image trouvée place son centre au milieu du viewport sans changer le zoom', () => {
  const camera = centerCameraOnElement(element(), 1000, 800, 2);
  assert.deepEqual(camera, { x: 100, y: 100, scale: 2 });
  const center = { x: 200, y: 150 };
  assert.equal(camera.x + center.x * camera.scale, 500);
  assert.equal(camera.y + center.y * camera.scale, 400);
});

test('focusCameraOnElement : centre la cible et ajuste le zoom avec marge', () => {
  // Cible 300 × 200 à (100, 100) dans un viewport 1000 × 800, marge 80 :
  // échelle = min(840/300, 640/200) = min(2,8 ; 3,2) = 2,8 (sous le plafond).
  const target = element({ width: 300, height: 200 });
  const camera = focusCameraOnElement(target, 1000, 800);
  assert.equal(camera.scale, 2.8);
  // Le centre de la cible (250, 200) tombe au milieu du viewport (500, 400).
  assert.equal(camera.x + 250 * camera.scale, 500);
  assert.equal(camera.y + 200 * camera.scale, 400);
  // La cible tient dans le viewport avec sa marge.
  assert.ok(300 * camera.scale <= 1000 - 160);
  assert.ok(200 * camera.scale <= 800 - 160);
});

test('focusCameraOnElement : zoom borné aux limites de la caméra', () => {
  // Toute petite cible : le zoom ne dépasse pas MAX_CAMERA_SCALE.
  const tiny = focusCameraOnElement(element({ width: 10, height: 10 }), 1000, 800);
  assert.equal(tiny.scale, MAX_CAMERA_SCALE);
  // Énorme cible : le zoom ne descend pas sous MIN_CAMERA_SCALE.
  const huge = focusCameraOnElement(element({ width: 1000000, height: 1000000 }), 1000, 800);
  assert.equal(huge.scale, MIN_CAMERA_SCALE);
  // Viewport minuscule (moins que la marge) : borné au minimum, sans valeur absurde.
  const cramped = focusCameraOnElement(element(), 100, 100);
  assert.equal(cramped.scale, MIN_CAMERA_SCALE);
});

test('une carte conserve une zone minimale lisible de 160 × 100', () => {
  const patch = getResizePatch(element({ type: 'card', width: 280, height: 170 }), 'br', { x: 380, y: 270 }, { x: 0, y: 0 });
  assert.equal(patch.width, 160);
  assert.equal(patch.height, 100);
});
