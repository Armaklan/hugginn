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

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-drag-tests/', import.meta.url));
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
const note = { id: 'note-1', type: 'note', x: 100, y: 100, width: 230, height: 150, rotation: 0, z: 1, data: { text: 'Note' } };

function boardProps(room, overrides = {}) {
  const noop = () => undefined;
  return {
    room, tool: 'select', onToolChange: noop, shapePresetId: 'rect', selectedIds: [], onSelect: noop,
    camera: { x: 0, y: 0, scale: 1 }, onCameraChange: noop, fitSignal: 0, presence: [], self: null,
    onAddElement: noop, onUpdateElement: noop, onPatchElements: noop, onEditElement: noop, onOpenCard: noop, onOpenLibrary: noop,
    onDropFiles: noop, onDropAsset: noop, onCursor: noop, onNotify: noop,
    onToggleLockSelection: noop, onArrangeSelection: noop, onGroupSelection: noop, onUngroupSelection: noop,
    onCreateLinkBetween: noop, onDeleteSelection: noop, onOpenLinkTarget: noop,
    ...overrides,
  };
}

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

test('glisser : aucun envoi serveur pendant le geste, une seule synchro au relâchement', async () => {
  const calls = [];
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [note] }, {
    onPatchElements: (patches, sync) => calls.push({ patches, sync }),
  })));
  const element = view.container.querySelector('.element-note');
  const viewport = view.container.querySelector('.board-viewport');

  await act(async () => { pointer(element, 'pointerdown', { x: 150, y: 150, id: 7 }); });
  // Plusieurs mouvements : tous locaux (sync=false), aucun envoi serveur.
  await act(async () => { pointer(viewport, 'pointermove', { x: 200, y: 200, id: 7 }); });
  await act(async () => { pointer(viewport, 'pointermove', { x: 260, y: 240, id: 7 }); });
  await act(async () => { pointer(viewport, 'pointermove', { x: 320, y: 300, id: 7 }); });
  assert.ok(calls.length >= 3, 'chaque mouvement applique un patch local');
  assert.ok(calls.every((call) => call.sync === false), 'aucune synchronisation pendant le glisser');

  // Relâchement : une seule synchronisation, avec la position finale.
  await act(async () => { pointer(viewport, 'pointerup', { x: 320, y: 300, buttons: 0, id: 7 }); });
  const syncs = calls.filter((call) => call.sync === true);
  assert.equal(syncs.length, 1, 'une seule synchro au relâchement');
  assert.equal(calls.at(-1).sync, true);
  const finalPatch = syncs[0].patches.find((entry) => entry.id === 'note-1').patch;
  assert.equal(finalPatch.x, 100 + (320 - 150), 'position finale = origine + delta total');
  assert.equal(finalPatch.y, 100 + (300 - 150));
  await view.unmount();
});

test('glisser interrompu (bouton relâché hors fenêtre) synchronise la dernière position', async () => {
  const calls = [];
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [note] }, {
    onPatchElements: (patches, sync) => calls.push({ patches, sync }),
  })));
  const element = view.container.querySelector('.element-note');
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => { pointer(element, 'pointerdown', { x: 150, y: 150, id: 8 }); });
  await act(async () => { pointer(viewport, 'pointermove', { x: 400, y: 350, id: 8 }); });
  // pointerup manqué : le mouvement suivant arrive avec buttons=0.
  await act(async () => { pointer(viewport, 'pointermove', { x: 400, y: 350, buttons: 0, id: 8 }); });
  const syncs = calls.filter((call) => call.sync === true);
  assert.equal(syncs.length, 1, 'la dernière position connue est synchronisée');
  assert.equal(syncs[0].patches[0].patch.x, 100 + (400 - 150));
  await view.unmount();
});

test('redimensionnement : local pendant le geste, une seule synchro au relâchement', async () => {
  const calls = [];
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [note] }, {
    selectedIds: ['note-1'],
    onUpdateElement: (id, patch, sync) => calls.push({ id, patch, sync }),
  })));
  const handle = view.container.querySelector('.selection-handle.handle-br');
  assert.ok(handle, 'poignée de redimensionnement présente');
  const viewport = view.container.querySelector('.board-viewport');

  await act(async () => { pointer(handle, 'pointerdown', { x: 330, y: 250, id: 9 }); });
  await act(async () => { pointer(viewport, 'pointermove', { x: 380, y: 300, id: 9 }); });
  await act(async () => { pointer(viewport, 'pointermove', { x: 430, y: 350, id: 9 }); });
  assert.ok(calls.length >= 2);
  assert.ok(calls.every((call) => call.sync === false), 'aucune synchronisation pendant le redimensionnement');

  await act(async () => { pointer(viewport, 'pointerup', { x: 430, y: 350, buttons: 0, id: 9 }); });
  const syncs = calls.filter((call) => call.sync === true);
  assert.equal(syncs.length, 1, 'une seule synchro au relâchement');
  assert.equal(syncs[0].id, 'note-1');
  assert.equal(syncs[0].patch.width, 230 + (430 - 330), 'largeur finale');
  assert.equal(syncs[0].patch.height, 150 + (350 - 250), 'hauteur finale');
  await view.unmount();
});

test('simple clic sans mouvement : aucune synchro de position', async () => {
  const calls = [];
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [note] }, {
    onPatchElements: (patches, sync) => calls.push({ patches, sync }),
  })));
  const element = view.container.querySelector('.element-note');
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => { pointer(element, 'pointerdown', { x: 150, y: 150, id: 10 }); });
  await act(async () => { pointer(viewport, 'pointerup', { x: 151, y: 151, buttons: 0, id: 10 }); });
  assert.equal(calls.filter((call) => call.sync === true).length, 0, 'un clic ne déplace rien');
  await view.unmount();
});

test('le viewport est focusable et prend le focus au clic, puis le cède à un panel', async () => {
  const view = await render(React.createElement(Board, boardProps(baseRoom)));
  const viewport = view.container.querySelector('.board-viewport');
  const panelButton = document.createElement('button');
  panelButton.textContent = 'Fiche de personnage';
  document.body.appendChild(panelButton);
  try {
    assert.equal(viewport.tabIndex, 0);
    panelButton.focus();
    assert.equal(document.activeElement, panelButton);

    await act(async () => {
      pointer(viewport, 'pointerdown', { x: 20, y: 20, id: 11 });
      pointer(viewport, 'pointerup', { x: 20, y: 20, buttons: 0, id: 11 });
    });
    assert.equal(document.activeElement, viewport, 'un clic dans le board lui donne le focus');

    panelButton.focus();
    assert.equal(document.activeElement, panelButton);
    assert.equal(viewport.contains(document.activeElement), false, 'le focus dans un panel sort du board');
  } finally {
    panelButton.remove();
    await view.unmount();
  }
});

test('Espace n’active le déplacement du board que lorsque le viewport a le focus', async () => {
  const view = await render(React.createElement(Board, boardProps(baseRoom)));
  const viewport = view.container.querySelector('.board-viewport');
  const panelButton = document.createElement('button');
  document.body.appendChild(panelButton);
  const space = () => new window.KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
  try {
    panelButton.focus();
    const outsideEvent = space();
    await act(async () => { panelButton.dispatchEvent(outsideEvent); });
    assert.equal(outsideEvent.defaultPrevented, false);
    assert.equal(viewport.classList.contains('space-pressed'), false);

    viewport.focus();
    const boardEvent = space();
    await act(async () => { viewport.dispatchEvent(boardEvent); });
    assert.equal(boardEvent.defaultPrevented, true);
    assert.equal(viewport.classList.contains('space-pressed'), true);
    await act(async () => { viewport.dispatchEvent(new window.KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true })); });
    assert.equal(viewport.classList.contains('space-pressed'), false);
  } finally {
    panelButton.remove();
    await view.unmount();
  }
});
