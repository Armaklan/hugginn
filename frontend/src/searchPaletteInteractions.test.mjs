import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent']) {
  Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-search-interactions-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'search-palette.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./components/SearchPalette.tsx', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
});
const [{ default: SearchPalette }, React, { createRoot }] = await Promise.all([
  import(pathToFileURL(outfile).href),
  import('react'),
  import('react-dom/client'),
]);
const { act } = React;
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); window.close(); });

const noop = () => undefined;
async function render(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(SearchPalette, {
      query: '', results: [], onQuery: noop, onClose: noop, onSelect: noop, ...props,
    }));
  });
  return { container, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

async function pressKey(container, key) {
  const input = container.querySelector('input');
  await act(async () => {
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
}

async function pressEnter(container) {
  await pressKey(container, 'Enter');
}

function activeOptionId(container) {
  return container.querySelector('[role="option"][aria-selected="true"]')?.id;
}

test('Entrée exécute une commande valide sans la traiter comme un résultat de recherche', async () => {
  const commands = [];
  const selections = [];
  const command = { kind: 'roll', value: '1d6', valid: true };
  const view = await render({ query: '/roll 1d6', command, onCommand: (value) => commands.push(value), onSelect: (value) => selections.push(value) });
  await pressEnter(view.container);
  assert.deepEqual(commands, [command]);
  assert.equal(selections.length, 0);
  await view.unmount();
});

test('Entrée ignore une commande vide et saute les résultats désactivés', async () => {
  const commands = [];
  const invalid = await render({ query: '/msg', command: { kind: 'msg', value: '', valid: false }, onCommand: (value) => commands.push(value) });
  await pressEnter(invalid.container);
  assert.equal(commands.length, 0);
  await invalid.unmount();

  const selections = [];
  const enabled = { id: 'public', kind: 'scene', action: 'open', title: 'Crypte', subtitle: 'Afficher' };
  const view = await render({
    query: 'crypte',
    results: [{ id: 'secret', kind: 'scene', action: 'activate', title: 'Secret', subtitle: 'Privée', disabled: true }, enabled],
    onSelect: (value) => selections.push(value),
  });
  await pressEnter(view.container);
  assert.deepEqual(selections, [enabled]);
  await view.unmount();
});

test('les flèches parcourent les propositions activées avec bouclage et Entrée valide la sélection active', async () => {
  const results = [
    { id: 'first', kind: 'character', action: 'open', title: 'Alpha', subtitle: 'Personnage' },
    { id: 'disabled', kind: 'scene', action: 'activate', title: 'Secrète', subtitle: 'Privée', disabled: true },
    { id: 'second', kind: 'journal', action: 'open', title: 'Alpine', subtitle: 'Journal' },
    { id: 'third', kind: 'panel', action: 'toggle', title: 'Beta', subtitle: 'Panel' },
  ];
  const selections = [];
  const view = await render({ query: 'a', results, onSelect: (value) => selections.push(value) });
  const input = view.container.querySelector('input');
  input.focus();
  assert.equal(document.activeElement, input);
  assert.equal(activeOptionId(view.container), 'search-option-0');
  assert.equal(input.getAttribute('aria-activedescendant'), 'search-option-0');
  assert.deepEqual([...view.container.querySelectorAll('[role="option"]')].map((option) => option.tabIndex), [-1, -1, -1, -1]);

  for (const [key, expected] of [
    ['ArrowUp', 'search-option-3'],
    ['ArrowUp', 'search-option-2'],
    ['ArrowUp', 'search-option-0'],
    ['ArrowDown', 'search-option-2'],
    ['ArrowDown', 'search-option-3'],
    ['ArrowDown', 'search-option-0'],
    ['ArrowDown', 'search-option-2'],
  ]) {
    await pressKey(view.container, key);
    assert.equal(activeOptionId(view.container), expected, key);
    assert.equal(input.getAttribute('aria-activedescendant'), expected, key);
    assert.equal(document.activeElement, input, `${key} doit conserver le focus dans la recherche`);
  }
  await pressEnter(view.container);
  assert.deepEqual(selections, [results[2]]);
  await view.unmount();
});

test('la saisie après une flèche prolonge la requête et réinitialise la proposition active', async () => {
  const results = [
    { id: 'alpha', kind: 'character', action: 'open', title: 'Alpha', subtitle: 'Personnage' },
    { id: 'alpine', kind: 'character', action: 'open', title: 'Alpine', subtitle: 'Personnage' },
    { id: 'beta', kind: 'character', action: 'open', title: 'Beta', subtitle: 'Personnage' },
  ];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  function Harness() {
    const [query, setQuery] = React.useState('a');
    const visible = results.filter((result) => result.title.toLowerCase().includes(query.toLowerCase()));
    return React.createElement(SearchPalette, { query, results: visible, onQuery: setQuery, onClose: noop, onSelect: noop });
  }
  await act(async () => { root.render(React.createElement(Harness)); });
  const input = container.querySelector('input');
  input.focus();
  await pressKey(container, 'ArrowDown');
  assert.equal(activeOptionId(container), 'search-option-1');

  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, 'al');
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  assert.equal(input.value, 'al');
  assert.equal(document.activeElement, input);
  assert.equal(container.querySelectorAll('[role="option"]').length, 2);
  assert.equal(activeOptionId(container), 'search-option-0');
  assert.equal(input.getAttribute('aria-activedescendant'), 'search-option-0');
  await act(async () => root.unmount());
  container.remove();
});
