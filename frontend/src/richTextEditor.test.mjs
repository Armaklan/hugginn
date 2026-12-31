import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLTextAreaElement', 'Element', 'Node', 'MouseEvent', 'Event', 'getComputedStyle']) {
  Object.defineProperty(globalThis, key, { value: key === 'getComputedStyle' ? window.getComputedStyle.bind(window) : window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.__richTextCrepeInstances = [];
globalThis.__richTextCrepeFailCreate = false;

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-rich-text-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const crepeStub = path.join(cacheDirectory, 'CrepeStub.mjs');
fs.writeFileSync(crepeStub, `
  export class Crepe {
    static Feature = {
      AI: 'ai', Latex: 'latex', Mermaid: 'mermaid', TopBar: 'top-bar',
      Frontmatter: 'frontmatter', Mdx: 'mdx', Placeholder: 'placeholder',
    };
    constructor(config) {
      this.config = config;
      this.listenerConfig = null;
      this.editor = {
        config: (callback) => callback({
          set: (key, value) => { if (key === 'listenerConfig') this.listenerConfig = value; },
        }),
      };
      this.value = config.defaultValue || '';
      this.readonly = false;
      this.listeners = [];
      this.created = false;
      this.destroyed = false;
      globalThis.__richTextCrepeInstances.push(this);
    }
    on(register) {
      register({ markdownUpdated: (listener) => { this.listeners.push(listener); } });
      return this;
    }
    async create() {
      if (globalThis.__richTextCrepeFailCreate) throw new Error('Création impossible');
      this.created = true;
      return {};
    }
    async destroy() { this.destroyed = true; return {}; }
    setReadonly(value) { this.readonly = value; return this; }
    getMarkdown() { return this.value; }
    setMarkdown(value) { this.emit(value); return this; }
    emit(value) {
      const previous = this.value;
      this.value = value;
      for (const listener of this.listeners) listener({}, value, previous, {});
    }
  }
`);
const listenerStub = path.join(cacheDirectory, 'ListenerStub.mjs');
fs.writeFileSync(listenerStub, `export const listenerConfigCtx = 'listenerConfig';`);
const outfile = path.join(cacheDirectory, 'RichTextEditor.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./components/RichTextEditor.tsx', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime'],
  plugins: [{
    name: 'crepe-stub',
    setup(build) {
      build.onResolve({ filter: /^@milkdown\/crepe$/ }, () => ({ path: crepeStub }));
      build.onResolve({ filter: /^@milkdown\/plugin-listener$/ }, () => ({ path: listenerStub }));
      build.onResolve({ filter: /^@milkdown\/crepe\/theme\// }, () => ({ path: 'empty', namespace: 'empty-style' }));
      build.onLoad({ filter: /.*/, namespace: 'empty-style' }, () => ({ contents: '', loader: 'css' }));
    },
  }],
});
const [{ default: RichTextEditor }, React, { createRoot }] = await Promise.all([
  import(pathToFileURL(outfile).href),
  import('react'),
  import('react-dom/client'),
]);
const { act } = React;

after(() => {
  fs.rmSync(cacheDirectory, { recursive: true, force: true });
  window.close();
  delete globalThis.__richTextCrepeInstances;
  delete globalThis.__richTextCrepeFailCreate;
});

async function flush() {
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
}

async function render(element) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); await flush(); });
  return {
    container,
    update: async (next) => { await act(async () => { root.render(next); await flush(); }); },
    unmount: async () => { await act(async () => { root.unmount(); await flush(); }); container.remove(); },
  };
}

function resetCrepe() {
  globalThis.__richTextCrepeInstances = [];
  globalThis.__richTextCrepeFailCreate = false;
}

function editorElement(overrides = {}) {
  return React.createElement(RichTextEditor, {
    label: 'Notes', value: 'Initial', onChange: () => undefined, ...overrides,
  });
}

test('Crepe reçoit le Markdown, le label, le placeholder et le mode lecture seule', async () => {
  resetCrepe();
  const view = await render(editorElement({
    id: 'notes', label: 'Notes du MJ', value: '**Secret**', readOnly: true,
    maxLength: 500, placeholder: 'Écrire…',
  }));
  assert.equal(globalThis.__richTextCrepeInstances.length, 1);
  const editor = globalThis.__richTextCrepeInstances[0];
  assert.equal(editor.created, true);
  assert.equal(editor.config.defaultValue, '**Secret**');
  assert.equal(editor.config.ariaLabel, 'Notes du MJ');
  assert.equal(editor.config.root, view.container.querySelector('#notes'));
  assert.equal(editor.config.featureConfigs.placeholder.text, 'Écrire…');
  assert.equal(editor.config.features.ai, false);
  assert.equal(editor.config.features.latex, false);
  assert.deepEqual(editor.listenerConfig, { debounce: 0 }, 'chaque frappe est propagée sans attendre le debounce Milkdown');
  assert.equal(editor.readonly, true);
  assert.equal(view.container.querySelector('.rich-text-loading'), null);
  await view.unmount();
  assert.equal(editor.destroyed, true);
});

test('les modifications Markdown sont émises et les valeurs externes remplacent le contenu', async () => {
  resetCrepe();
  const changes = [];
  const onChange = (value) => changes.push(value);
  const view = await render(editorElement({ onChange }));
  const editor = globalThis.__richTextCrepeInstances[0];
  await act(async () => { editor.emit('**Gras**'); await flush(); });
  assert.deepEqual(changes, ['**Gras**']);

  await view.update(editorElement({ value: '**Gras**', onChange }));
  await view.update(editorElement({ value: '**Gras**', onChange, readOnly: true }));
  assert.equal(editor.readonly, true);
  await act(async () => { editor.emit('Modification interdite'); await flush(); });
  assert.equal(changes.length, 1, 'aucune modification émise en lecture seule');

  await view.update(editorElement({ value: 'Valeur externe', onChange, readOnly: true }));
  assert.equal(editor.value, 'Valeur externe');
  assert.equal(changes.length, 1, 'une synchronisation externe ne boucle pas sur onChange');
  await view.unmount();
});

test('la longueur maximale du source Markdown est conservée', async () => {
  resetCrepe();
  const changes = [];
  const view = await render(editorElement({ value: '', maxLength: 5, onChange: (value) => changes.push(value) }));
  const editor = globalThis.__richTextCrepeInstances[0];
  await act(async () => { editor.emit('123456789'); await flush(); });
  assert.deepEqual(changes, ['12345']);
  assert.equal(editor.value, '12345');
  await view.unmount();
});

test('un textarea de repli reste utilisable si Crepe ne peut pas démarrer', async () => {
  resetCrepe();
  globalThis.__richTextCrepeFailCreate = true;
  const changes = [];
  const view = await render(editorElement({ value: 'Texte initial', onChange: (value) => changes.push(value) }));
  const textarea = view.container.querySelector('textarea[aria-label="Notes"]');
  assert.ok(textarea);
  assert.equal(textarea.value, 'Texte initial');
  assert.ok(view.container.textContent.includes('mode texte utilisé'));
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'Texte modifié');
    textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
    textarea.dispatchEvent(new window.Event('change', { bubbles: true }));
    await flush();
  });
  assert.deepEqual(changes, ['Texte modifié']);
  await view.unmount();
});
