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
  DEFAULT_BOARD_COLORS,
  normalizeHexColor,
  normalizeBoardColors,
  loadBoardColors,
  saveBoardColors,
  boardColorDefaults,
} = await loadTypeScriptModule('./boardColors.ts');

const memoryStorage = (initial = {}) => {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    dump: () => Object.fromEntries(map),
  };
};

test('normalizeHexColor accepte #rrggbb et rejette les autres formats', () => {
  assert.equal(normalizeHexColor('#d7b46a', '#000000'), '#d7b46a');
  assert.equal(normalizeHexColor('  #A1b2C3  ', '#000000'), '#A1b2C3');
  assert.equal(normalizeHexColor('#abc', '#000000'), '#000000');
  assert.equal(normalizeHexColor('red', '#000000'), '#000000');
  assert.equal(normalizeHexColor('rgba(1,2,3,0.5)', '#000000'), '#000000');
  assert.equal(normalizeHexColor(42, '#000000'), '#000000');
  assert.equal(normalizeHexColor(null, '#000000'), '#000000');
  assert.equal(normalizeHexColor(undefined, '#000000'), '#000000');
});

test('normalizeBoardColors replie chaque couleur invalide sur son défaut', () => {
  assert.deepEqual(normalizeBoardColors(undefined), DEFAULT_BOARD_COLORS);
  assert.deepEqual(normalizeBoardColors(null), DEFAULT_BOARD_COLORS);
  assert.deepEqual(normalizeBoardColors('rouge'), DEFAULT_BOARD_COLORS);
  assert.deepEqual(normalizeBoardColors([1, 2]), DEFAULT_BOARD_COLORS);
  assert.deepEqual(
    normalizeBoardColors({ primary: '#112233', secondary: 'pas-une-couleur' }),
    { primary: '#112233', secondary: DEFAULT_BOARD_COLORS.secondary },
  );
  assert.deepEqual(
    normalizeBoardColors({ primary: 12, secondary: '#445566' }),
    { primary: DEFAULT_BOARD_COLORS.primary, secondary: '#445566' },
  );
});

test('loadBoardColors : défaut sans clé, valeurs stockées sinon, repli sur erreur', () => {
  const empty = memoryStorage();
  assert.deepEqual(loadBoardColors(empty, 'user-1'), DEFAULT_BOARD_COLORS);

  const stored = memoryStorage({ 'hugginn.board-colors.v1:user-1': JSON.stringify({ primary: '#112233', secondary: '#445566' }) });
  assert.deepEqual(loadBoardColors(stored, 'user-1'), { primary: '#112233', secondary: '#445566' });
  // Les réglages sont isolés par utilisateur.
  assert.deepEqual(loadBoardColors(stored, 'user-2'), DEFAULT_BOARD_COLORS);

  const broken = memoryStorage({ 'hugginn.board-colors.v1:user-1': '{json cassé' });
  assert.deepEqual(loadBoardColors(broken, 'user-1'), DEFAULT_BOARD_COLORS);

  const invalid = memoryStorage({ 'hugginn.board-colors.v1:user-1': JSON.stringify({ primary: 'nope', secondary: '#445566' }) });
  assert.deepEqual(loadBoardColors(invalid, 'user-1'), { primary: DEFAULT_BOARD_COLORS.primary, secondary: '#445566' });

  const throwing = { getItem: () => { throw new Error('stockage indisponible'); } };
  assert.deepEqual(loadBoardColors(throwing, 'user-1'), DEFAULT_BOARD_COLORS);
});

test('saveBoardColors persiste le couple normalisé et survive aux erreurs de stockage', () => {
  const storage = memoryStorage();
  saveBoardColors(storage, 'user-1', { primary: '#112233', secondary: '#445566' });
  assert.deepEqual(JSON.parse(storage.dump()['hugginn.board-colors.v1:user-1']), { primary: '#112233', secondary: '#445566' });

  // Les valeurs invalides sont normalisées avant écriture.
  saveBoardColors(storage, 'user-1', { primary: 'invalide', secondary: '#445566' });
  assert.deepEqual(JSON.parse(storage.dump()['hugginn.board-colors.v1:user-1']), { primary: DEFAULT_BOARD_COLORS.primary, secondary: '#445566' });

  const throwing = { setItem: () => { throw new Error('quota atteint'); } };
  assert.doesNotThrow(() => saveBoardColors(throwing, 'user-1', { primary: '#112233', secondary: '#445566' }));
});

test('boardColorDefaults : principale sur textes, traits et bordures', () => {
  const colors = { primary: '#112233', secondary: '#445566' };
  for (const type of ['draw', 'text', 'card']) {
    assert.deepEqual(boardColorDefaults(type, colors), { color: '#112233' }, type);
  }
});

test('boardColorDefaults : formes et cadrans reçoivent principale en contour et secondaire en fond', () => {
  const colors = { primary: '#112233', secondary: '#445566' };
  assert.deepEqual(boardColorDefaults('shape', colors), { color: '#112233', fill: '#445566' });
  assert.deepEqual(boardColorDefaults('gauge', colors), { color: '#112233', fill: '#445566' });
});

test('boardColorDefaults : la note (post-it) prend la couleur secondaire comme fond', () => {
  assert.deepEqual(boardColorDefaults('note', { primary: '#112233', secondary: '#445566' }), { color: '#445566' });
});

test('boardColorDefaults : les types sans couleur dédiée sont inchangés', () => {
  const colors = { primary: '#112233', secondary: '#445566' };
  for (const type of ['token', 'image', 'link', 'select', 'inconnu']) {
    assert.deepEqual(boardColorDefaults(type, colors), {}, type);
  }
});

test('boardColorDefaults normalise les couleurs invalides sur les défauts', () => {
  assert.deepEqual(
    boardColorDefaults('shape', { primary: 'invalide', secondary: '#445566' }),
    { color: DEFAULT_BOARD_COLORS.primary, fill: '#445566' },
  );
  assert.deepEqual(boardColorDefaults('text', null), { color: DEFAULT_BOARD_COLORS.primary });
});
