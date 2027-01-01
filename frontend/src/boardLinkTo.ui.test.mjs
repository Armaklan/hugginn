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

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-linkto-tests/', import.meta.url));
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
const source = { id: 'source-1', type: 'image', x: 100, y: 100, width: 200, height: 100, rotation: 0, z: 1, data: { image: '/uploads/porte.png', label: 'Porte' } };
const target = { id: 'target-1', type: 'token', x: 600, y: 400, width: 300, height: 200, rotation: 0, z: 2, data: { image: '/avatars/gardien.svg', label: 'Gardien', color: '#a65f58' } };
const tokenA = { id: 'token-a', type: 'token', x: 100, y: 100, width: 82, height: 82, rotation: 0, z: 5, data: { label: 'Lyra', image: '/avatars/lyra.svg', color: '#d7b46a' } };
const tokenB = { id: 'token-b', type: 'token', x: 500, y: 300, width: 82, height: 82, rotation: 0, z: 5, data: { label: 'Gardien', image: '/avatars/gardien.svg', color: '#a65f58' } };
const link = {
  id: 'link-1', type: 'link', x: 0, y: 0, width: 1, height: 1, rotation: 0, z: 4,
  data: { from: 'token-a', to: 'token-b', label: 'Menace', color: '#d47b6d', strokeWidth: 2.5, curve: 0.2, arrowFrom: false, arrowTo: true, dashed: false, fontSize: 13 },
};
const character = { id: 'char-1', name: 'Lyra', class: 'Mage', level: 3, player: 'Alice', avatar: '', color: '#d7b46a', hp: 10, maxHp: 10, status: '', stats: {} };
const journalNote = { id: 'note-1', title: 'Session 1', content: 'Le groupe descend dans la crypte.', author: 'MJ', createdAt: now, updatedAt: now };
const cardNote = { id: 'note-card', title: 'Carte secrete', content: '', author: 'MJ', createdAt: now, updatedAt: now, kind: 'card' };
const scene2 = { id: 'scene-2', name: 'Taverne', chapter: '', visibility: 'public', createdAt: now, updatedAt: now };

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

function pointer(target, type, { x = 0, y = 0, button = 0, buttons = 1, id = 1, shiftKey = false } = {}) {
  const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button, buttons, shiftKey });
  Object.defineProperty(event, 'pointerId', { value: id });
  Object.defineProperty(event, 'pointerType', { value: 'mouse' });
  target.dispatchEvent(event);
}

function click(target) {
  target.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
}

/** Remplace getBoundingClientRect par un viewport 1000×800 le temps du test. */
async function withViewportRect(fn) {
  const original = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON: () => ({}) });
  try { return await fn(); } finally { window.HTMLElement.prototype.getBoundingClientRect = original; }
}

/** Laisse passer le « fit » initial du Board (timer de 60 ms) puis vide les
 *  appels caméra enregistrés, pour des assertions déterministes. */
async function settleFit(changes) {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
  changes.length = 0;
}

test('clic droit maintenu : glisser déplace la vue comme la molette centrale', async () => {
  const changes = [];
  const view = await render(React.createElement(Board, boardProps(baseRoom, { onCameraChange: (camera) => changes.push(camera) })));
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => { pointer(viewport, 'pointerdown', { x: 400, y: 300, button: 2, buttons: 2, id: 5 }); });
  await act(async () => { pointer(viewport, 'pointermove', { x: 460, y: 340, button: 2, buttons: 2, id: 5 }); });
  await act(async () => { pointer(viewport, 'pointerup', { x: 460, y: 340, button: 2, buttons: 0, id: 5 }); });
  assert.deepEqual(changes, [{ x: 60, y: 40, scale: 1 }], 'caméra déplacée du delta du glisser');
  // Le menu contextuel natif est neutralisé sur le board.
  const contextMenu = new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  viewport.dispatchEvent(contextMenu);
  assert.equal(contextMenu.defaultPrevented, true);
  await view.unmount();
});

test('la molette centrale déplace toujours la vue (non-régression)', async () => {
  const changes = [];
  const view = await render(React.createElement(Board, boardProps(baseRoom, { onCameraChange: (camera) => changes.push(camera) })));
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => { pointer(viewport, 'pointerdown', { x: 400, y: 300, button: 1, buttons: 4, id: 5 }); });
  await act(async () => { pointer(viewport, 'pointermove', { x: 430, y: 320, button: 1, buttons: 4, id: 5 }); });
  await act(async () => { pointer(viewport, 'pointerup', { x: 430, y: 320, button: 1, buttons: 0, id: 5 }); });
  assert.deepEqual(changes, [{ x: 30, y: 20, scale: 1 }]);
  await view.unmount();
});

test('le clic droit sur un lien déplace aussi la vue', async () => {
  const changes = [];
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [tokenA, tokenB, link] }, { onCameraChange: (camera) => changes.push(camera) })));
  const hit = view.container.querySelector('.element-link .link-hit');
  assert.ok(hit, 'zone de clic du lien présente');
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => { pointer(hit, 'pointerdown', { x: 300, y: 200, button: 2, buttons: 2, id: 6 }); });
  await act(async () => { pointer(viewport, 'pointermove', { x: 350, y: 230, button: 2, buttons: 2, id: 6 }); });
  await act(async () => { pointer(viewport, 'pointerup', { x: 350, y: 230, button: 2, buttons: 0, id: 6 }); });
  assert.deepEqual(changes, [{ x: 50, y: 30, scale: 1 }]);
  await view.unmount();
});

test('bouton « Lien vers » : prise de cible au clic puis création du lien', async () => {
  const updates = [];
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [source, target] }, {
    selectedIds: ['source-1'],
    onUpdateElement: (id, patch, sync) => updates.push({ id, patch, sync }),
  })));
  const button = view.container.querySelector('[aria-label="Lien vers un élément"]');
  assert.ok(button, 'bouton présent pour un élément seul sélectionné');
  await act(async () => { click(button); });
  const hint = view.container.querySelector('.link-tool-hint');
  assert.ok(hint && hint.textContent.includes('Lien vers'), 'indice de prise de cible affiché');
  // Clic sur l’élément cible : le lien est créé sur la source (format préfixé).
  const targetNode = view.container.querySelector('.element-token');
  await act(async () => { pointer(targetNode, 'pointerdown', { x: 700, y: 500, id: 2 }); });
  assert.deepEqual(updates, [{ id: 'source-1', patch: { data: { linkTo: 'element:target-1' } }, sync: true }]);
  assert.equal(view.container.querySelector('.link-tool-hint'), null, 'prise de cible terminée');
  await view.unmount();
});

test('Échap annule la prise de cible « Lien vers »', async () => {
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [source, target] }, { selectedIds: ['source-1'] })));
  await act(async () => { click(view.container.querySelector('[aria-label="Lien vers un élément"]')); });
  assert.ok(view.container.querySelector('.link-tool-hint'));
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => { viewport.focus(); });
  await act(async () => {
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  assert.equal(view.container.querySelector('.link-tool-hint'), null, 'prise de cible annulée');
  await view.unmount();
});

test('un clic sur le fond annule la prise de cible sans créer de lien', async () => {
  const updates = [];
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [source, target] }, {
    selectedIds: ['source-1'],
    onUpdateElement: (id, patch, sync) => updates.push({ id, patch, sync }),
  })));
  await act(async () => { click(view.container.querySelector('[aria-label="Lien vers un élément"]')); });
  assert.ok(view.container.querySelector('.link-tool-hint'));
  const viewport = view.container.querySelector('.board-viewport');
  await act(async () => { pointer(viewport, 'pointerdown', { x: 60, y: 60, id: 3 }); });
  await act(async () => { pointer(viewport, 'pointerup', { x: 60, y: 60, buttons: 0, id: 3 }); });
  assert.equal(view.container.querySelector('.link-tool-hint'), null);
  assert.equal(updates.length, 0, 'aucun lien créé');
  await view.unmount();
});

test('lien existant : le bouton est actif et un clic le supprime', async () => {
  const updates = [];
  const linked = { ...source, data: { ...source.data, linkTo: 'target-1' } };
  const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [linked, target] }, {
    selectedIds: ['source-1'],
    onUpdateElement: (id, patch, sync) => updates.push({ id, patch, sync }),
  })));
  const button = view.container.querySelector('[aria-label="Lien vers un élément"]');
  assert.equal(button.getAttribute('aria-pressed'), 'true', 'bouton à l’état actif');
  await act(async () => { click(button); });
  assert.deepEqual(updates, [{ id: 'source-1', patch: { data: { linkTo: null } }, sync: true }]);
  await view.unmount();
});

test('clic simple sur la source : la vue se déplace et zoome sur la cible', async () => {
  await withViewportRect(async () => {
    const changes = [];
    const linked = { ...source, data: { ...source.data, linkTo: 'target-1' } };
    const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [linked, target] }, {
      selectedIds: ['source-1'],
      onCameraChange: (camera) => changes.push(camera),
    })));
    await settleFit(changes);
    const sourceNode = view.container.querySelector('.element-image');
    const viewport = view.container.querySelector('.board-viewport');
    await act(async () => { pointer(sourceNode, 'pointerdown', { x: 150, y: 150, id: 4 }); });
    await act(async () => { pointer(viewport, 'pointerup', { x: 150, y: 150, buttons: 0, id: 4 }); });
    assert.equal(changes.length, 1, 'une seule caméra envoyée');
    const camera = changes[0];
    // Cible 300×200 à (600,400), viewport 1000×800, marge 80 : échelle ≈ 2,8.
    assert.ok(camera.scale > 2.7 && camera.scale < 2.9, `échelle ajustée (${camera.scale})`);
    // Le centre de la cible (750, 500) tombe au milieu du viewport (500, 400).
    assert.ok(Math.abs(camera.x + 750 * camera.scale - 500) < 1e-6, 'cible centrée horizontalement');
    assert.ok(Math.abs(camera.y + 500 * camera.scale - 400) < 1e-6, 'cible centrée verticalement');
    await view.unmount();
  });
});

test('Maj+clic sur la source sélectionne sans suivre le lien', async () => {
  await withViewportRect(async () => {
    const changes = [];
    const linked = { ...source, data: { ...source.data, linkTo: 'target-1' } };
    const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [linked, target] }, {
      selectedIds: ['source-1'],
      onCameraChange: (camera) => changes.push(camera),
    })));
    await settleFit(changes);
    const sourceNode = view.container.querySelector('.element-image');
    const viewport = view.container.querySelector('.board-viewport');
    await act(async () => { pointer(sourceNode, 'pointerdown', { x: 150, y: 150, id: 4, shiftKey: true }); });
    await act(async () => { pointer(viewport, 'pointerup', { x: 150, y: 150, buttons: 0, id: 4 }); });
    assert.equal(changes.length, 0, 'aucun déplacement de caméra');
    await view.unmount();
  });
});

test('glisser la source la déplace sans suivre le lien', async () => {
  await withViewportRect(async () => {
    const changes = [];
    const patches = [];
    const linked = { ...source, data: { ...source.data, linkTo: 'target-1' } };
    const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [linked, target] }, {
      selectedIds: ['source-1'],
      onCameraChange: (camera) => changes.push(camera),
      onPatchElements: (entries, sync) => patches.push({ entries, sync }),
    })));
    await settleFit(changes);
    const sourceNode = view.container.querySelector('.element-image');
    const viewport = view.container.querySelector('.board-viewport');
    await act(async () => { pointer(sourceNode, 'pointerdown', { x: 150, y: 150, id: 4 }); });
    await act(async () => { pointer(viewport, 'pointermove', { x: 220, y: 190, id: 4 }); });
    await act(async () => { pointer(viewport, 'pointerup', { x: 220, y: 190, buttons: 0, id: 4 }); });
    assert.equal(changes.length, 0, 'pas de navigation pendant un glisser');
    const last = patches.at(-1);
    assert.equal(last.sync, true, 'position synchronisée au relâchement');
    assert.equal(last.entries[0].patch.x, 170, 'déplacée du delta horizontal');
    assert.equal(last.entries[0].patch.y, 140, 'déplacée du delta vertical');
    await view.unmount();
  });
});

test('le bouton « Lien vers » est absent en multi-sélection et sur un lien', async () => {
  const multi = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [source, target] }, { selectedIds: ['source-1', 'target-1'] })));
  assert.equal(multi.container.querySelector('[aria-label="Lien vers un élément"]'), null);
  await multi.unmount();
  const onLink = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [tokenA, tokenB, link] }, { selectedIds: ['link-1'] })));
  assert.equal(onLink.container.querySelector('[aria-label="Lien vers un élément"]'), null);
  await onLink.unmount();
});

test('menu « Lien vers » : cibles externes listées (note de carte exclue), pick personnage', async () => {
  const updates = [];
  const room = {
    ...baseRoom,
    elements: [source, target],
    characters: [character],
    notes: [journalNote, cardNote],
    scenes: [...baseRoom.scenes, scene2],
  };
  const view = await render(React.createElement(Board, boardProps(room, {
    selectedIds: ['source-1'],
    onUpdateElement: (id, patch, sync) => updates.push({ id, patch, sync }),
  })));
  await act(async () => { click(view.container.querySelector('[aria-label="Lien vers un élément"]')); });
  const menu = view.container.querySelector('.link-target-menu');
  assert.ok(menu, 'menu des cibles externes ouvert pendant la prise de cible');
  const groupLabels = [...menu.querySelectorAll('.link-target-group-label')].map((node) => node.textContent);
  assert.deepEqual(groupLabels, ['Personnages', 'Notes du journal', 'Scènes']);
  const itemLabels = [...menu.querySelectorAll('.link-target-item')].map((node) => node.textContent);
  assert.deepEqual(itemLabels, ['Lyra', 'Session 1', 'Crypte', 'Taverne']);
  assert.equal(itemLabels.includes('Carte secrete'), false, 'note de carte exclue du menu');
  // Choisir le personnage : lien externe créé, menu refermé.
  const characterItem = [...menu.querySelectorAll('.link-target-item')].find((node) => node.textContent === 'Lyra');
  await act(async () => { click(characterItem); });
  assert.deepEqual(updates, [{ id: 'source-1', patch: { data: { linkTo: 'character:char-1' } }, sync: true }]);
  assert.equal(view.container.querySelector('.link-target-menu'), null, 'menu refermé après choix');
  await view.unmount();
});

test('clic sur la source : les cibles externes sont transmises à onOpenLinkTarget', async () => {
  await withViewportRect(async () => {
    const cases = [
      ['character:char-1', { kind: 'character', id: 'char-1' }],
      ['note:note-1', { kind: 'note', id: 'note-1' }],
      ['scene:scene-2', { kind: 'scene', id: 'scene-2' }],
    ];
    for (const [linkTo, expected] of cases) {
      const opened = [];
      const changes = [];
      const linked = { ...source, data: { ...source.data, linkTo } };
      const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [linked, target] }, {
        selectedIds: ['source-1'],
        onCameraChange: (camera) => changes.push(camera),
        onOpenLinkTarget: (target) => opened.push(target),
      })));
      await settleFit(changes);
      const sourceNode = view.container.querySelector('.element-image');
      const viewport = view.container.querySelector('.board-viewport');
      await act(async () => { pointer(sourceNode, 'pointerdown', { x: 150, y: 150, id: 4 }); });
      await act(async () => { pointer(viewport, 'pointerup', { x: 150, y: 150, buttons: 0, id: 4 }); });
      assert.deepEqual(opened, [expected], `cible ${linkTo} transmise à HugginnApp`);
      assert.equal(changes.length, 0, 'pas de déplacement caméra pour une cible externe');
      await view.unmount();
    }
  });
});

test('clic sur la source : le format préfixé « element: » zoome aussi sur la cible', async () => {
  await withViewportRect(async () => {
    const changes = [];
    const opened = [];
    const linked = { ...source, data: { ...source.data, linkTo: 'element:target-1' } };
    const view = await render(React.createElement(Board, boardProps({ ...baseRoom, elements: [linked, target] }, {
      selectedIds: ['source-1'],
      onCameraChange: (camera) => changes.push(camera),
      onOpenLinkTarget: (target) => opened.push(target),
    })));
    await settleFit(changes);
    const sourceNode = view.container.querySelector('.element-image');
    const viewport = view.container.querySelector('.board-viewport');
    await act(async () => { pointer(sourceNode, 'pointerdown', { x: 150, y: 150, id: 4 }); });
    await act(async () => { pointer(viewport, 'pointerup', { x: 150, y: 150, buttons: 0, id: 4 }); });
    assert.equal(opened.length, 0, 'cible élément reste gérée par la caméra');
    assert.equal(changes.length, 1);
    assert.ok(changes[0].scale > 2.7 && changes[0].scale < 2.9, `échelle ajustée (${changes[0].scale})`);
    await view.unmount();
  });
});
