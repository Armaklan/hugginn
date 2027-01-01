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

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-crop-tests/', import.meta.url));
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
const image = { id: 'img-1', type: 'image', x: 100, y: 100, width: 200, height: 100, rotation: 0, z: 1, data: { image: '/uploads/table.png', label: 'Table' } };
const token = { id: 'tok-1', type: 'token', x: 400, y: 100, width: 82, height: 82, rotation: 0, z: 2, data: { image: '/avatars/lyra.svg', label: 'Lyra', color: '#d7b46a' } };
const note = { id: 'note-1', type: 'note', x: 100, y: 300, width: 230, height: 150, rotation: 0, z: 3, data: { text: 'Note' } };

function boardProps(room, overrides = {}) {
  const noop = () => undefined;
  return {
    room, tool: 'select', onToolChange: noop, shapePresetId: 'rect', selectedIds: [], onSelect: noop,
    camera: { x: 0, y: 0, scale: 1 }, onCameraChange: noop, fitSignal: 0, presence: [], self: null,
    onAddElement: noop, onUpdateElement: noop, onPatchElements: noop, onEditElement: noop, onOpenCard: noop,
    onDropFiles: noop, onCursor: noop,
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

function click(target) {
  target.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
}

test('la barre de sélection flotte dans le viewport, sans nom ni taille ni bouton Modifier', async () => {
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [image] }, { selectedIds: ['img-1'] })));
  const toolbar = view.container.querySelector('.selection-toolbar');
  assert.ok(toolbar, 'barre flottante présente');
  assert.ok(toolbar.closest('.board-viewport'), 'rendue dans le viewport du board (positionnée à côté de l’élément)');
  // L’ancien bloc nom / taille / « Modifier l’élément sélectionné » a disparu :
  assert.equal(toolbar.querySelector('.selected-element-open'), null);
  assert.equal(toolbar.textContent.includes('Table'), false, 'le nom de l’élément n’est plus affiché');
  assert.equal(toolbar.textContent.includes('200'), false, 'la taille n’est plus affichée');
  // Les actions historiques restent disponibles :
  assert.ok(toolbar.querySelector('[aria-label="Verrouiller la position"]'));
  assert.ok(toolbar.querySelector('[aria-label="Supprimer la sélection"]'));
  assert.ok(toolbar.querySelector('[aria-label="Désélectionner"]'));
  // Et les deux nouvelles actions de rognage pour une image seule :
  assert.ok(toolbar.querySelector('[aria-label="Rogner l’élément"]'));
  assert.ok(toolbar.querySelector('[aria-label="Rogner dans une forme"]'));
  await view.unmount();
});

test('les boutons Rogner / Forme n’apparaissent que pour une image ou un jeton seul', async () => {
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [note] }, { selectedIds: ['note-1'] })));
  const toolbar = view.container.querySelector('.selection-toolbar');
  assert.ok(toolbar);
  assert.equal(toolbar.querySelector('[aria-label="Rogner l’élément"]'), null);
  assert.equal(toolbar.querySelector('[aria-label="Rogner dans une forme"]'), null);
  await view.unmount();
});

test('sélection multiple : compteur affiché, pas de rognage, lien proposé pour deux éléments', async () => {
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [image, token] }, { selectedIds: ['img-1', 'tok-1'] })));
  const toolbar = view.container.querySelector('.selection-toolbar');
  assert.ok(toolbar.textContent.includes('2 éléments'));
  assert.equal(toolbar.querySelector('[aria-label="Rogner l’élément"]'), null);
  assert.ok(toolbar.querySelector('[aria-label="Grouper"]'));
  assert.ok(toolbar.querySelector('[aria-label="Créer un lien entre ces deux éléments"]'));
  await view.unmount();
});

test('un élément avec data.crop rend son contenu décalé dans un cadre rogné', async () => {
  const cropped = { ...image, data: { ...image.data, crop: { x: 0.5, y: 0, w: 0.5, h: 1 } } };
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [cropped] })));
  const frame = view.container.querySelector('.element-image .element-crop-frame');
  assert.ok(frame, 'cadre de rognage présent');
  const inner = frame.querySelector('.element-crop-inner');
  assert.ok(inner, 'contenu intérieur décalé');
  assert.equal(inner.style.width, '200%');
  assert.equal(inner.style.height, '100%');
  assert.equal(inner.style.left, '-100%');
  assert.equal(inner.style.top, '0%');
  await view.unmount();
});

test('sans rognage, l’image garde son rendu direct historique (pas de cadre)', async () => {
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [image] })));
  assert.equal(view.container.querySelector('.element-image .element-crop-frame'), null);
  assert.ok(view.container.querySelector('.element-image img.board-image'));
  await view.unmount();
});

test('data.cropShape applique le clip CSS de la forme sur le visuel de l’image', async () => {
  const shaped = { ...image, data: { ...image.data, cropShape: 'diamond' } };
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [shaped] })));
  const frame = view.container.querySelector('.element-image .element-crop-frame');
  assert.ok(frame, 'cadre présent dès qu’une forme est appliquée');
  assert.equal(frame.style.clipPath, 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)');
  await view.unmount();
});

test('un jeton rogné en cercle porte le clip sur son anneau', async () => {
  const shaped = { ...token, data: { ...token.data, cropShape: 'circle' } };
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [shaped] })));
  const circle = view.container.querySelector('.element-token .token-circle');
  assert.ok(circle);
  assert.equal(circle.style.clipPath, 'circle(closest-side at 50% 50%)');
  await view.unmount();
});

test('rognage interactif : overlay, glisser d’une poignée puis application du patch', async () => {
  const updates = [];
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [image] }, {
    selectedIds: ['img-1'],
    onUpdateElement: (id, patch, sync) => updates.push({ id, patch, sync }),
  })));
  // Entrer en mode rognage depuis la barre flottante :
  await act(async () => { click(view.container.querySelector('[aria-label="Rogner l’élément"]')); });
  const overlay = view.container.querySelector('.crop-overlay');
  assert.ok(overlay, 'surcouche de rognage affichée');
  assert.ok(overlay.querySelector('.crop-rect'), 'rectangle de rognage présent');
  assert.equal(overlay.querySelectorAll('.crop-handle').length, 8, 'huit poignées');
  // La barre devient Appliquer / Annuler :
  assert.ok(view.container.querySelector('[aria-label="Appliquer le rognage"]'));
  assert.ok(view.container.querySelector('[aria-label="Annuler le rognage"]'));
  // Glisser la poignée du bord droit (rc) de x=300 à x=200 (caméra identité,
  // viewport en 0,0 dans jsdom) : le rectangle passe à la moitié gauche.
  const handle = overlay.querySelector('.crop-handle-rc');
  await act(async () => { pointer(handle, 'pointerdown', { x: 300, y: 150, id: 3 }); });
  await act(async () => { pointer(overlay, 'pointermove', { x: 200, y: 150, id: 3 }); });
  await act(async () => { pointer(overlay, 'pointerup', { x: 200, y: 150, buttons: 0, id: 3 }); });
  // Appliquer : un seul patch synchronisé, boîte rétrécie, crop cumulé.
  await act(async () => { click(view.container.querySelector('[aria-label="Appliquer le rognage"]')); });
  assert.equal(updates.length, 1);
  const { id, patch, sync } = updates[0];
  assert.equal(id, 'img-1');
  assert.equal(sync, true);
  assert.equal(patch.x, 100);
  assert.equal(patch.y, 100);
  assert.equal(patch.width, 100);
  assert.equal(patch.height, 100);
  assert.deepEqual(patch.data.crop, { x: 0, y: 0, w: 0.5, h: 1 });
  assert.equal(view.container.querySelector('.crop-overlay'), null, 'overlay refermé après application');
  await view.unmount();
});

test('annuler le rognage n’envoie aucun patch', async () => {
  const updates = [];
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [image] }, {
    selectedIds: ['img-1'],
    onUpdateElement: (id, patch, sync) => updates.push({ id, patch, sync }),
  })));
  await act(async () => { click(view.container.querySelector('[aria-label="Rogner l’élément"]')); });
  assert.ok(view.container.querySelector('.crop-overlay'));
  await act(async () => { click(view.container.querySelector('[aria-label="Annuler le rognage"]')); });
  assert.equal(view.container.querySelector('.crop-overlay'), null);
  assert.equal(updates.length, 0, 'aucun patch envoyé');
  await view.unmount();
});

test('Échap annule le rognage en cours quand le board a le focus', async () => {
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [image] }, { selectedIds: ['img-1'] })));
  await act(async () => { click(view.container.querySelector('[aria-label="Rogner l’élément"]')); });
  assert.ok(view.container.querySelector('.crop-overlay'));
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => { viewport.focus(); });
  await act(async () => {
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  assert.equal(view.container.querySelector('.crop-overlay'), null, 'rognage annulé par Échap');
  await view.unmount();
});

test('menu Forme : les formes proposées, application d’un losange puis retrait', async () => {
  const updates = [];
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [image] }, {
    selectedIds: ['img-1'],
    onUpdateElement: (id, patch, sync) => updates.push({ id, patch, sync }),
  })));
  await act(async () => { click(view.container.querySelector('[aria-label="Rogner dans une forme"]')); });
  const menu = view.container.querySelector('.crop-shape-menu');
  assert.ok(menu, 'menu des formes ouvert');
  const items = [...menu.querySelectorAll('.crop-shape-item')];
  assert.deepEqual(items.map((item) => item.textContent), ['Aucune', 'Ovale', 'Cercle', 'Triangle', 'Losange', 'Hexagone', 'Étoile']);
  // Choisir « Losange » : patch data.cropShape envoyé, menu refermé.
  await act(async () => { click(items[4]); });
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0].patch, { data: { cropShape: 'diamond' } });
  assert.equal(updates[0].sync, true);
  assert.equal(view.container.querySelector('.crop-shape-menu'), null, 'menu refermé après choix');
  await view.unmount();
});
