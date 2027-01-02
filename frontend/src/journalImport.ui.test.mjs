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

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-journal-import-ui-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'JournalPanel.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./components/JournalPanel.tsx', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
  plugins: [{
    name: 'journal-editor-stub',
    setup(build) {
      build.onResolve({ filter: /^\.\/JournalEditor$/ }, () => ({ path: 'JournalEditor', namespace: 'journal-editor-stub' }));
      build.onLoad({ filter: /.*/, namespace: 'journal-editor-stub' }, () => ({
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'js',
        contents: `import React from 'react';
          export default function JournalEditorStub(props) {
            return React.createElement('div', { 'data-testid': 'journal-editor' }, props.initialTitle);
          }`,
      }));
    },
  }],
});
const [{ default: JournalPanel }, React, { createRoot }] = await Promise.all([
  import(pathToFileURL(outfile).href),
  import('react'),
  import('react-dom/client'),
]);
const { act } = React;
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); window.close(); });

const note = {
  id: 'imported-note', title: 'Imported', content: '# Imported', author: 'MJ',
  createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-01T00:00:00.000Z', visibility: 'public',
};
const folder = {
  id: 'imported-folder', name: 'Archive', itemIds: [note.id],
  createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-01T00:00:00.000Z',
};

async function render(props = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(JournalPanel, {
      roomId: 'room', notes: [], userName: 'MJ', userColor: '#d7b46a',
      onCreateNote: async () => note, onSave: () => {}, onDelete: () => {},
      ...props,
    }));
  });
  return { container, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

async function chooseFile(container, name) {
  const input = container.querySelector('input[type="file"][aria-label="Importer un journal Markdown ou ZIP"]');
  assert.ok(input, 'le champ d’import est présent');
  const file = new window.File(['# Imported'], name, { type: name.endsWith('.zip') ? 'application/zip' : 'text/markdown' });
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => {
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
  return file;
}

test('le panel importe un Markdown et ouvre le journal retourné', async () => {
  const imports = [];
  const view = await render({
    isGm: true,
    onImportJournal: async (file) => { imports.push(file); return { notes: [note], folder: null, imageCount: 0, ignoredCount: 0 }; },
  });
  const file = await chooseFile(view.container, 'Imported.md');
  assert.equal(imports.length, 1);
  assert.equal(imports[0], file);
  assert.equal(view.container.querySelector('[data-testid="journal-editor"]').textContent, 'Imported');
  await view.unmount();
});

test('le panel laisse le MJ importer un ZIP sans ouvrir une note arbitraire', async () => {
  const imports = [];
  const view = await render({
    isGm: true,
    onImportJournal: async (file) => { imports.push(file); return { notes: [note], folder, imageCount: 2, ignoredCount: 0 }; },
  });
  await chooseFile(view.container, 'archive.zip');
  assert.equal(imports.length, 1);
  assert.equal(view.container.querySelector('[data-testid="journal-editor"]'), null);
  assert.match(view.container.querySelector('.journal-import-hint').textContent, /un dossier/);
  await view.unmount();
});

test('un joueur ne peut pas lancer un import ZIP et reçoit une erreur lisible', async () => {
  const notifications = [];
  let called = false;
  const view = await render({
    isGm: false,
    onNotify: (message) => notifications.push(message),
    onImportJournal: async () => { called = true; return { notes: [note], folder: null, imageCount: 0, ignoredCount: 0 }; },
  });
  await chooseFile(view.container, 'archive.zip');
  assert.equal(called, false);
  assert.ok(notifications.some((message) => /réservé au MJ/.test(message)));
  await view.unmount();
});
