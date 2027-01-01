import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Element', 'Node', 'MouseEvent', 'Event', 'KeyboardEvent', 'getComputedStyle']) {
  Object.defineProperty(globalThis, key, { value: key === 'getComputedStyle' ? window.getComputedStyle.bind(window) : window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Stub esbuild : AdminPage est rendu hors de son contexte applicatif, on
// remplace ../auth, ../api et ../router par des points d'ancrage pilotés
// depuis le test via globalThis.
const adminStubPlugin = {
  name: 'admin-page-test-stub',
  setup(build) {
    build.onResolve({ filter: /^\.\.\/auth$/ }, () => ({ path: 'auth', namespace: 'admin-test-stub' }));
    build.onResolve({ filter: /^\.\.\/router$/ }, () => ({ path: 'router', namespace: 'admin-test-stub' }));
    build.onResolve({ filter: /^\.\.\/api$/ }, () => ({ path: 'api', namespace: 'admin-test-stub' }));
    build.onLoad({ filter: /^auth$/, namespace: 'admin-test-stub' }, () => ({
      loader: 'js',
      contents: 'export const useAuth = () => globalThis.__adminAuthStub;',
    }));
    build.onLoad({ filter: /^router$/, namespace: 'admin-test-stub' }, () => ({
      loader: 'js',
      contents: 'export const navigate = () => undefined;',
    }));
    build.onLoad({ filter: /^api$/, namespace: 'admin-test-stub' }, () => ({
      loader: 'js',
      contents: [
        'adminCreateCampaign', 'adminCreateTemplate', 'adminCreateUser', 'adminDeleteCampaign',
        'adminDeleteTemplate', 'adminDeleteUser', 'adminGetTemplate', 'adminOverview',
        'adminSetCampaignGm', 'adminSetCampaignMembers', 'adminSetCampaignTemplates', 'adminUpdateCampaign',
        'adminUpdateTemplate', 'adminUpdateUser',
      ].map((name) => `export const ${name} = (...args) => globalThis.__adminApiStub.${name}(...args);`).join('\n'),
    }));
  },
};

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-admin-templates-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'AdminPage.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./pages/AdminPage.tsx', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  jsx: 'automatic',
  plugins: [adminStubPlugin],
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
});
const [{ default: AdminPage }, React, { createRoot }] = await Promise.all([
  import(pathToFileURL(outfile).href),
  import('react'),
  import('react-dom/client'),
]);
const { act } = React;

after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); window.close(); });

// Schéma stocké devenu invalide : gmOnly posé sur un état (reste d'un travail ultérieur).
const corruptedSchema = {
  format: 'hugginn.character-sheet', version: 1, id: 'fabula-ultima', name: 'Fabula Ultima',
  sections: [{ id: 'main', title: 'Principal', elements: [{ id: 'name', label: 'Nom', type: 'text', default: 'Aventurier' }] }],
  states: [{ id: 'ralenti', label: 'Ralenti', gmOnly: false, modifiers: [{ target: 'name', delta: -1 }] }],
};
const validationError = 'states[0].gmOnly : non pris en charge sur les états : les états sont modifiables par toute personne pouvant éditer la fiche';

function installStubs({ valid }) {
  const updates = [];
  let storedValid = valid;
  globalThis.__adminAuthStub = {
    user: { id: 'admin-1', login: 'chef', displayName: 'Chef', role: 'admin', campaignIds: [] },
    logout: () => undefined,
    refreshCampaigns: async () => undefined,
  };
  const template = () => ({
    id: 't1', name: 'Fabula Ultima', createdAt: '2026-01-01T00:00:00.000Z',
    schemaId: 'fabula-ultima', valid: storedValid,
  });
  globalThis.__adminApiStub = {
    adminOverview: async () => ({ users: [], campaigns: [], templates: [template()] }),
    adminGetTemplate: async () => (storedValid
      ? { ...template(), schema: JSON.parse(JSON.stringify(corruptedSchema)), valid: true }
      : { ...template(), schema: JSON.parse(JSON.stringify(corruptedSchema)), valid: false, validationError }),
    adminUpdateTemplate: async (templateId, payload) => {
      updates.push({ templateId, payload });
      storedValid = true;
      return { ...template(), name: payload.name };
    },
  };
  for (const name of ['adminCreateCampaign', 'adminCreateTemplate', 'adminCreateUser', 'adminDeleteCampaign', 'adminDeleteTemplate', 'adminDeleteUser', 'adminSetCampaignGm', 'adminSetCampaignMembers', 'adminSetCampaignTemplates', 'adminUpdateCampaign', 'adminUpdateUser']) {
    globalThis.__adminApiStub[name] = async () => ({});
  }
  return { updates };
}

async function render() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(AdminPage));
    await Promise.resolve(); await Promise.resolve();
  });
  return { container, root, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

async function openTemplatesTab(container) {
  const tab = [...container.querySelectorAll('.admin-tabs button')].find((button) => button.textContent.includes('Templates de personnages'));
  await act(async () => { tab.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
}

test('un template invalide reste éditable : schéma brut chargé, avertissement affiché, correction enregistrable', async () => {
  const { updates } = installStubs({ valid: false });
  const view = await render();
  await openTemplatesTab(view.container);

  // La liste signale le template invalide.
  assert.ok(view.container.textContent.includes('invalide'), 'badge invalide dans la liste');

  // Ouverture de l'éditeur : le schéma stocké brut est chargé malgré l'invalidité.
  const editButton = view.container.querySelector('button[title="Modifier"]');
  assert.ok(editButton, 'bouton Modifier présent');
  await act(async () => {
    editButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve();
  });
  const textarea = view.container.querySelector('textarea');
  assert.ok(textarea, 'éditeur JSON ouvert');
  const loaded = JSON.parse(textarea.value);
  assert.equal(loaded.id, 'fabula-ultima');
  assert.equal(loaded.states[0].gmOnly, false, 'le schéma stocké est chargé tel quel, avec son défaut');
  assert.equal(view.container.querySelector('input').value, 'Fabula Ultima');

  // L'avertissement explique l'invalidité et invite à corriger.
  const warning = view.container.querySelector('[role="alert"]');
  assert.ok(warning, 'avertissement affiché');
  assert.ok(warning.textContent.includes('invalide'));
  assert.ok(warning.textContent.includes('states[0].gmOnly'), 'l’erreur de validation est montrée');

  // Correction : on retire le gmOnly fautif puis on enregistre.
  delete loaded.states[0].gmOnly;
  const correctedText = JSON.stringify(loaded, null, 2);
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(textarea, correctedText);
    textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
    textarea.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  const form = view.container.querySelector('form.admin-create-form');
  await act(async () => {
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(updates.length, 1, 'mise à jour envoyée');
  assert.equal(updates[0].templateId, 't1');
  assert.equal(updates[0].payload.schema.states[0].gmOnly, undefined, 'schéma corrigé envoyé');
  assert.ok(view.container.textContent.includes('Template mis à jour'), 'notice de succès');

  // Le template corrigé se rouvre sans avertissement.
  await openTemplatesTab(view.container);
  const reopen = view.container.querySelector('button[title="Modifier"]');
  await act(async () => {
    reopen.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(view.container.querySelector('[role="alert"]'), null, 'plus d’avertissement une fois valide');
  await view.unmount();
});

test('un template valide se charge sans avertissement', async () => {
  installStubs({ valid: true });
  const view = await render();
  await openTemplatesTab(view.container);
  assert.equal(view.container.textContent.includes('invalide'), false, 'pas de badge invalide');
  const editButton = view.container.querySelector('button[title="Modifier"]');
  await act(async () => {
    editButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve();
  });
  assert.ok(view.container.querySelector('textarea'), 'éditeur ouvert');
  assert.equal(view.container.querySelector('[role="alert"]'), null, 'aucun avertissement');
  await view.unmount();
});
