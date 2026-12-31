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
window.HTMLElement.prototype.setPointerCapture = function (pointerId) { this.__pointerId = pointerId; };
window.HTMLElement.prototype.hasPointerCapture = function (pointerId) { return this.__pointerId === pointerId; };
window.HTMLElement.prototype.releasePointerCapture = function () { delete this.__pointerId; };

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-gauge-tests/', import.meta.url));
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

const now = new Date().toISOString();
const baseRoom = {
  id: 'campaign', name: 'Campagne', scene: 'Crypte', chapter: '', sceneId: 'main', activeSceneId: 'main', sceneVisibility: 'public',
  scenes: [{ id: 'main', name: 'Crypte', chapter: '', visibility: 'public', createdAt: now, updatedAt: now }],
  revision: 1, createdAt: now, updatedAt: now,
  board: { width: 1600, height: 1000, bounds: { minX: 0, minY: 0, maxX: 1600, maxY: 1000 }, background: '', gridSize: 50, gridVisible: true, backgroundColor: '#171b22' },
  elements: [], characters: [], messages: [], rolls: [], notes: [],
};

const gauge = (overrides = {}) => ({
  id: 'gauge-1', type: 'gauge', x: 100, y: 100, width: 170, height: 170, rotation: 0, z: 1,
  data: { label: 'Progression', gaugeShape: 'round', segments: 6, filled: 0, color: '#ff0000', fill: '#00ff00' },
  ...overrides,
});

async function render(element) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { container, root, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

function boardElement(overrides = {}) {
  return React.createElement(Board, {
    room: baseRoom, tool: 'select', selectedIds: [], onSelect: () => undefined, camera: { x: 0, y: 0, scale: 1 }, onCameraChange: () => undefined,
    fitSignal: 0, presence: [], self: null, onAddElement: () => undefined, onUpdateElement: () => undefined,
    onPatchElements: () => undefined, onEditElement: () => undefined, onOpenCard: () => undefined,
    onOpenLibrary: () => undefined, onDropFiles: () => undefined, onDropAsset: () => undefined,
    onCursor: () => undefined, onNotify: () => undefined, ...overrides,
  });
}

function pointer(target, type, { x = 0, y = 0, buttons = 1, id = 1 } = {}) {
  const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons });
  Object.defineProperty(event, 'pointerId', { value: id });
  Object.defineProperty(event, 'pointerType', { value: 'mouse' });
  target.dispatchEvent(event);
}

function setValue(input, value) {
  const prototype = input.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype
    : input.tagName === 'SELECT' ? window.HTMLSelectElement.prototype
    : window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, String(value));
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  input.dispatchEvent(new window.Event('change', { bubbles: true }));
}

test('un cadran rond affiche un tronçon visible par segment et son libellé en dessous', async () => {
  const element = gauge({ data: { label: 'Progression', gaugeShape: 'round', segments: 6, filled: 3, color: '#ff0000', fill: '#00ff00' } });
  const view = await render(boardElement({ room: { ...baseRoom, elements: [element] } }));
  const root = view.container.querySelector('.element-gauge');
  assert.ok(root, 'élément cadran présent');
  const segments = root.querySelectorAll('path.gauge-segment');
  assert.equal(segments.length, 6, 'six tronçons visibles');
  const fills = [...segments].map((segment) => segment.getAttribute('fill'));
  assert.deepEqual(fills, ['#ff0000', '#ff0000', '#ff0000', '#00ff00', '#00ff00', '#00ff00']);
  const label = root.querySelector('.gauge-label');
  assert.ok(label, 'libellé présent');
  assert.equal(label.textContent, 'Progression');
  await view.unmount();
});

test('un cadran en barre affiche ses tronçons sous forme de rectangles', async () => {
  const element = gauge({ data: { label: 'Barre', gaugeShape: 'bar', segments: 4, filled: 1, color: '#ff0000', fill: '#00ff00' } });
  const view = await render(boardElement({ room: { ...baseRoom, elements: [element] } }));
  const segments = view.container.querySelectorAll('.element-gauge rect.gauge-segment');
  assert.equal(segments.length, 4);
  const fills = [...segments].map((segment) => segment.getAttribute('fill'));
  assert.deepEqual(fills, ['#ff0000', '#00ff00', '#00ff00', '#00ff00']);
  await view.unmount();
});

test('un clic sur un tronçon remplit les tronçons jusqu’à lui', async () => {
  const updates = [];
  const selections = [];
  const element = gauge();
  const view = await render(boardElement({
    room: { ...baseRoom, elements: [element] },
    onUpdateElement: (...args) => updates.push(args),
    onSelect: (ids) => selections.push(ids),
  }));
  const segments = view.container.querySelectorAll('.element-gauge path.gauge-segment');
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => {
    pointer(segments[2], 'pointerdown', { x: 150, y: 120, id: 3 });
    pointer(viewport, 'pointerup', { x: 150, y: 120, buttons: 0, id: 3 });
  });
  assert.equal(updates.length, 1);
  const [id, patch, sync] = updates[0];
  assert.equal(id, 'gauge-1');
  assert.equal(patch.data.filled, 3, 'trois tronçons remplis après un clic sur le troisième');
  assert.equal(sync, true, 'le remplissage est synchronisé');
  assert.deepEqual(selections.at(-1), ['gauge-1'], 'le cadran est sélectionné');
  await view.unmount();
});

test('un clic sur le dernier tronçon rempli le vide', async () => {
  const updates = [];
  const element = gauge({ data: { label: 'Progression', gaugeShape: 'round', segments: 6, filled: 3, color: '#ff0000', fill: '#00ff00' } });
  const view = await render(boardElement({ room: { ...baseRoom, elements: [element] }, onUpdateElement: (...args) => updates.push(args) }));
  const segments = view.container.querySelectorAll('.element-gauge path.gauge-segment');
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => {
    pointer(segments[2], 'pointerdown', { x: 150, y: 120, id: 4 });
    pointer(viewport, 'pointerup', { x: 150, y: 120, buttons: 0, id: 4 });
  });
  assert.equal(updates.length, 1);
  assert.equal(updates[0][1].data.filled, 2);
  await view.unmount();
});

test('glisser depuis un tronçon déplace le cadran sans le remplir', async () => {
  const updates = [];
  const patches = [];
  const element = gauge();
  const view = await render(boardElement({
    room: { ...baseRoom, elements: [element] },
    onUpdateElement: (...args) => updates.push(args),
    onPatchElements: (...args) => patches.push(args),
  }));
  const segment = view.container.querySelector('.element-gauge path.gauge-segment');
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => { pointer(segment, 'pointerdown', { x: 150, y: 120, id: 5 }); });
  await act(async () => { pointer(viewport, 'pointermove', { x: 260, y: 220, id: 5 }); });
  await act(async () => { pointer(viewport, 'pointerup', { x: 260, y: 220, buttons: 0, id: 5 }); });
  assert.equal(updates.length, 0, 'aucun remplissage pendant un glisser');
  assert.ok(patches.length > 0, 'le déplacement passe par des patchs groupés');
  const lastPatch = patches.at(-1)[0][0].patch;
  assert.equal(lastPatch.x, 210);
  assert.equal(lastPatch.y, 200);
  assert.equal(lastPatch.data, undefined, 'le patch de déplacement ne touche pas aux données');
  await view.unmount();
});

test('le double-clic sur un cadran ouvre son édition', async () => {
  const edits = [];
  const element = gauge();
  const view = await render(boardElement({ room: { ...baseRoom, elements: [element] }, onEditElement: (id) => edits.push(id) }));
  const root = view.container.querySelector('.element-gauge');
  await act(async () => { root.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true, cancelable: true })); });
  assert.deepEqual(edits, ['gauge-1']);
  await view.unmount();
});

test('l’outil Cadran crée un cadran rond de six tronçons puis rend la main', async () => {
  const added = [];
  const toolChanges = [];
  const view = await render(boardElement({
    tool: 'gauge',
    onAddElement: (element) => added.push(element),
    onToolChange: (tool) => toolChanges.push(tool),
  }));
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => { pointer(viewport, 'pointerdown', { x: 400, y: 300, id: 6 }); });
  assert.equal(added.length, 1);
  const created = added[0];
  assert.equal(created.type, 'gauge');
  assert.equal(created.data.gaugeShape, 'round');
  assert.equal(created.data.segments, 6);
  assert.equal(created.data.filled, 0);
  assert.equal(created.data.label, 'Cadran');
  assert.ok(created.data.color && created.data.fill, 'couleurs par défaut présentes');
  assert.deepEqual(toolChanges, ['select']);
  await view.unmount();
});

test('la modale édite forme, tronçons, remplissage et les deux couleurs', async () => {
  const element = gauge({ data: { label: 'Progression', gaugeShape: 'round', segments: 6, filled: 3, color: '#ff0000', fill: '#00ff00' } });
  let savedPatch;
  let closeCalls = 0;
  const view = await render(React.createElement(ElementModal, {
    element,
    onClose: () => { closeCalls += 1; },
    onSave: async (patch) => { savedPatch = patch; },
  }));
  assert.match(view.container.querySelector('.modal-header').textContent, /CADRAN/);
  const form = view.container.querySelector('select');
  assert.ok(form, 'sélecteur de forme présent');
  assert.equal(form.value, 'round');
  const fields = [...view.container.querySelectorAll('.element-edit-body label')];
  const fieldInput = (text) => fields.find((label) => label.textContent.includes(text))?.querySelector('input, select');
  assert.equal(fieldInput('TRONÇONS').value, '6');
  assert.equal(fieldInput('TRONÇONS REMPLIS').value, '3');
  assert.equal(fieldInput('LIBELLÉ').value, 'Progression');
  const colorInputs = [...view.container.querySelectorAll('.color-edit input[type="color"]')];
  assert.equal(colorInputs.length, 2, 'deux couleurs : tronçons remplis et fond');
  assert.equal(colorInputs[0].value, '#ff0000');
  assert.equal(colorInputs[1].value, '#00ff00');

  await act(async () => {
    setValue(form, 'bar');
    setValue(fieldInput('TRONÇONS'), 8);
    setValue(fieldInput('TRONÇONS REMPLIS'), 5);
    setValue(fieldInput('LIBELLÉ'), 'Rituel');
  });
  const save = view.container.querySelector('.modal-footer .primary-button');
  await act(async () => { save.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); await Promise.resolve(); await Promise.resolve(); });
  assert.ok(savedPatch, 'patch enregistré');
  assert.equal(savedPatch.data.gaugeShape, 'bar');
  assert.equal(savedPatch.data.segments, 8);
  assert.equal(savedPatch.data.filled, 5);
  assert.equal(savedPatch.data.label, 'Rituel');
  assert.equal(savedPatch.data.color, '#ff0000');
  assert.equal(savedPatch.data.fill, '#00ff00');
  assert.equal(closeCalls, 1);
  await view.unmount();
});

test('la modale borne le remplissage au nombre de tronçons', async () => {
  const element = gauge({ data: { label: 'Progression', gaugeShape: 'round', segments: 6, filled: 3, color: '#ff0000', fill: '#00ff00' } });
  let savedPatch;
  const view = await render(React.createElement(ElementModal, { element, onClose: () => undefined, onSave: async (patch) => { savedPatch = patch; } }));
  const fields = [...view.container.querySelectorAll('.element-edit-body label')];
  const fieldInput = (text) => fields.find((label) => label.textContent.includes(text))?.querySelector('input, select');
  await act(async () => {
    setValue(fieldInput('TRONÇONS'), 2);
    setValue(fieldInput('TRONÇONS REMPLIS'), 99);
  });
  const save = view.container.querySelector('.modal-footer .primary-button');
  await act(async () => { save.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); await Promise.resolve(); await Promise.resolve(); });
  assert.equal(savedPatch.data.segments, 2);
  assert.equal(savedPatch.data.filled, 2, 'le remplissage est borné par les tronçons');
  await view.unmount();
});
