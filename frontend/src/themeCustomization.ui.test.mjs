import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'http://localhost/' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'MouseEvent', 'Event', 'KeyboardEvent']) {
  Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-theme-ui-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'theme-modal.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./components/ThemeModal.tsx', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
});
const [{ default: ThemeModal }, React, { createRoot }] = await Promise.all([
  import(pathToFileURL(outfile).href),
  import('react'),
  import('react-dom/client'),
]);
const { act } = React;
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); window.close(); });

async function render(element) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { container, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

const setValue = (input, value) => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  input.dispatchEvent(new window.Event('change', { bubbles: true }));
};

const click = async (element) => { await act(async () => { element.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); }); };

function modalElement(room, events) {
  return React.createElement(ThemeModal, {
    room,
    onClose: () => { events.closed += 1; },
    onSelect: (theme) => events.selected.push(theme),
    onSaveCustom: (custom) => events.saved.push(custom),
  });
}

test('le MJ personnalise les couleurs : aperçu live, sauvegarde éparse et réinitialisation', async () => {
  const events = { selected: [], saved: [], closed: 0 };
  const view = await render(modalElement({ theme: 'fantasy', themeCustom: null }, events));

  // Section repliée par défaut, dépliée par le bouton dédié.
  assert.equal(view.container.querySelectorAll('input[type="color"]').length, 0);
  await click(view.container.querySelector('.theme-custom-toggle'));
  const inputs = view.container.querySelectorAll('input[type="color"]');
  assert.equal(inputs.length, 15, 'les 15 couleurs de base sont proposées');

  // Aperçu local en direct : changer une couleur l'applique au document.
  const accent = view.container.querySelector('input[aria-label="Accent"]');
  const initialAccent = accent.value;
  await act(async () => { setValue(accent, '#ff0000'); });
  assert.equal(document.documentElement.style.getPropertyValue('--accent'), '#ff0000');

  // « Appliquer à la table » n'envoie que le diff épars avec les bases du thème.
  await click(view.container.querySelector('.theme-custom-actions .primary-button'));
  assert.deepEqual(events.saved, [{ accent: '#ff0000' }]);

  // « Réinitialiser » efface la personnalisation et restaure les bases du thème.
  await click(view.container.querySelector('.theme-custom-actions .secondary-button'));
  assert.deepEqual(events.saved, [{ accent: '#ff0000' }, null]);
  assert.equal(accent.value, initialAccent);
  assert.equal(document.documentElement.style.getPropertyValue('--accent'), initialAccent);

  // Masquer la personnalisation replie la section.
  await click(view.container.querySelector('.theme-custom-toggle'));
  assert.equal(view.container.querySelectorAll('input[type="color"]').length, 0);
  await view.unmount();
});

test('fermer la modale annule l’aperçu non sauvegardé et restaure le thème enregistré', async () => {
  const events = { selected: [], saved: [], closed: 0 };
  const view = await render(modalElement({ theme: 'standard', themeCustom: null }, events));
  await click(view.container.querySelector('.theme-custom-toggle'));
  const accent = view.container.querySelector('input[aria-label="Accent"]');
  await act(async () => { setValue(accent, '#ff0000'); });
  assert.equal(document.documentElement.style.getPropertyValue('--accent'), '#ff0000', 'aperçu live appliqué');
  assert.equal(document.documentElement.getAttribute('data-theme'), 'standard');

  // Démontage sans sauvegarde : retour au thème standard pur (CSS :root).
  await view.unmount();
  assert.equal(document.documentElement.style.getPropertyValue('--accent'), '');
  assert.equal(document.documentElement.hasAttribute('data-theme'), false);
  assert.deepEqual(events.saved, [], 'rien n’a été envoyé au serveur');
});

test('choisir un autre thème passe par onSelect et le brouillon part du custom existant', async () => {
  const events = { selected: [], saved: [], closed: 0 };
  const view = await render(modalElement({ theme: 'standard', themeCustom: { gold: '#aabbcc' } }, events));
  await click(view.container.querySelector('.theme-custom-toggle'));
  const gold = view.container.querySelector('input[aria-label="Or (jets, récompenses)"]');
  assert.equal(gold.value, '#aabbcc', 'le brouillon part de la personnalisation existante');

  // Clic sur la carte « fantasy » (seconde carte de la grille).
  const cards = view.container.querySelectorAll('.theme-card');
  await click(cards[1]);
  assert.deepEqual(events.selected, ['fantasy']);
  await view.unmount();
});
