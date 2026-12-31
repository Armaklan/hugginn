import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const result = await build({
  entryPoints: [fileURLToPath(new URL('./characterSheetTabs.ts', import.meta.url))],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const source = Buffer.from(result.outputFiles[0].text).toString('base64');
const { groupSectionsByTab, DEFAULT_TAB_LABEL } = await import(`data:text/javascript;base64,${source}`);

test('sans onglet déclaré, aucun groupe : la fiche garde son rendu historique', () => {
  assert.deepEqual(groupSectionsByTab([]), []);
  assert.deepEqual(groupSectionsByTab([{ id: 'a' }, { id: 'b' }]), []);
});

test('les sections sont regroupées par libellé dans l’ordre de première apparition', () => {
  const groups = groupSectionsByTab([
    { id: 'a', tab: 'Principale' },
    { id: 'b', tab: 'Capacité' },
    { id: 'c', tab: 'Principale' },
    { id: 'd', tab: 'Capacité' },
  ]);
  assert.deepEqual(groups.map((group) => group.label), ['Principale', 'Capacité']);
  assert.deepEqual(groups[0].items.map((item) => item.id), ['a', 'c']);
  assert.deepEqual(groups[1].items.map((item) => item.id), ['b', 'd']);
});

test('les sections sans onglet rejoignent l’onglet implicite « Principal »', () => {
  const groups = groupSectionsByTab([
    { id: 'a' },
    { id: 'b', tab: 'Capacité' },
    { id: 'c' },
  ]);
  assert.deepEqual(groups.map((group) => group.label), [DEFAULT_TAB_LABEL, 'Capacité']);
  assert.deepEqual(groups[0].items.map((item) => item.id), ['a', 'c']);
  assert.deepEqual(groups[1].items.map((item) => item.id), ['b']);
});

test('un onglet explicite « Principal » fusionne avec les sections sans onglet', () => {
  const groups = groupSectionsByTab([
    { id: 'a', tab: 'Principal' },
    { id: 'b' },
    { id: 'c', tab: 'Capacité' },
  ]);
  assert.deepEqual(groups.map((group) => group.label), ['Principal', 'Capacité']);
  assert.deepEqual(groups[0].items.map((item) => item.id), ['a', 'b']);
});
