import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { richTextTestStubPlugin } from './richTextTestStub.mjs';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/campaign/aldor/characters/legacy' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'PopStateEvent', 'getComputedStyle']) {
  Object.defineProperty(globalThis, key, { value: key === 'getComputedStyle' ? window.getComputedStyle.bind(window) : window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.localStorage.setItem('hugginn.session', 'token-test');

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-character-popout-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const entries = {
  router: './router.ts',
  helper: './characterPopout.ts',
  link: './components/CharacterPopoutLink.tsx',
  page: './pages/CharacterPopoutPage.tsx',
};
const outfiles = Object.fromEntries(Object.keys(entries).map((name) => [name, path.join(cacheDirectory, `${name}.mjs`)]));
await Promise.all(Object.entries(entries).map(([name, entry]) => build({
  entryPoints: [fileURLToPath(new URL(entry, import.meta.url))],
  outfile: outfiles[name],
  bundle: true,
  platform: 'node',
  format: 'esm',
  jsx: 'automatic',
  plugins: [richTextTestStubPlugin],
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react', 'three'],
  define: {
    'import.meta.env.VITE_API_URL': '""',
    'import.meta.env.VITE_WS_URL': '""',
  },
})));
const [router, helper, { default: CharacterPopoutLink }, { default: CharacterPopoutPage }, React, { createRoot }, { renderToStaticMarkup }] = await Promise.all([
  import(pathToFileURL(outfiles.router).href),
  import(pathToFileURL(outfiles.helper).href),
  import(pathToFileURL(outfiles.link).href),
  import(pathToFileURL(outfiles.page).href),
  import('react'),
  import('react-dom/client'),
  import('react-dom/server'),
]);
const { act } = React;
const originalFetch = globalThis.fetch;
const originalWebSocket = globalThis.WebSocket;

after(() => {
  globalThis.fetch = originalFetch;
  globalThis.WebSocket = originalWebSocket;
  fs.rmSync(cacheDirectory, { recursive: true, force: true });
  window.close();
});

async function render(element) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { container, root, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

async function flush() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
}

const user = { id: 'user-1', login: 'lea', displayName: 'Léa', role: 'user', campaignIds: ['aldor'], createdAt: '' };
const legacy = {
  id: 'legacy', name: 'Ancien', class: 'Rôdeur', level: 7, player: 'Léa', ownerId: 'user-1', canEdit: true,
  avatar: '/avatars/lyra.svg', color: '#d7b46a', hp: 20, maxHp: 30, status: 'Prêt', stats: { FOR: 14 },
};
const makeRoom = (character = legacy, revision = 1) => ({
  id: 'aldor', name: 'Aldor', sceneId: 'main', scene: 'Crypte', chapter: '', sceneVisibility: 'public', activeSceneId: 'main', scenes: [],
  revision, createdAt: '', updatedAt: '', board: {}, elements: [], characters: [character], messages: [], rolls: [], notes: [],
});
const response = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

class FakeWebSocket {
  static OPEN = 1;
  static instances = [];
  constructor(url) {
    this.url = url;
    this.readyState = FakeWebSocket.OPEN;
    FakeWebSocket.instances.push(this);
    queueMicrotask(() => this.onopen?.());
  }
  send() {}
  close() { this.readyState = 3; }
}

test('la route profonde distingue la campagne et sa fiche détachée', () => {
  assert.deepEqual(router.parseRoute('/campaign/aldor'), { name: 'campaign', campaignId: 'aldor' });
  assert.deepEqual(router.parseRoute('/campaign/aldor/characters/lyra-1'), { name: 'character', campaignId: 'aldor', characterId: 'lyra-1' });
  assert.deepEqual(router.parseRoute('/campaign/aldor/characters/lyra-1/'), { name: 'character', campaignId: 'aldor', characterId: 'lyra-1' });
  assert.equal(router.parseRoute('/campaign/aldor/characters/lyra-1/extra').name, 'not-found');
  assert.equal(helper.characterPopoutPath('aldor', 'lyra-1'), '/campaign/aldor/characters/lyra-1');
});

test('le popout utilise une fenêtre nommée, la focus et ne conserve pas opener', () => {
  const calls = [];
  let focusCalls = 0;
  const opened = { opener: {}, focus: () => { focusCalls += 1; } };
  const target = { open: (...args) => { calls.push(args); return opened; } };
  assert.equal(helper.openCharacterPopout('aldor', 'lyra-1', target), true);
  assert.deepEqual(calls, [[
    '/campaign/aldor/characters/lyra-1',
    'hugginn-character-aldor-lyra-1',
    helper.CHARACTER_POPUP_FEATURES,
  ]]);
  assert.match(helper.CHARACTER_POPUP_FEATURES, /popup=yes/);
  assert.match(helper.CHARACTER_POPUP_FEATURES, /width=1100/);
  assert.equal(opened.opener, null);
  assert.equal(focusCalls, 1);
  assert.equal(helper.openCharacterPopout('aldor', 'lyra-1', { open: () => null }), false);
});

test('le lien Détacher ouvre le popout et signale un blocage navigateur', async () => {
  const calls = [];
  const opened = { opener: {}, focus: () => undefined };
  window.open = (...args) => { calls.push(args); return opened; };
  let errors = 0;
  const view = await render(React.createElement(CharacterPopoutLink, { roomId: 'aldor', characterId: 'legacy', onOpenError: () => { errors += 1; } }));
  const link = view.container.querySelector('.character-popout-link');
  assert.equal(link.getAttribute('href'), '/campaign/aldor/characters/legacy');
  assert.equal(link.target, '_blank');
  assert.match(link.rel, /noopener/);
  assert.match(link.title, /Ctrl\/Cmd \+ clic/);
  await act(async () => { link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], 'hugginn-character-aldor-legacy');
  assert.equal(errors, 0);
  window.open = () => null;
  await act(async () => { link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  assert.equal(errors, 1);
  await view.unmount();
});

test('le lien statique permet au navigateur d’ouvrir un second onglet', () => {
  const markup = renderToStaticMarkup(React.createElement(CharacterPopoutLink, { roomId: 'aldor', characterId: 'legacy' }));
  assert.ok(markup.includes('target="_blank"'));
  assert.ok(markup.includes('href="/campaign/aldor/characters/legacy"'));
  assert.ok(markup.includes('Détacher'));
});

test('Ctrl/Cmd+clic laisse le navigateur ouvrir un onglet sans appeler window.open', async () => {
  let openCalls = 0;
  window.open = () => { openCalls += 1; return null; };
  const view = await render(React.createElement(CharacterPopoutLink, { roomId: 'aldor', characterId: 'legacy' }));
  const link = view.container.querySelector('.character-popout-link');
  for (const modifier of ['ctrlKey', 'metaKey']) {
    let preventedByComponent = null;
    const observe = (event) => { preventedByComponent = event.defaultPrevented; event.preventDefault(); };
    window.addEventListener('click', observe, { once: true });
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true }));
    assert.equal(preventedByComponent, false);
  }
  assert.equal(openCalls, 0);
  await view.unmount();
});

test('la page détachée sauvegarde la ressource et suit les droits distants par WebSocket', async () => {
  const requests = [];
  let current = legacy;
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input);
    const method = options.method || 'GET';
    requests.push({ url, method, options });
    if (url === '/api/rooms/aldor' && method === 'GET') return response(makeRoom(current));
    if (url === '/api/rooms/aldor/characters/legacy' && method === 'PATCH') {
      const patch = JSON.parse(options.body);
      current = { ...current, ...patch, id: 'legacy', canEdit: true };
      return response(current);
    }
    throw new Error(`Requête inattendue: ${method} ${url}`);
  };
  FakeWebSocket.instances = [];
  globalThis.WebSocket = FakeWebSocket;
  const view = await render(React.createElement(CharacterPopoutPage, { roomId: 'aldor', characterId: 'legacy', user }));
  await flush();
  assert.ok(view.container.textContent.includes('Ancien'));
  assert.ok(view.container.querySelector('.character-popout-toolbar'));
  assert.equal(view.container.querySelector('.character-popout-link'), null, 'pas de détachement récursif');
  assert.equal(FakeWebSocket.instances.length, 1);
  assert.match(FakeWebSocket.instances[0].url, /room=aldor/);
  assert.match(FakeWebSocket.instances[0].url, /token=token-test/);

  const plus = view.container.querySelector('button[aria-label="Points de vie plus 1"]');
  assert.ok(plus);
  await act(async () => {
    plus.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
  const patch = requests.find((request) => request.method === 'PATCH');
  assert.ok(patch);
  assert.deepEqual(JSON.parse(patch.options.body), { hp: 21 });
  assert.equal(patch.options.headers.Authorization, 'Bearer token-test');
  assert.equal(view.container.querySelector('output[aria-label="Points de vie actuels"]').textContent.replace(/\s+/g, ' ').trim(), '21 / 30');

  const remoteCharacter = { ...current, hp: 12, ownerId: null, canEdit: false, player: 'Non associé' };
  const remoteRoom = makeRoom(remoteCharacter, 2);
  await act(async () => {
    FakeWebSocket.instances[0].onmessage({ data: JSON.stringify({ type: 'state', state: remoteRoom }) });
  });
  assert.equal(view.container.querySelector('output[aria-label="Points de vie actuels"]').textContent.replace(/\s+/g, ' ').trim(), '12 / 30');
  assert.equal(view.container.querySelector('button[aria-label="Points de vie plus 1"]'), null);
  assert.equal(view.container.querySelector('.character-edit-button'), null);
  assert.equal(view.container.querySelector('.character-mode-badge'), null, 'badge de mode retiré');
  assert.ok(view.container.textContent.includes('aucune modification'), 'note de lecture seule conservée');
  await view.unmount();
});

test('une fiche absente de la campagne affiche un état explicite', async () => {
  globalThis.fetch = async () => response(makeRoom());
  globalThis.WebSocket = FakeWebSocket;
  const view = await render(React.createElement(CharacterPopoutPage, { roomId: 'aldor', characterId: 'inconnu', user }));
  await flush();
  assert.ok(view.container.textContent.includes('Personnage introuvable'));
  assert.ok(view.container.textContent.includes('Retour à la campagne'));
  await view.unmount();
});
