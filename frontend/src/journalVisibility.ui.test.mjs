import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'MouseEvent', 'Event', 'KeyboardEvent', 'getComputedStyle']) {
  Object.defineProperty(globalThis, key, { value: key === 'getComputedStyle' ? window.getComputedStyle.bind(window) : window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// L'éditeur Crepe/Milkdown est stubbé : ce test vérifie le panneau liste, la
// modale de visibilité et le passage de props à l'éditeur, pas le moteur riche.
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
          return React.createElement('div', { 'data-testid': 'journal-editor', 'data-visibility': props.noteVisibility || '' },
            props.onEditVisibility ? React.createElement('button', { 'data-testid': 'editor-visibility', onClick: props.onEditVisibility }, 'visibilité') : null,
            React.createElement('span', null, props.initialTitle));
        }
      `,
    }));
  },
};

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-journal-visibility-tests/', import.meta.url));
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
const [{ default: JournalPanel }, React, { createRoot }] = await Promise.all([
  loadComponent('journal-panel', './components/JournalPanel.tsx'),
  import('react'),
  import('react-dom/client'),
]);
const { act } = React;
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); window.close(); });

const gm = { id: 'gm-id', login: 'mj', displayName: 'Maître', role: 'mj', campaignIds: ['room'] };
const alice = { id: 'alice-id', login: 'alice', displayName: 'Alice', role: 'user', campaignIds: ['room'] };
const bob = { id: 'bob-id', login: 'bob', displayName: 'Bob', role: 'user', campaignIds: ['room'] };

const publicNote = { id: 'note-pub', title: 'Compte rendu', content: 'Tout le monde', author: 'Maître', createdAt: '2024-01-01', updatedAt: '2024-01-02', visibility: 'public', allowedUserIds: [] };
const privateNote = { id: 'note-priv', title: 'Secret', content: 'Pour Alice', author: 'Maître', createdAt: '2024-01-01', updatedAt: '2024-01-03', visibility: 'private', allowedUserIds: ['alice-id'] };

async function render(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(JournalPanel, {
      roomId: 'room',
      notes: [publicNote, privateNote],
      userName: 'Maître',
      userColor: '#d7b46a',
      onCreateNote: async () => publicNote,
      onSave: () => {},
      onDelete: () => {},
      ...props,
    }));
  });
  return { container, root, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

const buttonByLabel = (container, label) => container.querySelector(`[aria-label="${label}"]`);
const buttonByText = (container, text) => [...container.querySelectorAll('button')].find((button) => button.textContent.includes(text));

test('le MJ voit le bouton de visibilité, le joueur voit seulement un badge privé', async () => {
  const gmView = await render({ isGm: true, members: [gm, alice, bob], currentUserId: gm.id, onSaveVisibility: async () => {} });
  assert.ok(buttonByLabel(gmView.container, 'Visibilité de Compte rendu'), 'bouton MJ sur la note publique');
  assert.ok(buttonByLabel(gmView.container, 'Visibilité de Secret'), 'bouton MJ sur la note privée');
  await gmView.unmount();

  const playerView = await render({ isGm: false });
  assert.equal(buttonByLabel(playerView.container, 'Visibilité de Compte rendu'), null, 'pas de bouton pour un joueur');
  assert.equal(buttonByLabel(playerView.container, 'Visibilité de Secret'), null);
  assert.ok(buttonByLabel(playerView.container, 'Journal privé'), 'badge privé visible par le joueur autorisé');
  assert.equal(playerView.container.querySelectorAll('[aria-label="Journal privé"]').length, 1, 'pas de badge sur la note publique');
  await playerView.unmount();
});

test('le MJ passe un journal public en privé en cochant des joueurs', async () => {
  const saved = [];
  const view = await render({
    isGm: true, members: [gm, alice, bob], currentUserId: gm.id,
    onSaveVisibility: async (id, patch) => { saved.push({ id, patch }); },
  });

  await act(async () => { buttonByLabel(view.container, 'Visibilité de Compte rendu').click(); });
  const dialog = view.container.querySelector('[role="dialog"][aria-label="Visibilité du journal"]');
  assert.ok(dialog, 'la modale de visibilité est ouverte');
  const radios = [...dialog.querySelectorAll('input[type="radio"]')];
  assert.equal(radios.length, 2);
  assert.equal(radios[0].checked, true, 'public coché par défaut sur une note publique');
  assert.equal(dialog.querySelectorAll('input[type="checkbox"]').length, 0, 'pas de liste de joueurs en public');

  // Bascule en privé : la liste des membres apparaît, sans le MJ lui-même.
  await act(async () => { radios[1].click(); });
  const checkboxes = [...dialog.querySelectorAll('input[type="checkbox"]')];
  assert.equal(checkboxes.length, 2, 'Alice et Bob sélectionnables');
  const memberNames = [...dialog.querySelectorAll('.admin-member-row strong')].map((element) => element.textContent);
  assert.deepEqual(memberNames, ['Alice', 'Bob'], 'le MJ est exclu de la liste (accès toujours acquis)');

  await act(async () => { checkboxes[0].click(); });
  await act(async () => { buttonByText(dialog, 'Enregistrer').click(); });
  assert.deepEqual(saved, [{ id: 'note-pub', patch: { visibility: 'private', allowedUserIds: ['alice-id'] } }]);
  assert.equal(view.container.querySelector('[role="dialog"]'), null, 'la modale se ferme après enregistrement');
  await view.unmount();
});

test('la modale pré-remplit un journal privé existant', async () => {
  const saved = [];
  const view = await render({
    isGm: true, members: [gm, alice, bob], currentUserId: gm.id,
    onSaveVisibility: async (id, patch) => { saved.push({ id, patch }); },
  });

  await act(async () => { buttonByLabel(view.container, 'Visibilité de Secret').click(); });
  const dialog = view.container.querySelector('[role="dialog"]');
  const radios = [...dialog.querySelectorAll('input[type="radio"]')];
  assert.equal(radios[1].checked, true, 'privé coché');
  const checkboxes = [...dialog.querySelectorAll('input[type="checkbox"]')];
  assert.deepEqual(checkboxes.map((input) => input.checked), [true, false], 'Alice pré-cochée, Bob non');

  await act(async () => { buttonByText(dialog, 'Enregistrer').click(); });
  assert.deepEqual(saved, [{ id: 'note-priv', patch: { visibility: 'private', allowedUserIds: ['alice-id'] } }]);
  await view.unmount();
});

test('depuis l’éditeur ouvert, le bouton de visibilité ouvre la même modale', async () => {
  const saved = [];
  const view = await render({
    isGm: true, members: [gm, alice, bob], currentUserId: gm.id,
    selectedNoteId: 'note-priv',
    onSaveVisibility: async (id, patch) => { saved.push({ id, patch }); },
  });

  const editor = view.container.querySelector('[data-testid="journal-editor"]');
  assert.ok(editor, 'éditeur ouvert sur la note sélectionnée');
  assert.equal(editor.getAttribute('data-visibility'), 'private', 'visibilité transmise à l’éditeur');
  await act(async () => { view.container.querySelector('[data-testid="editor-visibility"]').click(); });
  assert.ok(view.container.querySelector('[role="dialog"]'), 'modale ouverte depuis l’éditeur');
  await act(async () => { buttonByText(view.container.querySelector('[role="dialog"]'), 'Annuler').click(); });
  assert.equal(view.container.querySelector('[role="dialog"]'), null);
  assert.deepEqual(saved, [], 'annuler ne sauvegarde rien');
  await view.unmount();
});

test('régression design : la modale de visibilité définit bien son padding', () => {
  // La classe .modal de base (views.css) n'a AUCUN padding : chaque modale
  // l'ajoute via sa classe dédiée. Sans cette règle, tout le contenu est
  // collé aux bords — le bug signalé sur ce popup.
  const css = fs.readFileSync(fileURLToPath(new URL('./styles/journal.css', import.meta.url)), 'utf8');
  const rule = css.match(/\.note-visibility-modal\{([^}]*)\}/);
  assert.ok(rule, 'règle .note-visibility-modal présente dans journal.css');
  assert.match(rule[1], /padding:/, 'la modale définit son padding');
  const baseCss = fs.readFileSync(fileURLToPath(new URL('./styles/views.css', import.meta.url)), 'utf8');
  const baseRule = baseCss.match(/\.modal\{([^}]*)\}/);
  assert.ok(baseRule && !/padding:/.test(baseRule[1]), 'rappel : .modal de base sans padding (piège documenté)');
});
