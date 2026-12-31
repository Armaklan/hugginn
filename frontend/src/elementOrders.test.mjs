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

const { reorderElements } = await loadTypeScriptModule('./elementOrders.ts');
const element = (id, z, patch = {}) => ({ id, type: 'note', x: 0, y: 0, width: 100, height: 80, rotation: 0, z, data: {}, ...patch });
const order = (elements) => [...elements].sort((a, b) => a.z - b.z).map((entry) => entry.id);

test('premier plan place la sélection au-dessus de tout en préservant son ordre relatif', () => {
  const elements = [element('a', 1), element('b', 2), element('c', 3), element('d', 4)];
  const next = reorderElements(elements, ['b', 'd'], 'front');
  assert.deepEqual(order(next), ['a', 'c', 'b', 'd']);
  assert.deepEqual(next.map((entry) => entry.z), [1, 2, 3, 4]);
});

test('dernier plan place la sélection en dessous de tout en préservant son ordre relatif', () => {
  const elements = [element('a', 1), element('b', 2), element('c', 3)];
  const next = reorderElements(elements, ['c', 'a'], 'back');
  assert.deepEqual(order(next), ['a', 'c', 'b']);
});

test('avancer monte chaque élément.selected d’un cran sans doubler un autre sélectionné', () => {
  const elements = [element('a', 1), element('b', 2), element('c', 3), element('d', 4)];
  // b et c sont sélectionnés et adjacents : ils montent ensemble d’un cran.
  const next = reorderElements(elements, ['b', 'c'], 'forward');
  assert.deepEqual(order(next), ['a', 'd', 'b', 'c']);
  // a seul : il passe devant b.
  const single = reorderElements(elements, ['a'], 'forward');
  assert.deepEqual(order(single), ['b', 'a', 'c', 'd']);
  // d est déjà au sommet : rien ne change.
  const top = reorderElements(elements, ['d'], 'forward');
  assert.deepEqual(order(top), ['a', 'b', 'c', 'd']);
});

test('reculer descend chaque élément sélectionné d’un cran', () => {
  const elements = [element('a', 1), element('b', 2), element('c', 3), element('d', 4)];
  const next = reorderElements(elements, ['c'], 'backward');
  assert.deepEqual(order(next), ['a', 'c', 'b', 'd']);
  const bottom = reorderElements(elements, ['a'], 'backward');
  assert.deepEqual(order(bottom), ['a', 'b', 'c', 'd']);
  // Sélection contiguë : le bloc descend ensemble.
  const block = reorderElements(elements, ['b', 'c'], 'backward');
  assert.deepEqual(order(block), ['b', 'c', 'a', 'd']);
});

test('les z sont réassignés séquentiellement même avec des valeurs héritées irrégulières', () => {
  const elements = [element('a', 7), element('b', 7), element('c', 42)];
  const next = reorderElements(elements, ['c'], 'back');
  assert.deepEqual(order(next), ['c', 'a', 'b']);
  assert.deepEqual([...next].sort((x, y) => x.z - y.z).map((entry) => entry.z), [1, 2, 3]);
});

test('les ids inconnus sont ignorés et le tableau source n’est pas muté', () => {
  const elements = [element('a', 1), element('b', 2)];
  const next = reorderElements(elements, ['inconnu'], 'front');
  assert.deepEqual(order(next), ['a', 'b']);
  assert.deepEqual(elements.map((entry) => entry.z), [1, 2]);
});
