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

const {
  MIN_CROP_SIZE,
  FULL_CROP,
  CROP_SHAPES,
  normalizeCrop,
  hasCrop,
  isCropable,
  applyCropRect,
  cropInnerStyle,
  cropClipPath,
  shapeCropPatch,
  isCropShape,
  dragCropRect,
} = await loadTypeScriptModule('./elementCrop.ts');

const makeElement = (overrides = {}) => ({
  id: 'el-1', type: 'image', x: 100, y: 50, width: 200, height: 100, rotation: 0, z: 1,
  data: { image: '/uploads/image.png', label: 'Table' },
  ...overrides,
});

/** Boîte absolue du contenu affiché (cadre complet dérogé) : position et
 *  taille du contenu source dans le repère monde. */
function contentBox(element) {
  const crop = normalizeCrop(element.data?.crop);
  return {
    x: element.x - (crop.x / crop.w) * element.width,
    y: element.y - (crop.y / crop.h) * element.height,
    width: element.width / crop.w,
    height: element.height / crop.h,
  };
}

/** Coins du contenu source dans le repère MONDE, rotation de l'élément autour
 *  de son centre comprise (même matrice que boardGeometry.getElementBounds).
 *  Sert à vérifier qu'un rognage ne déplace pas visuellement le contenu. */
function contentWorldCorners(element) {
  const crop = normalizeCrop(element.data?.crop);
  const local = {
    x: -(crop.x / crop.w) * element.width,
    y: -(crop.y / crop.h) * element.height,
    width: element.width / crop.w,
    height: element.height / crop.h,
  };
  const centerX = element.x + element.width / 2;
  const centerY = element.y + element.height / 2;
  const angle = ((element.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [[local.x, local.y], [local.x + local.width, local.y], [local.x + local.width, local.y + local.height], [local.x, local.y + local.height]]
    .map(([px, py]) => {
      const dx = element.x + px - centerX;
      const dy = element.y + py - centerY;
      return [centerX + dx * cos - dy * sin, centerY + dx * sin + dy * cos];
    });
}

const assertCornersClose = (actual, expected, message) => {
  assert.equal(actual.length, expected.length, message);
  actual.forEach(([x, y], index) => {
    assert.ok(Math.abs(x - expected[index][0]) < 1e-6, `${message} (x du coin ${index} : ${x} ≠ ${expected[index][0]})`);
    assert.ok(Math.abs(y - expected[index][1]) < 1e-6, `${message} (y du coin ${index} : ${y} ≠ ${expected[index][1]})`);
  });
};

test('normalizeCrop : absent ou invalide -> cadre complet', () => {
  assert.deepEqual(normalizeCrop(undefined), FULL_CROP);
  assert.deepEqual(normalizeCrop(null), FULL_CROP);
  assert.deepEqual(normalizeCrop('pas un objet'), FULL_CROP);
  assert.deepEqual(normalizeCrop({}), FULL_CROP);
  assert.deepEqual(normalizeCrop({ x: 'abc', w: NaN }), FULL_CROP);
});

test('normalizeCrop : dimensions et origine bornées dans le cadre', () => {
  assert.deepEqual(normalizeCrop({ x: 0.5, y: 0.25, w: 0.5, h: 0.5 }), { x: 0.5, y: 0.25, w: 0.5, h: 0.5 });
  // Débordements : w > 1, x négatif, x + w > 1.
  assert.deepEqual(normalizeCrop({ x: -0.2, y: 0, w: 2, h: 1 }), { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(normalizeCrop({ x: 0.8, y: 0, w: 0.5, h: 1 }), { x: 0.5, y: 0, w: 0.5, h: 1 });
  // Taille minimale garantie.
  const tiny = normalizeCrop({ x: 0, y: 0, w: 0, h: -3 });
  assert.equal(tiny.w, MIN_CROP_SIZE);
  assert.equal(tiny.h, MIN_CROP_SIZE);
});

test('hasCrop : vrai seulement si le cadre est entamé', () => {
  assert.equal(hasCrop(FULL_CROP), false);
  assert.equal(hasCrop({ x: 0.1, y: 0, w: 1, h: 1 }), true);
  assert.equal(hasCrop({ x: 0, y: 0, w: 0.5, h: 1 }), true);
});

test('isCropable : images et jetons uniquement', () => {
  assert.equal(isCropable(makeElement({ type: 'image' })), true);
  assert.equal(isCropable(makeElement({ type: 'token' })), true);
  assert.equal(isCropable(makeElement({ type: 'note' })), false);
  assert.equal(isCropable(makeElement({ type: 'shape' })), false);
  assert.equal(isCropable(null), false);
  assert.equal(isCropable(undefined), false);
});

test('applyCropRect : rognage de la moitié droite, contenu visuel invariant', () => {
  const element = makeElement();
  const before = contentBox(element);
  const patch = applyCropRect(element, { x: 0.5, y: 0, w: 0.5, h: 1 });
  assert.equal(patch.x, 200);
  assert.equal(patch.y, 50);
  assert.equal(patch.width, 100);
  assert.equal(patch.height, 100);
  assert.deepEqual(patch.data.crop, { x: 0.5, y: 0, w: 0.5, h: 1 });
  // Le patch ne contient QUE la clé modifiée dans data (fusion serveur clé à clé).
  assert.deepEqual(Object.keys(patch.data), ['crop']);
  // Appliqué, le contenu source reste exactement à la même place et à la même échelle.
  const applied = { ...element, ...patch, data: { ...element.data, ...patch.data } };
  assert.deepEqual(contentBox(applied), before);
});

test('applyCropRect : cadre complet -> géométrie inchangée', () => {
  const element = makeElement();
  const patch = applyCropRect(element, FULL_CROP);
  assert.equal(patch.x, element.x);
  assert.equal(patch.y, element.y);
  assert.equal(patch.width, element.width);
  assert.equal(patch.height, element.height);
  assert.deepEqual(patch.data.crop, FULL_CROP);
});

test('applyCropRect : rognages successifs cumulés dans data.crop', () => {
  const element = makeElement();
  const first = applyCropRect(element, { x: 0.5, y: 0, w: 0.5, h: 1 });
  const step1 = { ...element, ...first, data: { ...element.data, ...first.data } };
  const before = contentBox(step1);
  // On rogne encore la moitié basse de l'élément déjà rogné.
  const second = applyCropRect(step1, { x: 0, y: 0.5, w: 1, h: 0.5 });
  assert.deepEqual(second.data.crop, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  const applied = { ...step1, ...second, data: { ...step1.data, ...second.data } };
  assert.deepEqual(contentBox(applied), before);
  assert.equal(applied.x, 200);
  assert.equal(applied.y, 100);
  assert.equal(applied.width, 100);
  assert.equal(applied.height, 50);
});

test('applyCropRect : rectangle interactif normalisé (débordements bornés)', () => {
  const element = makeElement();
  const patch = applyCropRect(element, { x: -1, y: -1, w: 5, h: 5 });
  assert.equal(patch.x, element.x);
  assert.equal(patch.width, element.width);
  assert.deepEqual(patch.data.crop, FULL_CROP);
});

test('applyCropRect : le contenu reste visuellement en place, même pour un élément tourné', () => {
  for (const rotation of [0, 90, 37, -15]) {
    const element = makeElement({ rotation });
    const before = contentWorldCorners(element);
    // Rognage asymétrique (quart haut-gauche) : le cas où le centre de
    // rotation change le plus.
    const patch = applyCropRect(element, { x: 0, y: 0, w: 0.25, h: 0.25 });
    const applied = { ...element, ...patch, data: { ...element.data, ...patch.data } };
    assertCornersClose(contentWorldCorners(applied), before, `rotation ${rotation}° : contenu invariant`);
    // Puis un second rognage sur le résultat (cumul) :
    const second = applyCropRect(applied, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
    const appliedTwice = { ...applied, ...second, data: { ...applied.data, ...second.data } };
    assertCornersClose(contentWorldCorners(appliedTwice), before, `rotation ${rotation}° : cumul invariant`);
  }
});

test('cropInnerStyle : cadre complet -> rendu identité, rognage -> contenu agrandi et décalé', () => {
  assert.deepEqual(cropInnerStyle(FULL_CROP), { width: '100%', height: '100%', left: '0%', top: '0%' });
  assert.deepEqual(cropInnerStyle({ x: 0.5, y: 0, w: 0.5, h: 1 }), {
    width: '200%', height: '100%', left: '-100%', top: '0%',
  });
  assert.deepEqual(cropInnerStyle({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }), {
    width: '200%', height: '200%', left: '-50%', top: '-50%',
  });
});

test('cropClipPath : rect, null ou inconnu -> aucun clip', () => {
  assert.equal(cropClipPath(undefined), undefined);
  assert.equal(cropClipPath(null), undefined);
  assert.equal(cropClipPath('rect'), undefined);
  assert.equal(cropClipPath('pentagone'), undefined);
  assert.equal(cropClipPath(42), undefined);
});

test('cropClipPath : formes géométriques attendues', () => {
  assert.equal(cropClipPath('ellipse'), 'ellipse(50% 50% at 50% 50%)');
  assert.equal(cropClipPath('circle'), 'circle(closest-side at 50% 50%)');
  assert.equal(cropClipPath('triangle'), 'polygon(50% 0%, 100% 100%, 0% 100%)');
  assert.equal(cropClipPath('diamond'), 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)');
  assert.equal(cropClipPath('hexagon'), 'polygon(25% 0%, 75% 0%, 100% 50%, 75% 100%, 25% 100%, 0% 50%)');
  const star = cropClipPath('star');
  assert.match(star, /^polygon\(/);
  // Étoile à 5 branches : 10 sommets en pourcentages.
  assert.equal(star.split(',').length, 10);
  assert.match(star, /50% 0%/); // pointe du haut
});

test('CROP_SHAPES : propose les formes demandées avec rect en « Aucune »', () => {
  assert.deepEqual(CROP_SHAPES.map((entry) => entry.id), ['rect', 'ellipse', 'circle', 'triangle', 'diamond', 'hexagon', 'star']);
  assert.equal(CROP_SHAPES[0].label, 'Aucune');
});

test('shapeCropPatch : applique la forme, rect ou null la retire', () => {
  assert.deepEqual(shapeCropPatch('diamond'), { data: { cropShape: 'diamond' } });
  assert.deepEqual(shapeCropPatch('rect'), { data: { cropShape: null } });
  assert.deepEqual(shapeCropPatch(null), { data: { cropShape: null } });
});

test('isCropShape : reconnait les formes supportées', () => {
  for (const entry of CROP_SHAPES) assert.equal(isCropShape(entry.id), true);
  assert.equal(isCropShape('pentagone'), false);
  assert.equal(isCropShape(null), false);
});

test('dragCropRect : déplacement borné dans le cadre', () => {
  const start = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
  assert.deepEqual(dragCropRect(start, 'move', 0.1, -0.1), { x: 0.35, y: 0.15, w: 0.5, h: 0.5 });
  // On ne peut pas sortir du cadre : origine bornée à [0, 1 - taille].
  assert.deepEqual(dragCropRect(start, 'move', 10, 10), { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  assert.deepEqual(dragCropRect(start, 'move', -10, -10), { x: 0, y: 0, w: 0.5, h: 0.5 });
  // Un rectangle plein cadre ne bouge pas.
  assert.deepEqual(dragCropRect(FULL_CROP, 'move', 0.3, 0.3), FULL_CROP);
});

test('dragCropRect : poignées déplacent les bords, taille minimale garantie', () => {
  const start = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
  // Poignée bas-droit : agrandit vers la droite et le bas.
  assert.deepEqual(dragCropRect(start, 'br', 0.25, 0.25), { x: 0.25, y: 0.25, w: 0.75, h: 0.75 });
  // Poignée haut-gauche : déplace le coin sans toucher les autres bords.
  assert.deepEqual(dragCropRect(start, 'tl', -0.25, -0.25), { x: 0, y: 0, w: 0.75, h: 0.75 });
  // Bord droit seul (rc) : seule la largeur change.
  assert.deepEqual(dragCropRect(start, 'rc', -0.25, 0.9), { x: 0.25, y: 0.25, w: 0.25, h: 0.5 });
  // Réduction excessive : bornée à la taille minimale, dans le cadre.
  const tiny = dragCropRect(start, 'br', -10, -10);
  assert.ok(Math.abs(tiny.w - MIN_CROP_SIZE) < 1e-9, `largeur minimale (${tiny.w})`);
  assert.ok(Math.abs(tiny.h - MIN_CROP_SIZE) < 1e-9, `hauteur minimale (${tiny.h})`);
  assert.equal(tiny.x + tiny.w <= 1, true);
  // Débordement à droite : borné au cadre.
  assert.deepEqual(dragCropRect(start, 'br', 10, 10), { x: 0.25, y: 0.25, w: 0.75, h: 0.75 });
});
