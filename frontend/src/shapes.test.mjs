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
  SHAPE_KINDS,
  SHAPE_PRESETS,
  SHAPE_DEFAULT_PRESET,
  SHAPE_DEFAULT_STROKE_WIDTH,
  shapeKind,
  shapeStrokeWidth,
  shapeHexColor,
  shapeFillTransparent,
  shapePreset,
  shapeGeometry,
} = await loadTypeScriptModule('./shapes.ts');

test('shapeKind : kinds connus conservés, inconnu ou absent -> rect', () => {
  for (const kind of SHAPE_KINDS) assert.equal(shapeKind({ shape: kind }), kind);
  assert.equal(shapeKind({ shape: 'pentagone' }), 'rect');
  assert.equal(shapeKind({}), 'rect');
  assert.equal(shapeKind(null), 'rect');
  assert.equal(shapeKind(undefined), 'rect');
});

test('shapeStrokeWidth : défaut 2 pour valeurs invalides, sinon valeur positive', () => {
  assert.equal(shapeStrokeWidth({}), SHAPE_DEFAULT_STROKE_WIDTH);
  assert.equal(shapeStrokeWidth({ strokeWidth: 0 }), SHAPE_DEFAULT_STROKE_WIDTH);
  assert.equal(shapeStrokeWidth({ strokeWidth: -3 }), SHAPE_DEFAULT_STROKE_WIDTH);
  assert.equal(shapeStrokeWidth({ strokeWidth: 'abc' }), SHAPE_DEFAULT_STROKE_WIDTH);
  assert.equal(shapeStrokeWidth({ strokeWidth: 4 }), 4);
  assert.equal(shapeStrokeWidth({ strokeWidth: 0.5 }), 0.5);
});

test('shapeHexColor : seul #rrggbb est accepté pour input type=color', () => {
  assert.equal(shapeHexColor('#a1b2c3', '#000000'), '#a1b2c3');
  assert.equal(shapeHexColor('  #A1B2C3 ', '#000000'), '#A1B2C3');
  assert.equal(shapeHexColor('rgba(185,156,98,0.08)', '#000000'), '#000000');
  assert.equal(shapeHexColor('#fff', '#000000'), '#000000');
  assert.equal(shapeHexColor(42, '#000000'), '#000000');
  assert.equal(shapeHexColor(undefined, '#000000'), '#000000');
});

test('shapeFillTransparent : absent, vide ou transparent', () => {
  assert.equal(shapeFillTransparent(undefined), true);
  assert.equal(shapeFillTransparent(''), true);
  assert.equal(shapeFillTransparent('   '), true);
  assert.equal(shapeFillTransparent('transparent'), true);
  assert.equal(shapeFillTransparent('#123456'), false);
  assert.equal(shapeFillTransparent('rgba(185,156,98,0.08)'), false);
});

test('shapePreset : repli sur le rectangle, rond = ellipse de côtés égaux', () => {
  assert.equal(shapePreset('nimporte').id, SHAPE_DEFAULT_PRESET.id);
  assert.equal(shapePreset(null).id, SHAPE_DEFAULT_PRESET.id);
  const circle = shapePreset('circle');
  assert.equal(circle.kind, 'ellipse');
  assert.equal(circle.width, circle.height);
  for (const preset of SHAPE_PRESETS) {
    assert.ok(SHAPE_KINDS.includes(preset.kind), `kind valide pour ${preset.id}`);
    assert.ok(preset.width > 0 && preset.height > 0, `dimensions positives pour ${preset.id}`);
  }
  // Ids uniques pour le select de la barre d'outils.
  assert.equal(new Set(SHAPE_PRESETS.map((preset) => preset.id)).size, SHAPE_PRESETS.length);
});

test('shapeGeometry rect : retreint de la demi-épaisseur, coins arrondis bornés', () => {
  const geometry = shapeGeometry('rect', 180, 140, 2);
  assert.equal(geometry.type, 'rect');
  assert.equal(geometry.x, 1);
  assert.equal(geometry.y, 1);
  assert.equal(geometry.width, 178);
  assert.equal(geometry.height, 138);
  assert.equal(geometry.rx, 8);
  // Sur une toute petite boîte, le rayon ne dépasse pas les dimensions.
  const small = shapeGeometry('rect', 10, 6, 2);
  assert.ok(small.rx <= small.width / 2 && small.rx <= small.height / 2);
});

test('shapeGeometry ellipse : inscrite dans la boîte retreinte', () => {
  const geometry = shapeGeometry('ellipse', 180, 120, 4);
  assert.equal(geometry.type, 'ellipse');
  assert.equal(geometry.cx, 90);
  assert.equal(geometry.cy, 60);
  assert.equal(geometry.rx, 88);
  assert.equal(geometry.ry, 58);
});

test('shapeGeometry triangle : sommet haut centré, base sur les coins bas', () => {
  const geometry = shapeGeometry('triangle', 160, 150, 2);
  assert.equal(geometry.type, 'polygon');
  assert.equal(geometry.points.length, 3);
  assert.deepEqual(geometry.points[0], [80, 1]);
  assert.deepEqual(geometry.points[1], [159, 149]);
  assert.deepEqual(geometry.points[2], [1, 149]);
});

test('shapeGeometry diamond : sommets aux milieux des bords', () => {
  const geometry = shapeGeometry('diamond', 150, 150, 2);
  assert.equal(geometry.type, 'polygon');
  assert.deepEqual(geometry.points, [[75, 1], [149, 75], [75, 149], [1, 75]]);
});

test('shapeGeometry hexagon et star : sommets dans la boîte', () => {
  const hexagon = shapeGeometry('hexagon', 170, 150, 2);
  assert.equal(hexagon.type, 'polygon');
  assert.equal(hexagon.points.length, 6);
  const star = shapeGeometry('star', 160, 160, 2);
  assert.equal(star.type, 'polygon');
  assert.equal(star.points.length, 10);
  for (const geometry of [hexagon, star]) {
    for (const [x, y] of geometry.points) {
      assert.ok(x >= 0 && x <= 170, `x dans la boîte : ${x}`);
      assert.ok(y >= 0 && y <= 160, `y dans la boîte : ${y}`);
    }
  }
  // Le premier sommet de l'étoile est la pointe haute.
  assert.deepEqual(star.points[0], [80, 1]);
});

test('shapeGeometry : toutes les formes restent dans leur boîte, même dégénérée', () => {
  for (const kind of SHAPE_KINDS) {
    for (const [width, height, strokeWidth] of [[160, 150, 2], [1, 1, 10], [40, 200, 6]]) {
      const geometry = shapeGeometry(kind, width, height, strokeWidth);
      if (geometry.type === 'polygon') {
        for (const [x, y] of geometry.points) {
          assert.ok(x >= -0.01 && x <= width + 0.01, `${kind} x=${x} dans [0, ${width}]`);
          assert.ok(y >= -0.01 && y <= height + 0.01, `${kind} y=${y} dans [0, ${height}]`);
        }
      } else if (geometry.type === 'ellipse') {
        assert.ok(geometry.rx >= 0 && geometry.ry >= 0);
        assert.ok(geometry.cx - geometry.rx >= -0.01 && geometry.cx + geometry.rx <= width + 0.01);
        assert.ok(geometry.cy - geometry.ry >= -0.01 && geometry.cy + geometry.ry <= height + 0.01);
      } else {
        assert.ok(geometry.width >= 0 && geometry.height >= 0);
        assert.ok(geometry.x >= 0 && geometry.y >= 0);
        assert.ok(geometry.x + geometry.width <= width + 0.01);
        assert.ok(geometry.y + geometry.height <= height + 0.01);
      }
    }
  }
});
