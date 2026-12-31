import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { richTextTestStubPlugin } from './richTextTestStub.mjs';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Element', 'Node', 'MouseEvent', 'Event', 'KeyboardEvent', 'getComputedStyle']) {
  Object.defineProperty(globalThis, key, { value: key === 'getComputedStyle' ? window.getComputedStyle.bind(window) : window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON: () => ({}) });
let captureCalls = 0;
window.HTMLElement.prototype.setPointerCapture = function (pointerId) { captureCalls += 1; this.__pointerId = pointerId; };
window.HTMLElement.prototype.hasPointerCapture = function (pointerId) { return this.__pointerId === pointerId; };
window.HTMLElement.prototype.releasePointerCapture = function () { delete this.__pointerId; };

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-note-tests/', import.meta.url));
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
    plugins: [richTextTestStubPlugin],
    external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
  });
  return import(pathToFileURL(outfile).href);
}
const [{ default: Board }, { ElementModal }, React, { createRoot }] = await Promise.all([
  loadComponent('board', './components/Board.tsx'),
  loadComponent('modals', './components/Modals.tsx'),
  import('react'),
  import('react-dom/client'),
]);
const { act } = React;
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); window.close(); });

const note = { id: 'note-1', type: 'note', x: 100, y: 100, width: 230, height: 150, rotation: 0, z: 1, data: { text: 'Texte initial', color: '#e7c76d', author: 'MJ' } };
const room = { id: 'test', name: 'Test', scene: 'Test', chapter: '', revision: 1, createdAt: '', updatedAt: '', board: { width: 1600, height: 1000, bounds: { minX: 0, minY: 0, maxX: 1600, maxY: 1000 }, background: '/map-crypt.svg', gridSize: 50, gridVisible: true, backgroundColor: '#171b22' }, elements: [note], characters: [], messages: [], rolls: [] };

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

function boardElement(overrides = {}) {
  return React.createElement(Board, {
    room, tool: 'select', selectedIds: [], onSelect: () => undefined, camera: { x: 0, y: 0, scale: 1 }, onCameraChange: () => undefined,
    fitSignal: 0, presence: [], self: null, onAddElement: () => undefined, onUpdateElement: () => undefined,
    onPatchElements: () => undefined, onEditElement: () => undefined, onOpenCard: () => undefined,
    onOpenLibrary: () => undefined, onDropFiles: () => undefined, onDropAsset: () => undefined,
    onCursor: () => undefined, onNotify: () => undefined, ...overrides,
  });
}

function setValue(input, value) {
  const prototype = input.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, String(value));
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  input.dispatchEvent(new window.Event('change', { bubbles: true }));
}

test('un simple clic ne capture pas le pointeur et le double-clic ouvre la note', async () => {
  captureCalls = 0;
  const edits = [];
  const updates = [];
  function Harness() {
    const [selectedIds, setSelectedIds] = React.useState([]);
    return boardElement({ selectedIds, onSelect: setSelectedIds, onEditElement: (id) => edits.push(id), onUpdateElement: (...args) => updates.push(args) });
  }
  const view = await render(React.createElement(Harness));
  const element = view.container.querySelector('.element-note');
  assert.ok(element);
  for (const id of [1, 2]) {
    await act(async () => {
      pointer(element, 'pointerdown', { x: 180, y: 160, id });
      pointer(element, 'pointerup', { x: 180, y: 160, buttons: 0, id });
    });
  }
  assert.equal(captureCalls, 0, 'un clic simple ne doit pas capturer le pointeur');
  assert.equal(updates.length, 0, 'un clic simple ne doit pas modifier la note');
  await act(async () => { element.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true, cancelable: true })); });
  assert.deepEqual(edits, ['note-1']);
  await view.unmount();
});

test('les huit poignées du post-it sont hors du calque plié et redimensionnent', async () => {
  captureCalls = 0;
  const updates = [];
  const view = await render(boardElement({ selectedIds: ['note-1'], onUpdateElement: (...args) => updates.push(args) }));
  const element = view.container.querySelector('.element-note');
  const surface = element.querySelector('.note-surface');
  const handles = element.querySelectorAll('[data-resize-handle]');
  assert.equal(handles.length, 8);
  const bottomRight = element.querySelector('[data-resize-handle="br"]');
  assert.equal(surface.contains(bottomRight), false, 'le clip-path du papier ne doit pas contenir les poignées');
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => { pointer(bottomRight, 'pointerdown', { x: 330, y: 250, id: 7 }); });
  await act(async () => { pointer(viewport, 'pointermove', { x: 430, y: 300, id: 7 }); });
  await act(async () => { pointer(viewport, 'pointerup', { x: 430, y: 300, buttons: 0, id: 7 }); });
  assert.ok(captureCalls > 0, 'le glissement d’une poignée capture le pointeur');
  const lastPatch = updates.at(-1)?.[1];
  assert.equal(lastPatch.width, 330);
  assert.equal(lastPatch.height, 200);
  await view.unmount();
});

test('la modification attend la confirmation avant de fermer', async () => {
  let resolveSave;
  let savedPatch;
  let closeCalls = 0;
  const confirmation = new Promise((resolve) => { resolveSave = resolve; });
  const view = await render(React.createElement(ElementModal, { element: note, onClose: () => { closeCalls += 1; }, onSave: (patch) => { savedPatch = patch; return confirmation; } }));
  const textarea = view.container.querySelector('textarea[aria-label="Contenu du post-it"]');
  await act(async () => { setValue(textarea, 'Nouveau texte'); });
  const labels = [...view.container.querySelectorAll('.element-dimensions label')];
  const width = labels.find((label) => label.textContent.includes('LARGEUR')).querySelector('input');
  const height = labels.find((label) => label.textContent.includes('HAUTEUR')).querySelector('input');
  await act(async () => { setValue(width, 420); setValue(height, 240); });
  const save = view.container.querySelector('.modal-footer .primary-button');
  await act(async () => { save.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); await Promise.resolve(); });
  assert.equal(savedPatch.data.text, 'Nouveau texte');
  assert.equal(savedPatch.width, 420);
  assert.equal(savedPatch.height, 240);
  assert.equal(closeCalls, 0, 'la fenêtre reste ouverte pendant la sauvegarde');
  assert.equal(save.disabled, true);
  await act(async () => { resolveSave(); await confirmation; });
  assert.equal(closeCalls, 1);
  await view.unmount();
});

test('une erreur de sauvegarde reste visible et ne ferme pas la fenêtre', async () => {
  let closeCalls = 0;
  const view = await render(React.createElement(ElementModal, { element: note, onClose: () => { closeCalls += 1; }, onSave: async () => { throw new Error('API indisponible'); } }));
  const save = view.container.querySelector('.modal-footer .primary-button');
  await act(async () => { save.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); await Promise.resolve(); await Promise.resolve(); });
  assert.equal(closeCalls, 0);
  assert.equal(view.container.querySelector('[role="alert"]').textContent, 'API indisponible');
  assert.equal(save.disabled, false, 'le bouton permet de réessayer');
  await view.unmount();
});
