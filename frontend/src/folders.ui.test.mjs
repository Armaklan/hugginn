import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'MouseEvent', 'Event', 'KeyboardEvent', 'getComputedStyle', 'localStorage']) {
  Object.defineProperty(globalThis, key, { value: key === 'getComputedStyle' ? window.getComputedStyle.bind(window) : window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.confirm = () => true;

// L'éditeur Crepe/Milkdown est stubbé : ces tests vérifient la liste du
// journal et ses dossiers, pas le moteur d'édition riche.
const journalEditorStubPlugin = {
  name: 'journal-editor-stub',
  setup(build) {
    build.onResolve({ filter: /^\.\/JournalEditor$/ }, () => ({ path: 'JournalEditor', namespace: 'journal-editor-stub' }));
    build.onLoad({ filter: /.*/, namespace: 'journal-editor-stub' }, () => ({
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
      loader: 'js',
      contents: `
        import React from 'react';
        export default function JournalEditorStub(props) {
          return React.createElement('div', { 'data-testid': 'journal-editor' }, props.initialTitle);
        }
      `,
    }));
  },
};

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-folders-ui-tests/', import.meta.url));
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
    plugins: [journalEditorStubPlugin],
    external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
  });
  return import(pathToFileURL(outfile).href);
}
const [{ default: CharactersPanel }, { default: MusicPanel }, { default: JournalPanel }, React, { createRoot }] = await Promise.all([
  loadComponent('characters-panel', './components/CharactersPanel.tsx'),
  loadComponent('music-panel', './components/MusicPanel.tsx'),
  loadComponent('journal-panel', './components/JournalPanel.tsx'),
  import('react'),
  import('react-dom/client'),
]);
const { act } = React;
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); window.close(); });

// --- Fixtures ----------------------------------------------------------------

const makeCharacter = (id, name) => ({
  id, name, class: 'Rôdeuse', level: 3, player: 'Alice', ownerId: null,
  avatar: '/avatars/lyra.svg', color: '#d7b46a', hp: 10, maxHp: 20, status: '', stats: {},
});
const characters = [makeCharacter('c1', 'Lyra'), makeCharacter('c2', 'Kael'), makeCharacter('c3', 'Brom')];
const characterFolders = [
  { id: 'f1', name: 'PJ', itemIds: ['c1'], createdAt: '', updatedAt: '' },
  { id: 'f2', name: 'PNJ', itemIds: ['c2'], createdAt: '', updatedAt: '' },
];
const makeRoom = (overrides = {}) => ({
  id: 'room1', isGm: true, characters, characterFolders,
  musicTracks: [], musicFolders: [],
  musicPlayback: { trackId: null, playing: false, startedAt: null, startedBy: null },
  ...overrides,
});
const makeTrack = (id, name) => ({ id, name, mimeType: 'audio/mpeg', size: 1024, addedBy: 'MJ', createdAt: '' });

const noopActions = () => ({ onCreate: async () => {}, onRename: async () => {}, onDelete: async () => {}, onAssign: async () => {} });

async function render(element) {
  window.localStorage.clear();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { container, root, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

const byLabel = (container, label) => container.querySelector(`[aria-label="${label}"]`);
const folderSection = (container, folderId) => container.querySelector(`[data-folder-id="${folderId}"]`);

async function setInputValue(input, value) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}

async function click(element) {
  await act(async () => {
    element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    // Laisse les gestionnaires async (onCreate/onRename/onAssign) se terminer
    // dans le périmètre act pour éviter les avertissements de mise à jour.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

// --- Drag'n'drop simulé (jsdom n'implémente pas DataTransfer) ------------------

function makeDataTransfer() {
  const store = new Map();
  return {
    setData: (mime, value) => { store.set(mime, String(value)); },
    getData: (mime) => store.get(mime) ?? '',
    get types() { return [...store.keys()]; },
    effectAllowed: 'all',
    dropEffect: 'move',
  };
}

async function fireDrag(target, type, dataTransfer) {
  await act(async () => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer, configurable: true });
    target.dispatchEvent(event);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

// --- Panel Personnages ---------------------------------------------------------

test('personnages sans dossier : la liste simple historique s’affiche', async () => {
  const view = await render(React.createElement(CharactersPanel, {
    room: makeRoom({ characterFolders: [] }),
    onOpenCharacter: () => {}, onCreateCharacter: () => {}, folderActions: noopActions(),
  }));
  assert.equal(view.container.querySelectorAll('.folder-section').length, 0, 'pas de sections de dossier');
  assert.ok(view.container.textContent.includes('Lyra'));
  assert.ok(view.container.textContent.includes('Brom'));
  assert.ok(byLabel(view.container, 'Nouveau dossier de personnages'), 'le MJ peut créer un dossier');
  assert.equal(byLabel(view.container, 'Ranger Lyra dans un dossier'), null, 'rien à ranger sans dossier');
  await view.unmount();
});

test('personnages : les dossiers groupent la liste avec un groupe « Sans dossier »', async () => {
  const view = await render(React.createElement(CharactersPanel, {
    room: makeRoom(), onOpenCharacter: () => {}, onCreateCharacter: () => {}, folderActions: noopActions(),
  }));
  const sections = [...view.container.querySelectorAll('.folder-section')];
  assert.deepEqual(sections.map((section) => section.getAttribute('data-folder-id')), ['f1', 'f2', '__unfiled__']);
  assert.ok(folderSection(view.container, 'f1').textContent.includes('Lyra'));
  assert.ok(!folderSection(view.container, 'f1').textContent.includes('Kael'));
  assert.ok(folderSection(view.container, 'f2').textContent.includes('Kael'));
  assert.ok(folderSection(view.container, '__unfiled__').textContent.includes('Brom'), 'c3 non rangé');
  assert.ok(folderSection(view.container, '__unfiled__').textContent.includes('Sans dossier'));
  await view.unmount();
});

test('personnages : plier un dossier masque son contenu et persiste le réglage local', async () => {
  const view = await render(React.createElement(CharactersPanel, {
    room: makeRoom(), onOpenCharacter: () => {}, onCreateCharacter: () => {}, folderActions: noopActions(),
  }));
  const toggle = byLabel(view.container, 'Plier le dossier PJ');
  assert.ok(toggle, 'dossier déplié au départ');
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  await click(toggle);
  assert.equal(folderSection(view.container, 'f1').querySelector('.folder-body'), null, 'contenu masqué');
  assert.ok(byLabel(view.container, 'Déplier le dossier PJ'), 'libellé basculé');
  const stored = JSON.parse(window.localStorage.getItem('hugginn:folders-collapsed:room1:characters'));
  assert.deepEqual(stored, ['f1'], 'état plié persisté localement');
  await click(byLabel(view.container, 'Déplier le dossier PJ'));
  assert.ok(folderSection(view.container, 'f1').querySelector('.folder-body'), 'contenu réaffiché');
  assert.deepEqual(JSON.parse(window.localStorage.getItem('hugginn:folders-collapsed:room1:characters')), []);
  await view.unmount();
});

test('personnages : le MJ crée, renomme et supprime un dossier', async () => {
  const calls = { create: [], rename: [], remove: [] };
  const folderActions = {
    onCreate: async (name) => { calls.create.push(name); },
    onRename: async (folderId, name) => { calls.rename.push([folderId, name]); },
    onDelete: async (folderId) => { calls.remove.push(folderId); },
    onAssign: async () => {},
  };
  const view = await render(React.createElement(CharactersPanel, {
    room: makeRoom(), onOpenCharacter: () => {}, onCreateCharacter: () => {}, folderActions,
  }));

  // Création.
  await click(byLabel(view.container, 'Nouveau dossier de personnages'));
  const input = byLabel(view.container, 'Nom du nouveau dossier de personnages');
  assert.ok(input, 'saisie de création ouverte');
  await setInputValue(input, 'Rencontres');
  await act(async () => {
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.deepEqual(calls.create, ['Rencontres']);

  // Renommage inline.
  await click(byLabel(view.container, 'Renommer le dossier PJ'));
  const renameInput = byLabel(view.container, 'Nouveau nom du dossier PJ');
  assert.ok(renameInput, 'saisie de renommage ouverte');
  await setInputValue(renameInput, 'Personnages joueurs');
  await click(byLabel(view.container, 'Valider le nom du dossier'));
  assert.deepEqual(calls.rename, [['f1', 'Personnages joueurs']]);

  // Suppression (confirm stubbé à true).
  await click(byLabel(view.container, 'Supprimer le dossier PNJ'));
  assert.deepEqual(calls.remove, ['f2']);
  await view.unmount();
});

test('personnages : le MJ range un personnage dans un dossier via le menu', async () => {
  const assignments = [];
  const folderActions = { ...noopActions(), onAssign: async (itemId, folderId) => { assignments.push([itemId, folderId]); } };
  const view = await render(React.createElement(CharactersPanel, {
    room: makeRoom(), onOpenCharacter: () => {}, onCreateCharacter: () => {}, folderActions,
  }));

  await click(byLabel(view.container, 'Ranger Brom dans un dossier'));
  const menu = view.container.querySelector('[role="menu"]');
  assert.ok(menu, 'menu de rangement ouvert');
  const items = [...menu.querySelectorAll('[role="menuitem"]')];
  assert.deepEqual(items.map((item) => item.textContent.trim()), ['Aucun dossier', 'PJ', 'PNJ']);
  await click(items.find((item) => item.textContent.includes('PJ')));
  assert.deepEqual(assignments, [['c3', 'f1']]);
  assert.equal(view.container.querySelector('[role="menu"]'), null, 'menu refermé après choix');
  await view.unmount();
});

test('personnages : un joueur voit les dossiers sans les contrôles MJ', async () => {
  const view = await render(React.createElement(CharactersPanel, {
    room: makeRoom({ isGm: false }), onOpenCharacter: () => {}, onCreateCharacter: () => {}, folderActions: noopActions(),
  }));
  assert.equal(view.container.querySelectorAll('.folder-section').length, 3, 'le rangement reste visible');
  assert.equal(byLabel(view.container, 'Nouveau dossier de personnages'), null);
  assert.equal(byLabel(view.container, 'Renommer le dossier PJ'), null);
  assert.equal(byLabel(view.container, 'Supprimer le dossier PJ'), null);
  assert.equal(byLabel(view.container, 'Ranger Lyra dans un dossier'), null);
  assert.ok(byLabel(view.container, 'Plier le dossier PJ'), 'tout le monde peut plier');
  await view.unmount();
});

test('personnages : le MJ glisse un personnage dans un dossier (drag\'n\'drop)', async () => {
  const assignments = [];
  const folderActions = { ...noopActions(), onAssign: async (itemId, folderId) => { assignments.push([itemId, folderId]); } };
  const view = await render(React.createElement(CharactersPanel, {
    room: makeRoom(), onOpenCharacter: () => {}, onCreateCharacter: () => {}, folderActions,
  }));

  const row = view.container.querySelector('[data-item-id="c3"]');
  assert.equal(row.getAttribute('draggable'), 'true', 'ligne draggable pour le MJ');
  const dataTransfer = makeDataTransfer();
  await fireDrag(row, 'dragstart', dataTransfer);
  assert.ok(row.classList.contains('dragging'), 'ligne estompée pendant le drag');

  const target = folderSection(view.container, 'f1');
  await fireDrag(target, 'dragover', dataTransfer);
  assert.ok(target.classList.contains('drag-over'), 'cible surlignée au survol');
  await fireDrag(target, 'drop', dataTransfer);
  assert.deepEqual(assignments, [['c3', 'f1']], 'dépôt = rangement dans le dossier');
  assert.ok(!target.classList.contains('drag-over'), 'surlignage retiré après le dépôt');
  await fireDrag(row, 'dragend', dataTransfer);
  assert.ok(!row.classList.contains('dragging'));
  await view.unmount();
});

test('personnages : déposer sur « Sans dossier » retire le personnage de son dossier', async () => {
  const assignments = [];
  const folderActions = { ...noopActions(), onAssign: async (itemId, folderId) => { assignments.push([itemId, folderId]); } };
  const view = await render(React.createElement(CharactersPanel, {
    room: makeRoom(), onOpenCharacter: () => {}, onCreateCharacter: () => {}, folderActions,
  }));

  const dataTransfer = makeDataTransfer();
  await fireDrag(view.container.querySelector('[data-item-id="c1"]'), 'dragstart', dataTransfer);
  await fireDrag(folderSection(view.container, '__unfiled__'), 'drop', dataTransfer);
  assert.deepEqual(assignments, [['c1', null]]);
  await view.unmount();
});

test('personnages : un drag étranger (fichier, autre MIME) est ignoré', async () => {
  const assignments = [];
  const folderActions = { ...noopActions(), onAssign: async (itemId, folderId) => { assignments.push([itemId, folderId]); } };
  const view = await render(React.createElement(CharactersPanel, {
    room: makeRoom(), onOpenCharacter: () => {}, onCreateCharacter: () => {}, folderActions,
  }));
  const target = folderSection(view.container, 'f1');

  // Drag externe (ex. fichier depuis l'OS) survolant le panel : aucun drag
  // interne en cours et MIME étranger → ignoré.
  const foreign = makeDataTransfer();
  foreign.setData('text/plain', 'glisser-déposer externe');
  await fireDrag(target, 'dragover', foreign);
  assert.ok(!target.classList.contains('drag-over'), 'pas de surlignage pour un drag externe');
  await fireDrag(target, 'drop', foreign);
  assert.deepEqual(assignments, [], 'aucun rangement déclenché');

  // Garde-fou MIME : pendant un drag interne, un survol dont le dataTransfer
  // ne porte pas le MIME de la collection n'est pas accepté non plus.
  const internal = makeDataTransfer();
  const row = view.container.querySelector('[data-item-id="c3"]');
  await fireDrag(row, 'dragstart', internal);
  const foreignMidDrag = makeDataTransfer();
  foreignMidDrag.setData('text/plain', 'autre');
  await fireDrag(target, 'dragover', foreignMidDrag);
  assert.ok(!target.classList.contains('drag-over'), 'MIME étranger refusé même pendant un drag interne');
  await fireDrag(row, 'dragend', internal);
  await view.unmount();
});

test('personnages : un joueur ne peut pas glisser les lignes', async () => {
  const assignments = [];
  const folderActions = { ...noopActions(), onAssign: async (itemId, folderId) => { assignments.push([itemId, folderId]); } };
  const view = await render(React.createElement(CharactersPanel, {
    room: makeRoom({ isGm: false }), onOpenCharacter: () => {}, onCreateCharacter: () => {}, folderActions,
  }));
  const row = view.container.querySelector('[data-item-id="c1"]');
  assert.notEqual(row.getAttribute('draggable'), 'true', 'ligne non draggable pour un joueur');
  const dataTransfer = makeDataTransfer();
  await fireDrag(row, 'dragstart', dataTransfer);
  await fireDrag(folderSection(view.container, 'f2'), 'drop', dataTransfer);
  assert.deepEqual(assignments, [], 'aucun rangement possible');
  await view.unmount();
});

// --- Panel Musique -------------------------------------------------------------

const musicProps = (room, folderActions) => ({
  room,
  user: { id: 'u1', login: 'mj', displayName: 'MJ', role: 'mj', campaignIds: ['room1'] },
  volume: 0.7,
  onVolumeChange: () => {},
  audioBlocked: false,
  onEnableAudio: () => {},
  onUpload: async () => {},
  onPlay: () => {},
  onStop: () => {},
  onRename: async () => {},
  onDelete: () => {},
  folderActions,
});

test('musiques : la bibliothèque range les pistes par dossiers pliables', async () => {
  const room = makeRoom({
    musicTracks: [makeTrack('t1', 'Taverne'), makeTrack('t2', 'Combat')],
    musicFolders: [{ id: 'm1', name: 'Ambiance', itemIds: ['t1'], createdAt: '', updatedAt: '' }],
  });
  const view = await render(React.createElement(MusicPanel, musicProps(room, noopActions())));
  const sections = [...view.container.querySelectorAll('.folder-section')];
  assert.deepEqual(sections.map((section) => section.getAttribute('data-folder-id')), ['m1', '__unfiled__']);
  assert.ok(folderSection(view.container, 'm1').textContent.includes('Taverne'));
  assert.ok(folderSection(view.container, '__unfiled__').textContent.includes('Combat'));
  assert.ok(byLabel(view.container, 'Nouveau dossier de musiques'), 'bouton MJ de création');
  assert.ok(byLabel(view.container, 'Ranger Combat dans un dossier'), 'menu de rangement MJ sur la piste');

  // Pliage local, indépendant de la collection « personnages ».
  await click(byLabel(view.container, 'Plier le dossier Ambiance'));
  assert.equal(folderSection(view.container, 'm1').querySelector('.folder-body'), null);
  assert.deepEqual(JSON.parse(window.localStorage.getItem('hugginn:folders-collapsed:room1:music')), ['m1']);
  assert.equal(window.localStorage.getItem('hugginn:folders-collapsed:room1:characters'), null, 'collections indépendantes');
  await view.unmount();
});

test('musiques : un joueur voit les dossiers sans les contrôles MJ', async () => {
  const room = makeRoom({
    isGm: false,
    musicTracks: [makeTrack('t1', 'Taverne')],
    musicFolders: [{ id: 'm1', name: 'Ambiance', itemIds: ['t1'], createdAt: '', updatedAt: '' }],
  });
  const view = await render(React.createElement(MusicPanel, musicProps(room, noopActions())));
  assert.equal(view.container.querySelectorAll('.folder-section').length, 1, 'dossier visible');
  assert.equal(byLabel(view.container, 'Nouveau dossier de musiques'), null);
  assert.equal(byLabel(view.container, 'Renommer le dossier Ambiance'), null);
  assert.equal(byLabel(view.container, 'Ranger Taverne dans un dossier'), null);
  assert.ok(byLabel(view.container, 'Plier le dossier Ambiance'), 'pliage accessible à tous');
  await view.unmount();
});

test('musiques : le MJ glisse une piste dans un dossier (drag\'n\'drop)', async () => {
  const assignments = [];
  const folderActions = { ...noopActions(), onAssign: async (itemId, folderId) => { assignments.push([itemId, folderId]); } };
  const room = makeRoom({
    musicTracks: [makeTrack('t1', 'Taverne'), makeTrack('t2', 'Combat')],
    musicFolders: [{ id: 'm1', name: 'Ambiance', itemIds: ['t1'], createdAt: '', updatedAt: '' }],
  });
  const view = await render(React.createElement(MusicPanel, musicProps(room, folderActions)));

  const row = view.container.querySelector('[data-item-id="t2"]');
  assert.equal(row.getAttribute('draggable'), 'true', 'piste draggable pour le MJ');
  const dataTransfer = makeDataTransfer();
  await fireDrag(row, 'dragstart', dataTransfer);
  const target = folderSection(view.container, 'm1');
  await fireDrag(target, 'dragover', dataTransfer);
  assert.ok(target.classList.contains('drag-over'), 'cible surlignée');
  await fireDrag(target, 'drop', dataTransfer);
  assert.deepEqual(assignments, [['t2', 'm1']], 'dépôt = rangement de la piste');
  await view.unmount();
});

// --- Panel Journal -------------------------------------------------------------

const makeNote = (id, title, updatedAt) => ({
  id, title, content: `Contenu de ${title}`, author: 'MJ',
  createdAt: '2024-01-01', updatedAt, visibility: 'public',
});
const journalNotes = [
  makeNote('n1', 'Compte rendu', '2024-01-03'),
  makeNote('n2', 'Secrets', '2024-01-02'),
  makeNote('n3', 'Brouillon', '2024-01-01'),
];
const journalFolders = [
  { id: 'j1', name: 'Session', itemIds: ['n1'], createdAt: '', updatedAt: '' },
  { id: 'j2', name: 'Archives', itemIds: ['n2'], createdAt: '', updatedAt: '' },
];

const journalProps = (overrides = {}) => ({
  roomId: 'room1',
  notes: journalNotes,
  userName: 'MJ',
  userColor: '#d7b46a',
  isGm: true,
  onCreateNote: async () => journalNotes[0],
  onSave: () => {},
  onDelete: () => {},
  folders: journalFolders,
  folderActions: noopActions(),
  ...overrides,
});

test('journal : les dossiers groupent les notes avec un groupe « Sans dossier »', async () => {
  const view = await render(React.createElement(JournalPanel, journalProps()));
  const sections = [...view.container.querySelectorAll('.folder-section')];
  assert.deepEqual(sections.map((section) => section.getAttribute('data-folder-id')), ['j1', 'j2', '__unfiled__']);
  assert.ok(folderSection(view.container, 'j1').textContent.includes('Compte rendu'));
  assert.ok(folderSection(view.container, 'j2').textContent.includes('Secrets'));
  assert.ok(folderSection(view.container, '__unfiled__').textContent.includes('Brouillon'), 'note non rangée');
  await view.unmount();
});

test('journal : sans dossier, la liste simple historique s’affiche', async () => {
  const view = await render(React.createElement(JournalPanel, journalProps({ folders: [] })));
  assert.equal(view.container.querySelectorAll('.folder-section').length, 0);
  assert.ok(view.container.textContent.includes('Compte rendu'));
  assert.ok(view.container.textContent.includes('Brouillon'));
  await view.unmount();
});

test('journal : plier un dossier persiste le réglage local de la collection journal', async () => {
  const view = await render(React.createElement(JournalPanel, journalProps()));
  await click(byLabel(view.container, 'Plier le dossier Session'));
  assert.equal(folderSection(view.container, 'j1').querySelector('.folder-body'), null, 'contenu masqué');
  assert.deepEqual(JSON.parse(window.localStorage.getItem('hugginn:folders-collapsed:room1:journal')), ['j1']);
  assert.equal(window.localStorage.getItem('hugginn:folders-collapsed:room1:characters'), null, 'collections indépendantes');
  await click(byLabel(view.container, 'Déplier le dossier Session'));
  assert.ok(folderSection(view.container, 'j1').querySelector('.folder-body'), 'contenu réaffiché');
  await view.unmount();
});

test('journal : le MJ crée un dossier, range une note au menu et par glisser-déposer', async () => {
  const calls = { create: [], assign: [] };
  const folderActions = {
    ...noopActions(),
    onCreate: async (name) => { calls.create.push(name); },
    onAssign: async (itemId, folderId) => { calls.assign.push([itemId, folderId]); },
  };
  const view = await render(React.createElement(JournalPanel, journalProps({ folderActions })));

  // Création de dossier.
  await click(byLabel(view.container, 'Nouveau dossier de journal'));
  const input = byLabel(view.container, 'Nom du nouveau dossier de journal');
  assert.ok(input, 'saisie de création ouverte');
  await setInputValue(input, 'Lore');
  await act(async () => {
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.deepEqual(calls.create, ['Lore']);

  // Rangement via le menu de la ligne.
  await click(byLabel(view.container, 'Ranger Brouillon dans un dossier'));
  const menu = view.container.querySelector('[role="menu"]');
  assert.ok(menu, 'menu de rangement ouvert');
  const items = [...menu.querySelectorAll('[role="menuitem"]')];
  assert.deepEqual(items.map((item) => item.textContent.trim()), ['Aucun dossier', 'Session', 'Archives']);
  await click(items.find((item) => item.textContent.includes('Session')));
  assert.deepEqual(calls.assign, [['n3', 'j1']]);

  // Rangement par glisser-déposer sur un autre dossier.
  const dataTransfer = makeDataTransfer();
  const row = view.container.querySelector('[data-item-id="n3"]');
  assert.equal(row.getAttribute('draggable'), 'true', 'ligne draggable pour le MJ');
  await fireDrag(row, 'dragstart', dataTransfer);
  const target = folderSection(view.container, 'j2');
  await fireDrag(target, 'dragover', dataTransfer);
  assert.ok(target.classList.contains('drag-over'), 'cible surlignée');
  await fireDrag(target, 'drop', dataTransfer);
  assert.deepEqual(calls.assign, [['n3', 'j1'], ['n3', 'j2']]);
  await view.unmount();
});

test('journal : un joueur voit les dossiers sans les contrôles MJ', async () => {
  const view = await render(React.createElement(JournalPanel, journalProps({ isGm: false })));
  assert.equal(view.container.querySelectorAll('.folder-section').length, 3, 'le rangement reste visible');
  assert.equal(byLabel(view.container, 'Nouveau dossier de journal'), null);
  assert.equal(byLabel(view.container, 'Renommer le dossier Session'), null);
  assert.equal(byLabel(view.container, 'Ranger Compte rendu dans un dossier'), null);
  assert.notEqual(view.container.querySelector('[data-item-id="n1"]').getAttribute('draggable'), 'true', 'ligne non draggable');
  assert.ok(byLabel(view.container, 'Plier le dossier Session'), 'pliage accessible à tous');
  await view.unmount();
});
