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
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'MouseEvent', 'Event', 'KeyboardEvent']) {
  Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-scene-ui-tests/', import.meta.url));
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
const [{ default: ScenePanel }, { default: SceneModal }, { default: Board }, React, { createRoot }] = await Promise.all([
  loadComponent('scene-panel', './components/ScenePanel.tsx'),
  loadComponent('scene-modal', './components/SceneModal.tsx'),
  loadComponent('board', './components/Board.tsx'),
  import('react'),
  import('react-dom/client'),
]);
const { act } = React;
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); window.close(); });

const now = new Date().toISOString();
const scenes = [
  { id: 'main', name: 'Crypte', chapter: 'Chapitre 1', visibility: 'public', createdAt: now, updatedAt: now },
  { id: 'public-2', name: 'Forêt', chapter: 'Chapitre 2', visibility: 'public', createdAt: now, updatedAt: now },
  { id: 'secret', name: 'Préparation', chapter: '', visibility: 'private', createdAt: now, updatedAt: now },
];
const room = {
  id: 'campaign', name: 'Campagne', scene: 'Crypte', chapter: 'Chapitre 1', sceneId: 'main', activeSceneId: 'main', sceneVisibility: 'public',
  scenes, revision: 1, createdAt: now, updatedAt: now,
  board: { width: 1600, height: 1000, bounds: { minX: 0, minY: 0, maxX: 1600, maxY: 1000 }, background: '', gridSize: 50, gridVisible: true, backgroundColor: '#171b22' },
  elements: [], characters: [], messages: [], rolls: [],
};
const user = (role) => ({ id: role, login: role, displayName: role === 'admin' ? 'MJ' : 'Joueur', role, campaignIds: ['campaign'], createdAt: now });

async function render(element) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { container, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

function sidebarElement(role, callbacks) {
  const isGm = role === 'admin';
  return React.createElement(ScenePanel, {
    room: { ...room, isGm, scenes: isGm ? scenes : scenes.filter((scene) => scene.visibility === 'public') },
    user: user(role), presence: [], onSceneSettings: () => undefined,
    onJoinScene: callbacks.join, onCreateScene: callbacks.create,
    onEditScene: callbacks.edit, onActivateScene: callbacks.activate,
    onDeleteScene: callbacks.remove,
  });
}

function callbacks() {
  const events = { joined: [], created: 0, edited: [], activated: [], removed: [] };
  events.join = (id) => events.joined.push(id);
  events.create = () => { events.created += 1; };
  events.edit = (id) => events.edited.push(id);
  events.activate = (id) => events.activated.push(id);
  events.remove = (id) => events.removed.push(id);
  return events;
}

test('un joueur navigue parmi les scènes visibles sans contrôles administrateur', async () => {
  const events = callbacks();
  const view = await render(sidebarElement('user', events));
  assert.equal(view.container.querySelectorAll('.scene-nav-item').length, 2);
  assert.equal(view.container.querySelector('.add-scene-button'), null);
  assert.equal(view.container.querySelector('.scene-nav-actions'), null);
  assert.ok(!view.container.textContent.includes('Préparation'));
  const buttons = view.container.querySelectorAll('.scene-nav-main');
  await act(async () => { buttons[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
  assert.deepEqual(events.joined, ['public-2']);
  await view.unmount();
});

test('un admin crée, modifie, active et supprime les scènes, mais pas une scène privée', async () => {
  const events = callbacks();
  const view = await render(sidebarElement('admin', events));
  assert.equal(view.container.querySelectorAll('.scene-nav-item').length, 3);
  assert.ok(view.container.querySelector('.add-scene-button'));
  assert.ok(view.container.textContent.includes('Privée · vous seul'));
  const items = [...view.container.querySelectorAll('.scene-nav-item')];
  const activationButtons = items.map((item) => item.querySelector('.scene-activate-button'));
  assert.equal(activationButtons[0].disabled, false); // réactivation possible pour ramener tous les joueurs
  assert.equal(activationButtons[2].disabled, true); // privée
  assert.equal(activationButtons[1].disabled, false);
  await act(async () => { activationButtons[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
  assert.deepEqual(events.activated, ['public-2']);
  await act(async () => { view.container.querySelector('.add-scene-button').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
  assert.equal(events.created, 1);
  await act(async () => { items[2].querySelector('.scene-nav-actions .icon-button').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
  assert.deepEqual(events.edited, ['secret']);
  // Suppression : un bouton corbeille par scène, actif tant qu'il en reste d'autres.
  const deleteButtons = items.map((item) => item.querySelector('.scene-nav-actions .icon-button.danger'));
  assert.ok(deleteButtons.every(Boolean));
  assert.equal(deleteButtons[0].disabled, false);
  await act(async () => { deleteButtons[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
  assert.deepEqual(events.removed, ['public-2']);
  await view.unmount();
});

test('la dernière scène de la campagne ne peut pas être supprimée', async () => {
  const events = callbacks();
  const view = await render(React.createElement(ScenePanel, {
    room: { ...room, isGm: true, scenes: [scenes[0]] },
    user: user('admin'), presence: [], onSceneSettings: () => undefined,
    onJoinScene: events.join, onCreateScene: events.create, onEditScene: events.edit,
    onActivateScene: events.activate, onDeleteScene: events.remove,
  }));
  const deleteButton = view.container.querySelector('.scene-nav-actions .icon-button.danger');
  assert.ok(deleteButton);
  assert.equal(deleteButton.disabled, true);
  assert.match(deleteButton.title, /dernière scène/i);
  await act(async () => { deleteButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
  assert.deepEqual(events.removed, []);
  await view.unmount();
});

test('la modale de scène transmet le nom, le chapitre et la visibilité choisie', async () => {
  const submissions = [];
  const view = await render(React.createElement(SceneModal, {
    defaultChapter: 'Chapitre 3', onClose: () => undefined,
    onSubmit: async (payload) => { submissions.push(payload); },
  }));
  const inputs = view.container.querySelectorAll('.scene-form-field input');
  const setValue = (input, value) => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  await act(async () => { setValue(inputs[0], 'Les profondeurs'); });
  const privateRadio = view.container.querySelector('input[value="private"]');
  await act(async () => { privateRadio.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
  await act(async () => { view.container.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
  // En création, la scène suit la couleur du thème par défaut (backgroundColor: '').
  assert.deepEqual(submissions, [{ name: 'Les profondeurs', chapter: 'Chapitre 3', visibility: 'private', backgroundColor: '' }]);
  await view.unmount();
});

test('la modale de scène transmet la couleur de fond choisie ou le repli thème', async () => {
  const submissions = [];
  const scene = { id: 'main', name: 'Crypte', chapter: 'Chapitre 1', visibility: 'public', backgroundColor: '#aabbcc', createdAt: now, updatedAt: now };
  const view = await render(React.createElement(SceneModal, {
    scene, onClose: () => undefined,
    onSubmit: async (payload) => { submissions.push(payload); },
  }));
  const colorInput = view.container.querySelector('input[type="color"]');
  const themeCheckbox = view.container.querySelector('.scene-color-theme input');
  // En édition, la couleur stockée est proposée et le repli thème est décoché.
  assert.equal(colorInput.value, '#aabbcc');
  assert.equal(themeCheckbox.checked, false);
  const setValue = (input, value) => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  const submit = () => view.container.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  // Choisir une couleur la transmet telle quelle.
  await act(async () => { setValue(colorInput, '#112233'); });
  await act(async () => { submit(); });
  assert.equal(submissions[0].backgroundColor, '#112233');
  // Cocher « Suivre la couleur du thème » envoie '' (repli thème).
  await act(async () => { themeCheckbox.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
  assert.equal(colorInput.disabled, true);
  await act(async () => { submit(); });
  assert.equal(submissions[1].backgroundColor, '');
  await view.unmount();
});

test('une nouvelle scène affiche un tableau blanc sans image de fond cassée', async () => {
  const blankRoom = { ...room, scene: 'Nouvelle scène', sceneId: 'new-scene', board: { ...room.board, background: '' } };
  const noop = () => undefined;
  const view = await render(React.createElement(Board, {
    room: blankRoom, tool: 'select', onToolChange: noop, selectedIds: [], onSelect: noop,
    camera: { x: 0, y: 0, scale: 1 }, onCameraChange: noop, fitSignal: 0, presence: [], self: null,
    onAddElement: noop, onUpdateElement: noop, onPatchElements: noop, onEditElement: noop, onOpenCard: noop, onOpenLibrary: noop,
    onDropFiles: noop, onDropAsset: noop, onCursor: noop, onNotify: noop,
  }));
  assert.equal(view.container.querySelector('.board-background'), null);
  assert.ok(view.container.querySelector('.board-grid'));
  await view.unmount();
});

test('une demande de centrage déplace la caméra sur l’image dans le viewport', async () => {
  const originalRect = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = () => ({
    x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON: () => ({}),
  });
  const image = { id: 'image-1', type: 'image', x: 100, y: 100, width: 200, height: 100, rotation: 0, z: 1, data: { image: '/assets/chest.svg', label: 'Coffre' } };
  const changes = [];
  const noop = () => undefined;
  let view;
  try {
    view = await render(React.createElement(Board, {
      room: { ...room, elements: [image] }, tool: 'select', onToolChange: noop, selectedIds: [image.id], onSelect: noop,
      camera: { x: 0, y: 0, scale: 2 }, onCameraChange: (camera) => changes.push(camera), fitSignal: 0,
      centerRequest: { elementId: image.id, sceneId: room.sceneId }, presence: [], self: null,
      onAddElement: noop, onUpdateElement: noop, onPatchElements: noop, onEditElement: noop, onOpenCard: noop, onOpenLibrary: noop,
      onDropFiles: noop, onDropAsset: noop, onCursor: noop, onNotify: noop,
    }));
    assert.deepEqual(changes[0], { x: 100, y: 100, scale: 2 });
  } finally {
    window.HTMLElement.prototype.getBoundingClientRect = originalRect;
    if (view) await view.unmount();
  }
});
