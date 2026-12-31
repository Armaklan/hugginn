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
  GAUGE_DEFAULT_SEGMENTS,
  GAUGE_MAX_SEGMENTS,
  gaugeSegmentCount,
  gaugeFilledCount,
  gaugeShape,
  gaugeSegmentColor,
  gaugeHexColor,
  nextGaugeFilled,
  gaugeRoundSegmentPaths,
  gaugeBarSegmentRects,
} = await loadTypeScriptModule('./gauge.ts');

test('le nombre de tronçons vaut 6 par défaut et est borné', () => {
  assert.equal(gaugeSegmentCount({}), GAUGE_DEFAULT_SEGMENTS);
  assert.equal(gaugeSegmentCount(undefined), GAUGE_DEFAULT_SEGMENTS);
  assert.equal(gaugeSegmentCount({ segments: 0 }), 1);
  assert.equal(gaugeSegmentCount({ segments: -3 }), 1);
  assert.equal(gaugeSegmentCount({ segments: 999 }), GAUGE_MAX_SEGMENTS);
  assert.equal(gaugeSegmentCount({ segments: 4.6 }), 5);
  assert.equal(gaugeSegmentCount({ segments: 'abc' }), GAUGE_DEFAULT_SEGMENTS);
});

test('les tronçons remplis sont bornés entre 0 et le nombre de tronçons', () => {
  assert.equal(gaugeFilledCount({ segments: 6 }), 0);
  assert.equal(gaugeFilledCount({ segments: 6, filled: 3 }), 3);
  assert.equal(gaugeFilledCount({ segments: 6, filled: -2 }), 0);
  assert.equal(gaugeFilledCount({ segments: 6, filled: 42 }), 6);
  assert.equal(gaugeFilledCount({ segments: 3, filled: 10 }), 3);
});

test('la forme vaut round par défaut et bar si demandée', () => {
  assert.equal(gaugeShape({}), 'round');
  assert.equal(gaugeShape({ gaugeShape: 'bar' }), 'bar');
  assert.equal(gaugeShape({ gaugeShape: 'round' }), 'round');
  assert.equal(gaugeShape({ gaugeShape: 'autre' }), 'round');
});

test('les couleurs des tronçons ont des replis', () => {
  assert.equal(gaugeSegmentColor({ color: '#ff0000', fill: '#00ff00' }, true), '#ff0000');
  assert.equal(gaugeSegmentColor({ color: '#ff0000', fill: '#00ff00' }, false), '#00ff00');
  assert.equal(gaugeSegmentColor({}, true), '#d7b46a');
  assert.equal(gaugeSegmentColor({}, false), '#2a2f3a');
  assert.equal(gaugeSegmentColor({ color: '  ' }, true), '#d7b46a');
});

test('gaugeHexColor n’accepte que du #rrggbb', () => {
  assert.equal(gaugeHexColor('#a1B2c3', '#000000'), '#a1B2c3');
  assert.equal(gaugeHexColor('rgba(1,2,3,0.5)', '#123456'), '#123456');
  assert.equal(gaugeHexColor('#fff', '#123456'), '#123456');
  assert.equal(gaugeHexColor(42, '#123456'), '#123456');
});

test('un clic remplit les tronçons les uns après les autres', () => {
  // Clics successifs sur les tronçons 0, 1, 2… : un tronçon de plus à chaque fois.
  let filled = 0;
  for (let index = 0; index < 6; index += 1) {
    filled = nextGaugeFilled(filled, index, 6);
    assert.equal(filled, index + 1);
  }
  assert.equal(filled, 6);
});

test('un clic sur le dernier tronçon rempli le vide', () => {
  assert.equal(nextGaugeFilled(3, 2, 6), 2);
  assert.equal(nextGaugeFilled(1, 0, 6), 0);
  assert.equal(nextGaugeFilled(6, 5, 6), 5);
});

test('un clic plus loin remplit jusqu’à ce tronçon, un clic plus tôt vide après lui', () => {
  assert.equal(nextGaugeFilled(0, 3, 6), 4);
  assert.equal(nextGaugeFilled(2, 4, 6), 5);
  assert.equal(nextGaugeFilled(5, 1, 6), 2);
});

test('les index hors limites sont bornés', () => {
  assert.equal(nextGaugeFilled(0, -4, 6), 1);
  assert.equal(nextGaugeFilled(0, 99, 6), 6);
  assert.equal(nextGaugeFilled(4, 99, 6), 6);
});

test('le cadran rond produit un chemin par tronçon', () => {
  const paths = gaugeRoundSegmentPaths(200, 200, 6);
  assert.equal(paths.length, 6);
  for (const path of paths) {
    assert.match(path, /^M -?[\d.]+ -?[\d.]+ A [\d.]+ [\d.]+ 0 [01] 1 -?[\d.]+ -?[\d.]+ L -?[\d.]+ -?[\d.]+ A [\d.]+ [\d.]+ 0 [01] 0 -?[\d.]+ -?[\d.]+ Z$/);
  }
  // Un seul tronçon : un anneau presque complet reste descriptible.
  assert.equal(gaugeRoundSegmentPaths(100, 100, 1).length, 1);
  // Le nombre de tronçons est borné.
  assert.equal(gaugeRoundSegmentPaths(100, 100, 999).length, GAUGE_MAX_SEGMENTS);
});

test('les tronçons ronds sont centrés et inscrits dans la boîte', () => {
  const paths = gaugeRoundSegmentPaths(200, 100, 4);
  assert.equal(paths.length, 4);
  // Rayon externe = min(200, 100) / 2 - 2 = 48, centré en (100, 50) :
  // le premier tronçon part du haut, près du centre horizontal.
  const match = paths[0].match(/^M (-?[\d.]+) (-?[\d.]+)/);
  assert.ok(match, paths[0]);
  const x = Number(match[1]);
  const y = Number(match[2]);
  assert.ok(Math.abs(x - 100) < 5, `x=${x}`);
  assert.ok(y < 5, `y=${y}`);
});

test('la barre produit un rectangle par tronçon qui couvre la boîte', () => {
  const rects = gaugeBarSegmentRects(240, 40, 6);
  assert.equal(rects.length, 6);
  assert.equal(rects[0].x, 0);
  assert.equal(rects[0].y, 0);
  assert.equal(rects[0].height, 40);
  const last = rects[rects.length - 1];
  assert.ok(Math.abs(last.x + last.width - 240) < 0.02, `fin à ${last.x + last.width}`);
  // Les tronçons ne se chevauchent pas.
  for (let index = 1; index < rects.length; index += 1) {
    assert.ok(rects[index].x >= rects[index - 1].x + rects[index - 1].width);
  }
});

test('la barre dégénère sans espace quand les tronçons sont trop nombreux', () => {
  const rects = gaugeBarSegmentRects(10, 10, 24);
  assert.equal(rects.length, 24);
  const last = rects[rects.length - 1];
  assert.ok(Math.abs(last.x + last.width - 10) < 0.001, `fin à ${last.x + last.width}`);
  for (let index = 1; index < rects.length; index += 1) {
    assert.ok(rects[index].x >= rects[index - 1].x + rects[index - 1].width - 0.001);
  }
});
