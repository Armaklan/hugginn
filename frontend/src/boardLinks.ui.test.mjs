import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'MouseEvent', 'Event', 'KeyboardEvent']) {
  Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-board-link-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
async function loadComponent(name, relativePath) {
  const outfile = path.join(cacheDirectory, `${name}.mjs`);
  await build({
    entryPoints: [fileURLToPath(new URL(relativePath, import.meta.url))],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
  });
  return import(pathToFileURL(outfile).href);
}
const [{ default: Board }, React, { createRoot }] = await Promise.all([
  loadComponent('board', './components/Board.tsx'),
  import('react'),
  import('react-dom/client'),
]);
const { act } = React;
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); window.close(); });

const now = new Date().toISOString();
const baseRoom = {
  id: 'campaign', name: 'Campagne', scene: 'Crypte', chapter: '', sceneId: 'main', activeSceneId: 'main', sceneVisibility: 'public',
  scenes: [{ id: 'main', name: 'Crypte', chapter: '', visibility: 'public', createdAt: now, updatedAt: now }],
  revision: 1, createdAt: now, updatedAt: now,
  board: { width: 1600, height: 1000, bounds: { minX: 0, minY: 0, maxX: 1600, maxY: 1000 }, background: '', gridSize: 50, gridVisible: true, backgroundColor: '#171b22' },
  elements: [], characters: [], messages: [], rolls: [], notes: [],
};
const tokenA = { id: 'token-a', type: 'token', x: 100, y: 100, width: 82, height: 82, rotation: 0, z: 5, data: { label: 'Lyra', image: '/avatars/lyra.svg', color: '#d7b46a' } };
const tokenB = { id: 'token-b', type: 'token', x: 500, y: 300, width: 82, height: 82, rotation: 0, z: 5, data: { label: 'Gardien', image: '/avatars/gardien.svg', color: '#a65f58' } };
const link = {
  id: 'link-1', type: 'link', x: 0, y: 0, width: 1, height: 1, rotation: 0, z: 4,
  data: { from: 'token-a', to: 'token-b', label: 'Menace', color: '#d47b6d', strokeWidth: 2.5, curve: 0.2, arrowFrom: false, arrowTo: true, dashed: false, fontSize: 13 },
};

async function render(element) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { container, root, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

function boardProps(room, overrides = {}) {
  const noop = () => undefined;
  return {
    room, tool: 'select', onToolChange: noop, selectedIds: [], onSelect: noop,
    camera: { x: 0, y: 0, scale: 1 }, onCameraChange: noop, fitSignal: 0, presence: [], self: null,
    onAddElement: noop, onUpdateElement: noop, onPatchElements: noop, onEditElement: noop, onOpenCard: noop, onOpenLibrary: noop,
    onDropFiles: noop, onDropAsset: noop, onCursor: noop, onNotify: noop,
    onToggleLockSelection: noop, onArrangeSelection: noop, onGroupSelection: noop, onUngroupSelection: noop,
    onCreateLinkBetween: noop, onDeleteSelection: noop, onOpenLinkTarget: noop,
    ...overrides,
  };
}

const pointerDown = (node, init = {}) => node.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, button: 0, ...init }));

test('un lien affiche sa courbe, sa flèche et son libellé entre les deux éléments', async () => {
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [tokenA, tokenB, link] })));
  const line = view.container.querySelector('.element-link .link-line');
  assert.ok(line, 'tracé du lien présent');
  assert.match(line.getAttribute('d'), /^M [\d.]+ [\d.]+ Q [\d.]+ [\d.]+ [\d.]+ [\d.]+$/);
  assert.equal(line.getAttribute('stroke'), '#d47b6d');
  // Flèche à l'arrivée uniquement.
  const arrows = view.container.querySelectorAll('.element-link .link-arrow');
  assert.equal(arrows.length, 1);
  // Libellé à mi-courbe.
  const label = view.container.querySelector('.element-link .link-label');
  assert.ok(label);
  assert.equal(label.textContent, 'Menace');
  await view.unmount();
});

test('le lien suit son extrémité lorsqu’elle est déplacée', async () => {
  const room = { ...baseRoom, elements: [tokenA, tokenB, link] };
  const view = await render(React.createElement(Board, boardProps(room)));
  const before = view.container.querySelector('.element-link .link-line').getAttribute('d');
  const beforeLabel = view.container.querySelector('.element-link .link-label').getAttribute('style');

  // Même lien, extrémité déplacée : la géométrie est recalculée au rendu.
  const movedB = { ...tokenB, x: 900, y: 700 };
  await act(async () => { view.root.render(React.createElement(Board, boardProps({ ...room, elements: [tokenA, movedB, link] }))); });
  const after = view.container.querySelector('.element-link .link-line').getAttribute('d');
  assert.notEqual(after, before, 'le tracé change quand la cible bouge');
  const afterLabel = view.container.querySelector('.element-link .link-label').getAttribute('style');
  assert.notEqual(afterLabel, beforeLabel, 'le libellé suit la courbe');
  await view.unmount();
});

test('un lien orphelin (extrémité supprimée) n’est pas rendu', async () => {
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [tokenA, link] })));
  assert.equal(view.container.querySelector('.element-link'), null);
  await view.unmount();
});

test('outil Lien : clic source puis clic cible crée le lien et rend la main', async () => {
  const added = [];
  const toolChanges = [];
  const selections = [];
  const room = { ...baseRoom, elements: [tokenA, tokenB] };
  const view = await render(React.createElement(Board, boardProps(room, {
    tool: 'link',
    onAddElement: (element) => added.push(element),
    onToolChange: (tool) => toolChanges.push(tool),
    onSelect: (ids) => selections.push(ids),
  })));
  assert.ok(view.container.querySelector('.link-tool-hint'));

  const [elementA, elementB] = view.container.querySelectorAll('.element-token');
  await act(async () => { pointerDown(elementA); });
  // Source en attente : surbrillance et invite cible.
  assert.ok(view.container.querySelector('.element-token.link-source'));
  assert.match(view.container.querySelector('.link-tool-hint').textContent, /cible/);
  // Rien n'est créé avant le second clic.
  assert.equal(added.length, 0);

  await act(async () => { pointerDown(elementB); });
  assert.equal(added.length, 1);
  const created = added[0];
  assert.equal(created.type, 'link');
  assert.equal(created.data.from, 'token-a');
  assert.equal(created.data.to, 'token-b');
  assert.equal(created.data.arrowTo, true);
  assert.deepEqual(toolChanges, ['select']);
  assert.deepEqual(selections, [[created.id]]);
  await view.unmount();
});

test('outil Lien : re-clic sur la source ou clic sur le fond annule', async () => {
  const added = [];
  const room = { ...baseRoom, elements: [tokenA, tokenB] };
  const view = await render(React.createElement(Board, boardProps(room, { tool: 'link', onAddElement: (element) => added.push(element) })));
  const [elementA] = view.container.querySelectorAll('.element-token');
  await act(async () => { pointerDown(elementA); });
  await act(async () => { pointerDown(elementA); });
  assert.equal(view.container.querySelector('.link-source'), null);
  await act(async () => { pointerDown(elementA); });
  await act(async () => { pointerDown(view.container.querySelector('.board-viewport')); });
  assert.equal(view.container.querySelector('.link-source'), null);
  assert.equal(added.length, 0);
  await view.unmount();
});

test('clic sur le trait sélectionne le lien sans le faire glisser', async () => {
  const selections = [];
  const patches = [];
  const room = { ...baseRoom, elements: [tokenA, tokenB, link] };
  const view = await render(React.createElement(Board, boardProps(room, {
    onSelect: (ids) => selections.push(ids),
    onPatchElements: (patches) => patches.push(patches),
  })));
  const hit = view.container.querySelector('.element-link .link-hit');
  assert.ok(hit);
  await act(async () => { pointerDown(hit); });
  assert.deepEqual(selections, [['link-1']]);
  // Pas de glisser engagé sur un lien (géométrie dérivée des extrémités).
  await act(async () => {
    hit.dispatchEvent(new window.MouseEvent('pointermove', { bubbles: true, buttons: 1, clientX: 40, clientY: 40 }));
  });
  assert.equal(patches.length, 0);
  await view.unmount();
});

test('double-clic sur le lien demande son édition', async () => {
  const edits = [];
  const room = { ...baseRoom, elements: [tokenA, tokenB, link] };
  const view = await render(React.createElement(Board, boardProps(room, { onEditElement: (id) => edits.push(id) })));
  const hit = view.container.querySelector('.element-link .link-hit');
  await act(async () => { hit.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true })); });
  assert.deepEqual(edits, ['link-1']);
  // Le libellé est aussi cliquable.
  await act(async () => { view.container.querySelector('.element-link .link-label').dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true })); });
  assert.deepEqual(edits, ['link-1', 'link-1']);
  await view.unmount();
});

test('le rectangle de sélection ignore les liens', async () => {
  const selections = [];
  const room = { ...baseRoom, elements: [tokenA, tokenB, link] };
  const view = await render(React.createElement(Board, boardProps(room, { onSelect: (ids) => selections.push(ids) })));
  const viewport = view.container.querySelector('.board-viewport');
  // Glisser un rectangle qui couvre tout le monde.
  await act(async () => { pointerDown(viewport, { clientX: 0, clientY: 0 }); });
  await act(async () => { viewport.dispatchEvent(new window.MouseEvent('pointermove', { bubbles: true, buttons: 1, clientX: 2000, clientY: 2000 })); });
  await act(async () => { viewport.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true, clientX: 2000, clientY: 2000 })); });
  const selected = selections[selections.length - 1];
  assert.ok(selected.includes('token-a') && selected.includes('token-b'));
  assert.ok(!selected.includes('link-1'));
  await view.unmount();
});
