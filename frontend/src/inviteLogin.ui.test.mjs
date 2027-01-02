import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

// Test de régression du parcours d'invitation : un visiteur anonyme qui suit
// un lien /invite/:token, se connecte via le formulaire de la page d'invitation
// puis doit atterrir directement dans la campagne — sans repasser par l'écran
// de connexion. Le vrai App.tsx (routage + auth + InvitePage + LoginPage) est
// bundlé ; seule l'API HTTP et les pages lourdes (campagne, admin, popouts)
// sont stubbées.

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/invite/abcdef0123456789' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'MouseEvent', 'Event', 'KeyboardEvent', 'PopStateEvent', 'getComputedStyle']) {
  Object.defineProperty(globalThis, key, { value: key === 'getComputedStyle' ? window.getComputedStyle.bind(window) : window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// API stubbée : délègue à globalThis.__inviteApiStub, piloté par chaque test.
const apiStubPlugin = {
  name: 'api-stub',
  setup(build) {
    build.onResolve({ filter: /(^|\/)api$/ }, () => ({ path: 'api', namespace: 'api-stub' }));
    build.onLoad({ filter: /.*/, namespace: 'api-stub' }, () => ({
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
      loader: 'js',
      contents: `
        const stub = () => globalThis.__inviteApiStub;
        export const getStoredToken = () => stub().token || '';
        export const storeToken = (token) => { stub().token = token; };
        export const meRequest = (...args) => stub().meRequest(...args);
        export const loginRequest = (...args) => stub().loginRequest(...args);
        export const logoutRequest = (...args) => stub().logoutRequest(...args);
        export const getInviteInfo = (...args) => stub().getInviteInfo(...args);
        export const loginWithInvite = (...args) => stub().loginWithInvite(...args);
        export const registerWithInvite = (...args) => stub().registerWithInvite(...args);
        export const redeemInvite = (...args) => stub().redeemInvite(...args);
      `,
    }));
  },
};

// Pages lourdes remplacées par des marqueurs : le test vérifie le routage et
// l'état d'authentification, pas le contenu de ces pages.
const pageStubPlugin = {
  name: 'page-stub',
  setup(build) {
    build.onResolve({ filter: /(HugginnApp|CampaignSelectPage|AdminPage|CharacterPopoutPage|JournalPopoutPage|DocumentationPage)$/ }, (args) => ({
      path: args.path,
      namespace: 'page-stub',
    }));
    build.onLoad({ filter: /.*/, namespace: 'page-stub' }, (args) => {
      const name = args.path.includes('HugginnApp') ? 'hugginn-app' : args.path.split('/').pop();
      return {
        resolveDir: fileURLToPath(new URL('.', import.meta.url)),
        loader: 'js',
        contents: `
          import React from 'react';
          export default function PageStub() {
            return React.createElement('div', { 'data-testid': ${JSON.stringify(name)} }, ${JSON.stringify(name)});
          }
        `,
      };
    });
  },
};

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-invite-login-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'app.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./App.tsx', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  jsx: 'automatic',
  plugins: [apiStubPlugin, pageStubPlugin],
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
});
const [{ default: App }, React, { createRoot }] = await Promise.all([
  import(pathToFileURL(outfile).href),
  import('react'),
  import('react-dom/client'),
]);
const { act } = React;
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); window.close(); });

const INVITE_TOKEN = 'abcdef0123456789';
const campaign = { id: 'room-1', name: 'La crypte oubliée', role: 'user' };
const alice = { id: 'alice-id', login: 'alice', displayName: 'Alice', role: 'user', campaignIds: ['room-1'] };

function resetStub(overrides = {}) {
  globalThis.__inviteApiStub = {
    token: '',
    meRequest: async () => ({ user: alice, campaigns: [campaign] }),
    loginRequest: async () => { throw new Error('non utilisé'); },
    logoutRequest: async () => ({}),
    getInviteInfo: async () => ({ campaignId: 'room-1', campaignName: 'La crypte oubliée', createCharacter: false, templateId: null, templateName: null }),
    loginWithInvite: async () => ({ token: 'session-alice', user: alice, campaignId: 'room-1', campaignName: 'La crypte oubliée', characterId: null }),
    registerWithInvite: async () => ({ token: 'session-alice', user: alice, campaignId: 'room-1', campaignName: 'La crypte oubliée', characterId: null }),
    redeemInvite: async () => ({ campaignId: 'room-1', campaignName: 'La crypte oubliée', characterId: null }),
    ...overrides,
  };
}

// Laisse les chaînes de promesses (soumission → API → refreshCampaigns →
// navigate) se dérouler complètement à l'intérieur de act().
const flush = async () => {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }
};

const setValue = (input, value) => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  input.dispatchEvent(new window.Event('change', { bubbles: true }));
};

const buttonByText = (container, text) => [...container.querySelectorAll('button')].find((button) => button.textContent.includes(text));
const loginScreenVisible = (container) => [...container.querySelectorAll('h2')].some((h2) => h2.textContent === 'Connexion');

async function renderApp() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(App)); });
  await flush();
  return { container, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

test('connexion via un lien d\'invitation : arrivée directe dans la campagne, sans second écran de connexion', async () => {
  resetStub();
  window.history.pushState({}, '', `/invite/${INVITE_TOKEN}`);
  const view = await renderApp();

  // Page d'invitation anonyme : le formulaire de connexion est proposé.
  const inviteForm = view.container.querySelector('form.auth-form');
  assert.ok(inviteForm, 'formulaire de connexion de la page d\'invitation');
  assert.ok(buttonByText(view.container, 'Se connecter et rejoindre'), 'bouton de connexion via invitation');
  assert.equal(loginScreenVisible(view.container), false, 'pas encore sur l\'écran de connexion générique');

  // Le visiteur saisit ses identifiants et valide.
  const inputs = inviteForm.querySelectorAll('input');
  await act(async () => {
    setValue(inputs[0], 'alice');
    setValue(inputs[1], 'mot-de-passe');
  });
  await act(async () => {
    inviteForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  });
  await flush();

  // Après la connexion via l'invitation, on doit être dans la campagne.
  assert.equal(window.location.pathname, '/campaign/room-1', 'redirection vers la campagne');
  assert.ok(view.container.querySelector('[data-testid="hugginn-app"]'), 'application de campagne affichée');
  assert.equal(loginScreenVisible(view.container), false, 'pas de retour sur l\'écran de connexion');
  await view.unmount();
});

test('création de compte via invitation avec mot de passe généré : le bouton de continuation mène à la campagne', async () => {
  resetStub({
    registerWithInvite: async () => ({
      token: 'session-alice',
      user: alice,
      generatedPassword: 'mot-de-passe-genere',
      campaignId: 'room-1',
      campaignName: 'La crypte oubliée',
      characterId: null,
    }),
  });
  window.history.pushState({}, '', `/invite/${INVITE_TOKEN}`);
  const view = await renderApp();

  // Bascule sur l'onglet « Créer un compte » puis soumission du formulaire.
  await act(async () => { buttonByText(view.container, 'Créer un compte').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
  const registerForm = view.container.querySelector('form.auth-form');
  assert.ok(registerForm, 'formulaire de création de compte');
  const inputs = registerForm.querySelectorAll('input');
  await act(async () => {
    setValue(inputs[0], 'Alice');
    setValue(inputs[2], 'mot-de-passe');
    setValue(inputs[3], 'mot-de-passe');
  });
  await act(async () => {
    registerForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  });
  await flush();

  // Le mot de passe généré est affiché avant la redirection.
  const continueButton = buttonByText(view.container, 'Continuer vers la campagne');
  assert.ok(continueButton, 'identifiants générés affichés');
  await act(async () => { continueButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
  await flush();

  assert.equal(window.location.pathname, '/campaign/room-1', 'redirection vers la campagne');
  assert.ok(view.container.querySelector('[data-testid="hugginn-app"]'), 'application de campagne affichée');
  assert.equal(loginScreenVisible(view.container), false, 'pas de retour sur l\'écran de connexion');
  await view.unmount();
});
