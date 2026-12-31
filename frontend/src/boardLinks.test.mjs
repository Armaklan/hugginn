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

const { getElementBounds, getBoardBounds, makeEndpointResolver } = await loadTypeScriptModule('./boardGeometry.ts');
const { createLinkElement, planCascadeDelete } = await loadTypeScriptModule('./elementLinks.ts');

const element = (patch = {}) => ({ id: 'element', type: 'image', x: 100, y: 100, width: 200, height: 100, rotation: 0, z: 1, data: {}, ...patch });
const board = { width: 1600, height: 1000, bounds: { minX: 0, minY: 0, maxX: 1600, maxY: 1000 }, background: '', gridSize: 50, gridVisible: true, backgroundColor: '#171b22' };

test('bornes : un lien est borné par la géométrie de ses extrémités courantes', () => {
  const a = element({ id: 'a', x: 0, y: 0, width: 100, height: 100 });
  const b = element({ id: 'b', x: 300, y: 0, width: 100, height: 100 });
  const link = element({ id: 'l', type: 'link', x: 0, y: 0, width: 1, height: 1, data: { from: 'a', to: 'b', curve: 0 } });
  const resolve = makeEndpointResolver([a, b, link]);
  const bounds = getElementBounds(link, resolve);
  // Ancres à (100, 50) et (300, 50), marge de trait des deux côtés.
  assert.ok(bounds.minX < 100 && bounds.maxX > 300);
  assert.ok(Math.abs((bounds.minY + bounds.maxY) / 2 - 50) < 30);
  // Sans résolveur : repli sur le rectangle stocké.
  assert.deepEqual(getElementBounds(link), { minX: 0, minY: 0, maxX: 1, maxY: 1 });
  // Extrémité introuvable : repli aussi.
  const orphan = element({ id: 'o', type: 'link', x: 5, y: 6, width: 7, height: 8, data: { from: 'a', to: 'inconnu' } });
  assert.deepEqual(getElementBounds(orphan, resolve), { minX: 5, minY: 6, maxX: 12, maxY: 14 });
});

test('bornes : getBoardBounds inclut le renflement d’un lien courbé', () => {
  const a = element({ id: 'a', x: 400, y: 900, width: 80, height: 80 });
  const b = element({ id: 'b', x: 800, y: 900, width: 80, height: 80 });
  const withoutLink = getBoardBounds(board, [a, b]);
  const link = element({ id: 'l', type: 'link', x: 0, y: 0, width: 1, height: 1, data: { from: 'a', to: 'b', curve: 1 } });
  const withLink = getBoardBounds(board, [a, b, link]);
  assert.ok(withLink.maxY > withoutLink.maxY, `maxY ${withoutLink.maxY} -> ${withLink.maxY}`);
});

test('bornes : déplacer une extrémité déplace les bornes du lien', () => {
  const a = element({ id: 'a', x: 0, y: 0, width: 100, height: 100 });
  const b = element({ id: 'b', x: 300, y: 0, width: 100, height: 100 });
  const link = element({ id: 'l', type: 'link', x: 0, y: 0, width: 1, height: 1, data: { from: 'a', to: 'b', curve: 0 } });
  const before = getElementBounds(link, makeEndpointResolver([a, b, link]));
  const movedB = { ...b, x: 3000, y: 2000 };
  const after = getElementBounds(link, makeEndpointResolver([a, movedB, link]));
  assert.ok(after.maxX > before.maxX + 2000);
  assert.ok(after.maxY > before.maxY + 1500);
});

test('création : createLinkElement applique les apparences par défaut', () => {
  const link = createLinkElement('a', 'b', 7, 'lien-1');
  assert.equal(link.type, 'link');
  assert.equal(link.z, 7);
  assert.equal(link.data.from, 'a');
  assert.equal(link.data.to, 'b');
  assert.equal(link.data.arrowTo, true);
  assert.equal(link.data.arrowFrom, false);
  assert.equal(link.data.curve, 0.18);
  assert.equal(link.data.color, '#d7b46a');
  assert.equal(link.data.label, '');
});

test('création : createLinkElement accepte une couleur imposée (couleur principale de la barre d\'outils)', () => {
  const link = createLinkElement('a', 'b', 7, 'lien-2', '#112233');
  assert.equal(link.data.color, '#112233');
  // Les autres apparences par défaut sont conservées.
  assert.equal(link.data.arrowTo, true);
  assert.equal(link.data.curve, 0.18);
});

test('cascade : planCascadeDelete épargne les Doublons et suit les liens', () => {
  const a = element({ id: 'a' });
  const b = element({ id: 'b' });
  const link = element({ id: 'l', type: 'link', data: { from: 'a', to: 'b' } });
  const other = element({ id: 'l2', type: 'link', data: { from: 'b', to: 'c' } });
  const elements = [a, b, link, other];

  // Supprimer une extrémité emporte ses liens dans l'état local, mais seule
  // la racine est envoyée au serveur.
  assert.deepEqual(planCascadeDelete(elements, ['a']), { roots: ['a'], all: ['a', 'l'] });
  assert.deepEqual(planCascadeDelete(elements, ['b']), { roots: ['b'], all: ['b', 'l', 'l2'] });
  // Lien sélectionné avec son extrémité : pas de double envoi.
  assert.deepEqual(planCascadeDelete(elements, ['a', 'l']), { roots: ['a'], all: ['a', 'l'] });
  // Lien seul : envoyé tel quel.
  assert.deepEqual(planCascadeDelete(elements, ['l']), { roots: ['l'], all: ['l'] });
});
