import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

// Le listing des campagnes affiche un badge « MJ » sur les campagnes dont
// l'utilisateur connecté est le Maître du jeu (indicateur projeté par le
// serveur dans Campaign.isGm). Le contexte d'authentification et le routeur
// sont stubbés ; la page réelle est bundlée.

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'MouseEvent', 'Event', 'getComputedStyle']) {
  Object.defineProperty(globalThis, key, { value: key === 'getComputedStyle' ? window.getComputedStyle.bind(window) : window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const stubPlugin = {
  name: 'campaign-select-stubs',
  setup(build) {
    build.onResolve({ filter: /^\.\.\/auth$/ }, () => ({ path: 'auth', namespace: 'stub' }));
    build.onResolve({ filter: /^\.\.\/router$/ }, () => ({ path: 'router', namespace: 'stub' }));
    build.onLoad({ filter: /^auth$/, namespace: 'stub' }, () => ({
      loader: 'js',
      contents: 'export const useAuth = () => globalThis.__campaignSelectAuth;',
    }));
    build.onLoad({ filter: /^router$/, namespace: 'stub' }, () => ({
      loader: 'js',
      contents: 'export const navigate = (to) => { globalThis.__campaignSelectNavigated = to; };',
    }));
  },
};

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-campaign-select-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'campaign-select.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./pages/CampaignSelectPage.tsx', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  jsx: 'automatic',
  plugins: [stubPlugin],
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
});
const [{ default: CampaignSelectPage }, React, { createRoot }] = await Promise.all([
  import(pathToFileURL(outfile).href),
  import('react'),
  import('react-dom/client'),
]);
const { act } = React;
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); window.close(); });

const lea = { id: 'lea-id', login: 'lea', displayName: 'Léa', role: 'user', campaignIds: ['dragon', 'cave', 'old'] };

test('le badge « MJ » n\'apparaît que sur les campagnes dont on est le Maître du jeu', async () => {
  globalThis.__campaignSelectAuth = {
    user: lea,
    status: 'authenticated',
    campaigns: [
      { id: 'dragon', name: 'La Forge du Dragon', templateIds: [], gmId: 'lea-id', isGm: true, createdAt: '' },
      { id: 'cave', name: 'La Crypte', templateIds: [], gmId: 'autre-mj', isGm: false, createdAt: '' },
      { id: 'old', name: 'Vieille campagne', templateIds: [], gmId: null, createdAt: '' }, // projection sans isGm (listing admin)
    ],
    logout: async () => {},
  };

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(CampaignSelectPage)); });

  const cards = [...container.querySelectorAll('.campaign-card')];
  assert.equal(cards.length, 3, 'trois campagnes listées');

  const badges = [...container.querySelectorAll('.campaign-card-gm')];
  assert.equal(badges.length, 1, 'un seul badge MJ');
  assert.equal(badges[0].textContent, 'MJ');
  assert.ok(cards[0].contains(badges[0]), 'le badge est sur la campagne dont Léa est MJ');
  assert.equal(cards[1].querySelector('.campaign-card-gm'), null, 'pas de badge chez un autre MJ');
  assert.equal(cards[2].querySelector('.campaign-card-gm'), null, 'pas de badge sans indicateur projeté');

  // Le clic sur une carte navigue toujours vers la campagne.
  globalThis.__campaignSelectNavigated = null;
  await act(async () => { cards[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
  assert.equal(globalThis.__campaignSelectNavigated, '/campaign/cave');

  await act(async () => root.unmount());
  container.remove();
});
