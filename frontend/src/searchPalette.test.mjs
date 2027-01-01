import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-search-palette-tests/', import.meta.url));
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
const [{ default: SearchPalette }, React, { renderToStaticMarkup }] = await Promise.all([
  import(pathToFileURL(outfile).href),
  import('react'),
  import('react-dom/server'),
]);
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); });

const noop = () => undefined;
const fragment = (props) => new JSDOM(renderToStaticMarkup(React.createElement(SearchPalette, {
  query: '', results: [], onQuery: noop, onClose: noop, onSelect: noop, ...props,
}))).window.document.documentElement;

test('la palette rend les deux actions d’une scène et désactive l’activation privée', () => {
  const documentFragment = fragment({
    query: 'scène',
    results: [
      { id: 'public', kind: 'scene', action: 'open', title: 'Crypte', subtitle: 'Afficher · Chapitre 1' },
      { id: 'public', kind: 'scene', action: 'activate', title: 'Crypte', subtitle: 'Activer et déplacer tous les joueurs' },
      { id: 'private', kind: 'scene', action: 'activate', title: 'Secret', subtitle: 'Scène privée', disabled: true },
    ],
  });
  const buttons = [...documentFragment.querySelectorAll('.search-palette-results button')];
  assert.equal(buttons.length, 3);
  assert.ok(documentFragment.textContent.includes('Afficher'));
  assert.ok(documentFragment.textContent.includes('Activer et déplacer'));
  assert.equal(buttons[2].disabled, true);
});

test('la palette affiche une commande prête à exécuter ou une aide si elle est incomplète', () => {
  const ready = fragment({ query: '/roll 1d6', command: { kind: 'roll', value: '1d6', valid: true } });
  assert.ok(ready.textContent.includes('Lancer 1d6'));
  assert.ok(ready.textContent.includes('animation 3D'));
  assert.equal(ready.querySelector('.search-command-result').disabled, false);

  const incomplete = fragment({ query: '/msg', command: { kind: 'msg', value: '', valid: false } });
  assert.ok(incomplete.textContent.includes('/msg ou /m'));
  assert.equal(incomplete.querySelector('.search-command-result').disabled, true);
});

test('la palette vide documente les nouvelles catégories et les commandes', () => {
  const documentFragment = fragment({});
  assert.ok(documentFragment.textContent.includes('journals et musiques'));
  assert.ok(documentFragment.textContent.includes('F1–F8'));
  assert.ok(documentFragment.textContent.includes('/msg'));
  assert.ok(documentFragment.textContent.includes('/m'));
  assert.ok(documentFragment.textContent.includes('/roll'));
  assert.ok(documentFragment.textContent.includes('/r'));
});

test('la palette rend les résultats musicaux et leurs actions de diffusion', () => {
  const documentFragment = fragment({
    query: 'ambiance',
    results: [
      { id: 'track-1', kind: 'music', action: 'open', title: 'Ambiance crypte', subtitle: 'Ouvrir le panel Musique · 3,5 Mo' },
      { id: 'track-1', kind: 'music', action: 'play', title: 'Ambiance crypte', subtitle: 'Diffuser pour toute la table' },
      { id: 'track-2', kind: 'music', action: 'stop', title: 'Combat final', subtitle: 'Arrêter la diffusion pour toute la table' },
    ],
  });
  const options = [...documentFragment.querySelectorAll('[role="option"]')];
  assert.equal(options.length, 3);
  assert.ok(documentFragment.textContent.includes('Diffuser pour toute la table'));
  assert.ok(documentFragment.textContent.includes('Arrêter la diffusion'));
  // Les trois lignes portent des clés distinctes (kind-action-id) : pas de doublon React.
  const keys = options.map((option) => option.id);
  assert.equal(new Set(keys).size, 3);
});
