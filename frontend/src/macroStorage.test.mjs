import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const result = await build({
  entryPoints: [fileURLToPath(new URL('./macroStorage.ts', import.meta.url))],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const source = Buffer.from(result.outputFiles[0].text).toString('base64');
const { loadMacros, saveMacros, exampleMacros, newMacroId } = await import(`data:text/javascript;base64,${source}`);

function makeStorage() {
  const map = new Map();
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
  };
}

test('loadMacros retourne null tant que rien n’a été sauvegardé (premier lancement)', () => {
  const storage = makeStorage();
  assert.equal(loadMacros(storage, 'user-1'), null);
});

test('saveMacros puis loadMacros restitue les macros, y compris une liste vide', () => {
  const storage = makeStorage();
  const macros = exampleMacros('2024-01-01T00:00:00.000Z');
  saveMacros(storage, 'user-1', macros);
  assert.deepEqual(loadMacros(storage, 'user-1'), macros);
  // Une liste vide sauvegardée reste vide : pas de ré-ensemencement des exemples.
  saveMacros(storage, 'user-1', []);
  assert.deepEqual(loadMacros(storage, 'user-1'), []);
  // La sauvegarde est isolée par utilisateur.
  assert.equal(loadMacros(storage, 'user-2'), null);
});

test('loadMacros ignore les entrées invalides et survive à un JSON corrompu', () => {
  const storage = makeStorage();
  storage.setItem('hugginn.macros.v1:user-1', JSON.stringify([
    { id: 'ok', name: 'Valide', code: 'return 1;' },
    { id: 'sans-code', name: 'Invalide' },
    'pas un objet',
    null,
  ]));
  const macros = loadMacros(storage, 'user-1');
  assert.equal(macros.length, 1);
  assert.equal(macros[0].id, 'ok');
  assert.equal(macros[0].description, '');
  assert.ok(macros[0].createdAt);

  storage.setItem('hugginn.macros.v1:user-1', '{corrompu');
  assert.deepEqual(loadMacros(storage, 'user-1'), []);
});

test('les macros d’exemple couvrent Fabula et XP avec le code attendu', () => {
  const examples = exampleMacros('2024-01-01T00:00:00.000Z');
  assert.equal(examples.length, 2);
  const [fabula, xp] = examples;
  assert.equal(fabula.id, 'macro-exemple-fabula');
  assert.match(fabula.code, /api\.selectCharacters/);
  assert.match(fabula.code, /api\.addResource\(personnage\.id, 'fabula', 1\)/);
  assert.equal(xp.id, 'macro-exemple-xp');
  assert.match(xp.code, /api\.promptNumber/);
  assert.match(xp.code, /api\.addValue\(personnage\.id, 'xp', points\)/);
  for (const macro of examples) {
    assert.equal(macro.createdAt, '2024-01-01T00:00:00.000Z');
    assert.ok(macro.name.length > 0);
  }
});

test('newMacroId produit des identifiants uniques', () => {
  const ids = new Set(Array.from({ length: 50 }, () => newMacroId()));
  assert.equal(ids.size, 50);
});
