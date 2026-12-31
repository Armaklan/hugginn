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
window.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON: () => ({}) });
window.HTMLElement.prototype.setPointerCapture = function (pointerId) { this.__pointerId = pointerId; };
window.HTMLElement.prototype.hasPointerCapture = function (pointerId) { return this.__pointerId === pointerId; };
window.HTMLElement.prototype.releasePointerCapture = function () { delete this.__pointerId; };

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-board-colors-tests/', import.meta.url));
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

const COLORS = { primary: '#112233', secondary: '#445566' };

async function render(element) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { container, root, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

function pointer(target, type, { x = 0, y = 0, buttons = 1, id = 1 } = {}) {
  const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons });
  Object.defineProperty(event, 'pointerId', { value: id });
  Object.defineProperty(event, 'pointerType', { value: 'mouse' });
  target.dispatchEvent(event);
}

function boardProps(room, overrides = {}) {
  const noop = () => undefined;
  return {
    room, tool: 'select', onToolChange: noop, selectedIds: [], onSelect: noop,
    camera: { x: 0, y: 0, scale: 1 }, onCameraChange: noop, fitSignal: 0, presence: [], self: null,
    onAddElement: noop, onUpdateElement: noop, onPatchElements: noop, onEditElement: noop, onOpenCard: noop, onOpenLibrary: noop,
    onDropFiles: noop, onDropAsset: noop, onCursor: noop, onNotify: noop,
    ...overrides,
  };
}

/** Clique sur le fond du board avec l'outil donné et retourne l'élément ajouté. */
async function createWithTool(tool, boardColors, room = baseRoom) {
  const added = [];
  const view = await render(React.createElement(Board, boardProps(room, { tool, boardColors, onAddElement: (element) => added.push(element) })));
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => {
    pointer(viewport, 'pointerdown', { x: 300, y: 250, id: 3 });
    pointer(viewport, 'pointerup', { x: 300, y: 250, buttons: 0, id: 3 });
  });
  await view.unmount();
  assert.equal(added.length, 1, 'un élément doit être ajouté');
  return added[0];
}

test('création texte/carte : la couleur principale s’applique', async () => {
  for (const tool of ['text', 'card']) {
    const element = await createWithTool(tool, COLORS);
    assert.equal(element.type, tool);
    assert.equal(element.data.color, COLORS.primary, tool);
  }
});

test('création forme : contour = principale, fond = secondaire', async () => {
  const element = await createWithTool('shape', COLORS);
  assert.equal(element.type, 'shape');
  assert.equal(element.data.color, COLORS.primary);
  assert.equal(element.data.fill, COLORS.secondary);
});

test('création cadran : tronçons remplis = principale, fond = secondaire', async () => {
  const element = await createWithTool('gauge', COLORS);
  assert.equal(element.type, 'gauge');
  assert.equal(element.data.color, COLORS.primary);
  assert.equal(element.data.fill, COLORS.secondary);
});

test('création note : le post-it prend la couleur secondaire comme fond', async () => {
  const element = await createWithTool('note', COLORS);
  assert.equal(element.type, 'note');
  assert.equal(element.data.color, COLORS.secondary);
});

test('création dessin : le trait prend la couleur principale', async () => {
  const added = [];
  const view = await render(React.createElement(Board, boardProps(baseRoom, { tool: 'draw', boardColors: COLORS, onAddElement: (element) => added.push(element) })));
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => {
    pointer(viewport, 'pointerdown', { x: 300, y: 250, id: 4 });
    pointer(viewport, 'pointermove', { x: 340, y: 280, id: 4 });
    pointer(viewport, 'pointermove', { x: 380, y: 310, id: 4 });
    pointer(viewport, 'pointerup', { x: 380, y: 310, buttons: 0, id: 4 });
  });
  await view.unmount();
  assert.equal(added.length, 1);
  assert.equal(added[0].type, 'draw');
  assert.equal(added[0].data.color, COLORS.primary);
});

test('création lien : le trait prend la couleur principale', async () => {
  const added = [];
  const room = { ...baseRoom, elements: [tokenA, tokenB] };
  const view = await render(React.createElement(Board, boardProps(room, { tool: 'link', boardColors: COLORS, onAddElement: (element) => added.push(element) })));
  const source = view.container.querySelector('.element-token');
  const targets = view.container.querySelectorAll('.element-token');
  await act(async () => { pointer(source, 'pointerdown', { x: 140, y: 140, id: 5 }); pointer(source, 'pointerup', { x: 140, y: 140, buttons: 0, id: 5 }); });
  await act(async () => { pointer(targets[1], 'pointerdown', { x: 540, y: 340, id: 6 }); pointer(targets[1], 'pointerup', { x: 540, y: 340, buttons: 0, id: 6 }); });
  await view.unmount();
  assert.equal(added.length, 1);
  assert.equal(added[0].type, 'link');
  assert.equal(added[0].data.color, COLORS.primary);
});

test('sans boardColors fourni, les défauts historiques s’appliquent', async () => {
  const shape = await createWithTool('shape', undefined);
  assert.equal(shape.data.color, '#d7b46a');
  assert.equal(shape.data.fill, '#2a2f3a');
  const text = await createWithTool('text', undefined);
  assert.equal(text.data.color, '#d7b46a');
});
