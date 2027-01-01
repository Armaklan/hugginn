import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'http://localhost/' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'getComputedStyle']) {
  Object.defineProperty(globalThis, key, { value: key === 'getComputedStyle' ? window.getComputedStyle.bind(window) : window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-dice-layer-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'DiceThrowLayer.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./components/DiceThrowLayer.tsx', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
});
const [{ default: DiceThrowLayer }, React, { createRoot }, { renderToStaticMarkup }] = await Promise.all([
  import(pathToFileURL(outfile).href),
  import('react'),
  import('react-dom/client'),
  import('react-dom/server'),
]);
const { act } = React;
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); window.close(); });

const roll = {
  id: 'roll-from-sheet', author: 'Lyra', avatar: '/avatars/lyra.svg', color: '#d7b46a', diceColor: '#d7b46a',
  formula: '1d12+1d8', results: [12, 8], modifier: 0, total: 20, createdAt: new Date().toISOString(),
};

async function render(element) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { container, root, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

test('la couche de jet passe au-dessus de la feuille mais pas des autres modales', () => {
  const sheet = renderToStaticMarkup(React.createElement(DiceThrowLayer, { queue: [roll], activeModal: 'character', onDone: () => undefined }));
  assert.ok(sheet.includes('dice-overlay-above-modal'));
  const other = renderToStaticMarkup(React.createElement(DiceThrowLayer, { queue: [roll], activeModal: 'library', onDone: () => undefined }));
  assert.equal(other.includes('dice-overlay-above-modal'), false);
  assert.equal(renderToStaticMarkup(React.createElement(DiceThrowLayer, { queue: [], activeModal: 'character', onDone: () => undefined })), '');
});

test('les styles calculés placent bien les dés 3D au-dessus de la feuille sans capturer les clics', async () => {
  const style = document.createElement('style');
  style.textContent = [
    fs.readFileSync(new URL('./styles/dice.css', import.meta.url), 'utf8'),
    fs.readFileSync(new URL('./styles/views.css', import.meta.url), 'utf8'),
  ].join('\n');
  document.head.appendChild(style);
  const sheetModal = document.createElement('div');
  sheetModal.className = 'modal-backdrop';
  document.body.appendChild(sheetModal);
  const view = await render(React.createElement(DiceThrowLayer, { queue: [roll], activeModal: 'character', onDone: () => undefined }));
  const overlay = view.container.querySelector('.dice-overlay');
  const overlayStyle = window.getComputedStyle(overlay);
  const modalStyle = window.getComputedStyle(sheetModal);
  assert.equal(overlayStyle.position, 'fixed');
  assert.equal(overlayStyle.pointerEvents, 'none');
  assert.equal(modalStyle.zIndex, '100');
  assert.equal(overlayStyle.zIndex, '120');
  assert.ok(Number(overlayStyle.zIndex) > Number(modalStyle.zIndex));
  await view.unmount();
  sheetModal.remove();
  style.remove();
});

test('les dés 3D passent au-dessus des panels flottants comme le journal, pas au-dessus des modales', async () => {
  const style = document.createElement('style');
  style.textContent = [
    fs.readFileSync(new URL('./styles/dice.css', import.meta.url), 'utf8'),
    fs.readFileSync(new URL('./styles/game.css', import.meta.url), 'utf8'),
    fs.readFileSync(new URL('./styles/views.css', import.meta.url), 'utf8'),
  ].join('\n');
  document.head.appendChild(style);
  const rail = document.createElement('div');
  rail.className = 'game-rail-wrap';
  const journalPanel = document.createElement('section');
  journalPanel.className = 'game-panel front';
  journalPanel.dataset.panelId = 'journal';
  journalPanel.style.zIndex = '55';
  rail.appendChild(journalPanel);
  document.body.appendChild(rail);
  const ordinaryModal = document.createElement('div');
  ordinaryModal.className = 'modal-backdrop';
  document.body.appendChild(ordinaryModal);

  const view = await render(React.createElement(DiceThrowLayer, { queue: [roll], activeModal: null, onDone: () => undefined }));
  const overlayStyle = window.getComputedStyle(view.container.querySelector('.dice-overlay'));
  assert.equal(overlayStyle.zIndex, '70');
  assert.ok(Number(overlayStyle.zIndex) > Number(window.getComputedStyle(rail).zIndex), 'au-dessus du conteneur des panels');
  assert.ok(Number(overlayStyle.zIndex) > Number(window.getComputedStyle(journalPanel).zIndex), 'au-dessus du panel Journal au premier plan');
  assert.ok(Number(overlayStyle.zIndex) < Number(window.getComputedStyle(ordinaryModal).zIndex), 'sous les modales ordinaires');
  assert.equal(overlayStyle.pointerEvents, 'none');

  await view.unmount();
  ordinaryModal.remove();
  rail.remove();
  style.remove();
});
