import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { richTextTestStubPlugin } from './richTextTestStub.mjs';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'Element', 'Node', 'MouseEvent', 'Event', 'KeyboardEvent', 'getComputedStyle']) {
  Object.defineProperty(globalThis, key, { value: key === 'getComputedStyle' ? window.getComputedStyle.bind(window) : window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-character-sheet-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'Modals.mjs');
const createOutfile = path.join(cacheDirectory, 'CharacterCreateModal.mjs');
await Promise.all([
  build({
    entryPoints: [fileURLToPath(new URL('./components/Modals.tsx', import.meta.url))],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    plugins: [richTextTestStubPlugin],
    external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
  }),
  build({
    entryPoints: [fileURLToPath(new URL('./components/CharacterCreateModal.tsx', import.meta.url))],
    outfile: createOutfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
  }),
]);
const [{ CharacterModal }, { default: CharacterCreateModal }, React, { createRoot }, { renderToStaticMarkup }, sheetModel] = await Promise.all([
  import(pathToFileURL(outfile).href),
  import(pathToFileURL(createOutfile).href),
  import('react'),
  import('react-dom/client'),
  import('react-dom/server'),
  import('../../shared/characterSheet.js'),
]);
const { act } = React;
const example = JSON.parse(fs.readFileSync(new URL('../../examples/fabula-ultima.json', import.meta.url), 'utf8'));
const schema = sheetModel.validateSheetSchema(example);

after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); window.close(); });

function makeCharacter(playerProjection = false) {
  const initial = sheetModel.createInitialValues(schema);
  const values = { ...initial, name: 'Lyra', gm_notes: 'Secret du MJ' };
  const projected = sheetModel.projectSheetData(schema, values, !playerProjection);
  return {
    id: 'lyra-dynamic', name: 'Lyra', class: 'Fabula Ultima', level: 5, player: 'Armand',
    avatar: '/avatars/lyra.svg', color: '#d7b46a', hp: 45, maxHp: 45, status: 'Prêt', stats: {},
    templateId: 'template-1', templateName: 'Fabula Ultima', sheet: projected.schema, values: projected.values,
  };
}

function modal(character, overrides = {}) {
  return React.createElement(CharacterModal, {
    character, canEdit: true, onClose: () => undefined, onSave: () => undefined, onRoll: () => undefined, ...overrides,
  });
}

async function render(element) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
    await Promise.resolve(); await Promise.resolve();
  });
  return { container, root, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

async function startEdit(view) {
  const button = view.container.querySelector('.modal-header .character-edit-button');
  assert.ok(button, 'le bouton Éditer doit être visible dans le header');
  await act(async () => { button.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
}

async function openTab(view, label) {
  const tab = [...view.container.querySelectorAll('[role="tab"]')].find((button) => button.textContent === label);
  assert.ok(tab, `l'onglet « ${label} » doit être visible`);
  await act(async () => { tab.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
}

test('la création explique les templates absents, le chargement et les erreurs', () => {
  const empty = renderToStaticMarkup(React.createElement(CharacterCreateModal, { templates: [], onClose: () => undefined, onCreate: async () => undefined }));
  assert.ok(empty.includes('Aucun template n’est associé à cette campagne'));
  assert.ok(empty.includes('Administration → Campagnes → Templates'));
  const loading = renderToStaticMarkup(React.createElement(CharacterCreateModal, { templates: [], loading: true, onClose: () => undefined, onCreate: async () => undefined }));
  assert.ok(loading.includes('Chargement des templates'));
  const failed = renderToStaticMarkup(React.createElement(CharacterCreateModal, { templates: [], loadError: 'Réseau indisponible', onClose: () => undefined, onCreate: async () => undefined }));
  assert.ok(failed.includes('Réseau indisponible'));
  assert.ok(failed.includes('Réessayer'));
});

test('le choix d’un template précis est transmis à la création', async () => {
  const otherSchema = sheetModel.validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'autre-systeme', name: 'Autre système',
    sections: [{ id: 'main', title: 'Principal', elements: [{ id: 'name', label: 'Nom', type: 'text', default: 'Aventurier' }] }],
  });
  const templates = [
    { id: 'fabula-id', name: 'Fabula Ultima', schemaId: 'fabula-ultima', createdAt: '', schema },
    { id: 'autre-id', name: 'Autre système', schemaId: 'autre-systeme', createdAt: '', schema: otherSchema },
  ];
  const creations = [];
  const view = await render(React.createElement(CharacterCreateModal, {
    templates,
    onClose: () => undefined,
    onCreate: async (payload) => { creations.push(payload); },
  }));
  const select = view.container.querySelector('.character-create-field select');
  assert.deepEqual([...select.options].map((option) => option.value), ['fabula-id', 'autre-id']);
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(select, 'autre-id');
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  assert.equal(view.container.querySelector('.character-create-preview strong').textContent, 'Autre système');
  const input = view.container.querySelector('.character-create-field input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, 'Personnage précision');
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  const submit = [...view.container.querySelectorAll('button')].find((button) => button.textContent.includes('Créer le personnage'));
  await act(async () => {
    submit.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve();
  });
  assert.deepEqual(creations, [{ templateId: 'autre-id', name: 'Personnage précision' }]);
  await view.unmount();
});

test('le mode lecture sauvegarde uniquement la ressource modifiée avec − / +', async () => {
  const saves = [];
  const view = await render(modal(makeCharacter(false), { onSave: async (patch) => { saves.push(patch); } }));
  const pvPlus = view.container.querySelector('button[aria-label="Points de Vie (PV) plus 1"]');
  assert.equal(pvPlus.disabled, true, 'les PV sont déjà au maximum');
  const plus = view.container.querySelector('button[aria-label="Points Fabula plus 1"]');
  await act(async () => {
    plus.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(saves.length, 1);
  assert.deepEqual(Object.keys(saves[0].values), ['fabula']);
  assert.equal(saves[0].values.fabula.current, 1);
  // Points Fabula sans maximum dans l'exemple : score seul, sans « / max ».
  assert.equal(view.container.querySelector('output[aria-label="Points Fabula actuels"]').textContent.replace(/\s+/g, ' ').trim(), '1');
  const minus = view.container.querySelector('button[aria-label="Points Fabula moins 1"]');
  await act(async () => {
    minus.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(saves.length, 2);
  assert.equal(saves[1].values.fabula.current, 0);
  assert.equal(view.container.querySelector('select[aria-label="DEX (Dextérité)"]').disabled, true);
  await view.unmount();
});

test('un joueur non associé est en lecture seule sans contrôles de modification', async () => {
  const view = await render(modal(makeCharacter(true), { canEdit: false }));
  assert.equal(view.container.querySelector('select[aria-label="DEX (Dextérité)"]').disabled, true);
  assert.equal(view.container.querySelector('button[aria-label="Points Fabula plus 1"]'), null);
  assert.equal(view.container.querySelector('.character-edit-button'), null);
  assert.equal(view.container.querySelector('.character-mode-badge'), null, 'badge de mode retiré');
  assert.ok(view.container.textContent.includes('aucune modification'), 'note de lecture seule conservée');
  await view.unmount();
});

test('les fiches dynamiques et historiques en panel ne créent aucune modale bloquante', async () => {
  const legacy = {
    id: 'legacy-panel', name: 'Ancien', class: 'Rôdeur', level: 7, player: 'Armand', avatar: '/avatars/lyra.svg',
    color: '#d7b46a', hp: 20, maxHp: 30, status: 'Prêt', stats: { FOR: 14 },
  };
  for (const character of [makeCharacter(false), legacy]) {
    const view = await render(modal(character, { variant: 'panel' }));
    assert.ok(view.container.querySelector('.character-sheet-panel'));
    assert.equal(view.container.querySelector('.modal-backdrop'), null);
    assert.equal(view.container.querySelector('.modal'), null);
    assert.equal(view.container.querySelector('[aria-modal="true"]'), null);

    // Les actions métier et l'édition restent disponibles dans le panel.
    const edit = view.container.querySelector('.character-sheet-panel-header .character-edit-button');
    assert.ok(edit, 'Éditer reste dans le header de la fiche en panel');
    await act(async () => { edit.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
    const finish = [...view.container.querySelectorAll('.character-sheet-panel .modal-footer button')]
      .find((button) => button.textContent.includes('Terminer'));
    assert.ok(finish, 'Terminer reste accessible dans le panel');
    await act(async () => { finish.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
    assert.ok(view.container.querySelector('.character-sheet-panel-header .character-edit-button'));
    assert.equal(view.container.querySelector('.modal-backdrop'), null);
    await view.unmount();
  }
});

test('les libellés de mode sont retirés et Éditer est placé dans le header des deux fiches', async () => {
  const legacy = {
    id: 'legacy-labels', name: 'Ancien', class: 'Rôdeur', level: 7, player: 'Armand', avatar: '/avatars/lyra.svg',
    color: '#d7b46a', hp: 20, maxHp: 30, status: 'Prêt', stats: { FOR: 14 },
  };
  for (const character of [makeCharacter(false), legacy]) {
    const view = await render(modal(character));
    const edit = view.container.querySelector('.modal-header .character-edit-button');
    assert.ok(edit);
    assert.ok(edit.textContent.includes('Éditer'));
    assert.equal(view.container.querySelector('.modal-footer .character-edit-button'), null);
    assert.equal(view.container.querySelector('.character-mode-badge'), null, 'badge Lecture/Édition retiré');
    assert.equal(view.container.querySelector('.sheet-hero').textContent.includes('Prêt'), false, 'tag de statut retiré');
    for (const label of ['MODE LECTURE', 'MODE ÉDITION', 'Ressources : − / +', 'PV : − / +', 'Les ressources peuvent être modifiées', 'Les PV peuvent être modifiés', 'Enregistrez pour confirmer']) {
      assert.equal(view.container.textContent.includes(label), false, label);
    }
    await startEdit(view);
    assert.equal(view.container.querySelector('.character-edit-button'), null);
    assert.equal(view.container.textContent.includes('MODE ÉDITION'), false);
    assert.equal(view.container.textContent.includes('Enregistrez pour confirmer'), false);
    await view.unmount();
  }
});

test('le bouton de suppression de fiche est réservé au MJ et n’apparaît qu’en lecture', async () => {
  // Sans canDelete : pas de corbeille, même pour quelqu’un qui peut éditer.
  const withoutDelete = await render(modal(makeCharacter(false)));
  assert.equal(withoutDelete.container.querySelector('.modal-header .icon-button.danger'), null);
  await withoutDelete.unmount();

  // MJ : la corbeille apparaît dans le header en lecture et déclenche onDelete.
  const deleted = [];
  const view = await render(modal(makeCharacter(false), { canDelete: true, onDelete: () => deleted.push('lyra-dynamic') }));
  const button = view.container.querySelector('.modal-header .icon-button.danger');
  assert.ok(button, 'le bouton Supprimer doit être visible dans le header pour le MJ');
  assert.equal(button.getAttribute('aria-label'), 'Supprimer le personnage');
  await act(async () => { button.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  assert.deepEqual(deleted, ['lyra-dynamic']);

  // En mode édition, la corbeille est retirée, comme le bouton Éditer.
  await startEdit(view);
  assert.equal(view.container.querySelector('.modal-header .icon-button.danger'), null);
  await view.unmount();
});

test('les modifications en édition sont enregistrées automatiquement et « Terminer » revient en lecture', async () => {
  const saves = [];
  const view = await render(modal(makeCharacter(false), { onSave: async (patch) => { saves.push(patch); } }));
  await startEdit(view);
  const dex = view.container.querySelector('select[aria-label="DEX (Dextérité)"]');
  assert.equal(dex.disabled, false);
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(dex, '3');
    dex.dispatchEvent(new window.Event('change', { bubbles: true }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(dex.value, '3');
  // Contrôle discret (select) : enregistré aussitôt, sans bouton « Enregistrer ».
  assert.equal(saves.length, 1);
  assert.equal(saves[0].values.dex, 12);
  assert.equal([...view.container.querySelectorAll('.modal-footer button')].some((button) => button.textContent.includes('Enregistrer')), false);
  const finish = [...view.container.querySelectorAll('.modal-footer button')].find((button) => button.textContent.includes('Terminer'));
  assert.ok(finish, 'bouton Terminer présent à la place d’Enregistrer/Annuler');
  await act(async () => { finish.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  assert.equal(dex.disabled, true, 'retour en lecture');
  assert.ok(view.container.querySelector('.modal-header .character-edit-button'));
  assert.equal(saves.length, 1, 'aucun envoi supplémentaire sans nouvelle modification');
  await view.unmount();
});

test('l’administrateur associe un joueur via le bouton du header et sa modale', async () => {
  const assignments = [];
  const character = { ...makeCharacter(false), ownerId: null, player: 'Non associé' };
  const users = [{ id: 'user-2', login: 'bob', displayName: 'Bob', role: 'user', campaignIds: ['aldor'], createdAt: '' }];
  const view = await render(modal(character, {
    canAssign: true,
    assignableUsers: users,
    onAssignOwner: async (ownerId) => { assignments.push(ownerId); },
  }));
  // Plus de sélecteur dans le corps : un bouton dans le header, à côté d'Éditer.
  assert.equal(view.container.querySelector('.character-owner-select'), null);
  const button = view.container.querySelector('.modal-header .character-owner-button');
  assert.ok(button, 'bouton Associer présent dans le header');
  assert.ok(button.textContent.includes('Associer'));
  assert.ok(view.container.querySelector('.modal-header .character-edit-button'), 'à côté du bouton Éditer');
  await act(async () => { button.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  const picker = view.container.querySelector('.owner-picker-modal');
  assert.ok(picker, 'modale d’association ouverte');
  const select = picker.querySelector('.character-owner-select');
  assert.deepEqual([...select.options].map((option) => option.value), ['', 'user-2']);
  assert.equal(view.container.textContent.includes('Tous les membres de la campagne, connectés ou non.'), false);
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(select, 'user-2');
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
    await Promise.resolve(); await Promise.resolve();
  });
  assert.deepEqual(assignments, ['user-2']);
  assert.equal(view.container.querySelector('.owner-picker-modal'), null, 'modale refermée après l’association');
  // Échap ferme la modale sans fermer la fiche.
  await act(async () => { button.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  assert.ok(view.container.querySelector('.owner-picker-modal'));
  await act(async () => {
    document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  assert.equal(view.container.querySelector('.owner-picker-modal'), null, 'modale fermée par Échap');
  assert.ok(view.container.querySelector('.dynamic-character-sheet'), 'la fiche reste ouverte');
  await view.unmount();

  // Sans le droit d'association, pas de bouton.
  const readOnly = await render(modal(makeCharacter(true), { canEdit: false }));
  assert.equal(readOnly.container.querySelector('.character-owner-button'), null);
  await readOnly.unmount();
});

test('le renderer affiche les dés, les calculs et respecte la projection joueur', async () => {
  const view = await render(modal(makeCharacter(false)));
  const documentFragment = view.container;
  const dex = documentFragment.querySelector('select[aria-label="DEX (Dextérité)"]');
  assert.ok(dex);
  assert.deepEqual([...dex.options].map((option) => option.textContent), ['d6', 'd8', 'd10', 'd12']);
  assert.equal(dex.value, '1', 'd8 est sélectionnée par défaut');
  assert.equal(dex.disabled, true, 'les attributs sont figés en mode lecture');
  assert.equal(documentFragment.querySelector('output[aria-label="Points de Vie (PV) actuels"]').textContent.replace(/\s+/g, ' ').trim(), '45 / 45');
  assert.equal(documentFragment.querySelector('output[aria-label="Seuil de Crise (PV max / 2)"]').textContent, '22');
  // Jauges colorées : couleurs explicites de l'exemple (PV rouge, PM bleu, PI jaune).
  const trackColors = [...documentFragment.querySelectorAll('.dynamic-resource-track span')].map((span) => span.style.background);
  const normalizedColor = (color) => {
    const probe = document.createElement('span');
    probe.style.background = color;
    return probe.style.background;
  };
  assert.equal(trackColors.length, 3, 'fabula sans maximum n’a pas de jauge');
  assert.equal(trackColors[0], normalizedColor('#d47b6d'), 'PV : rouge du template');
  assert.equal(trackColors[1], normalizedColor('#5b8dd9'), 'PM : bleu du template');
  assert.equal(trackColors[2], normalizedColor('#d7b46a'), 'PI : jaune du template');
  assert.ok(documentFragment.textContent.includes('Initiative'));
  // Les notes MJ sont dans l'onglet « Background ».
  await openTab(view, 'Background');
  const gmNotes = documentFragment.querySelector('textarea[aria-label="Notes du MJ"]');
  assert.ok(gmNotes);
  assert.equal(gmNotes.value, 'Secret du MJ');
  assert.equal(gmNotes.dataset.richText, 'crepe', 'les longtext utilisent le composant rich text');
  assert.equal(gmNotes.disabled, true, 'le rich text est en lecture seule hors édition');

  const playerMarkup = renderToStaticMarkup(modal(makeCharacter(true)));
  assert.equal(playerMarkup.includes('Secret du MJ'), false);
  assert.equal(playerMarkup.includes('Notes du MJ'), false);
  assert.ok(playerMarkup.includes('d12'));
  await view.unmount();
});

test('les compétences affichent nom et niveau même repliées et déplient le rich text', async () => {
  const character = makeCharacter(false);
  character.values.competences = [
    { competence_nom: 'Magie arcanique', competence_niveau: 2, competence_detail: 'Premier détail' },
    { competence_nom: 'Survie', competence_niveau: 3, competence_detail: 'Second détail' },
  ];
  const view = await render(modal(character));
  // Les compétences sont dans l'onglet « Capacité ».
  await openTab(view, 'Capacité');
  const toggles = view.container.querySelectorAll('.dynamic-table-detail-button');
  const details = view.container.querySelectorAll('.dynamic-table-detail-row');
  assert.equal(toggles.length, 2, 'seules les lignes avec détail ont un bouton');
  assert.equal(details.length, 2);
  assert.equal(toggles[0].getAttribute('aria-expanded'), 'false');
  assert.equal(toggles[0].getAttribute('aria-controls'), details[0].id);
  assert.equal(details[0].hidden, true, 'le détail est replié par défaut');
  assert.equal(details[1].hidden, true);
  assert.equal(details[0].querySelector('textarea'), null, 'aucun éditeur riche n’est monté dans une ligne repliée');
  assert.equal(view.container.querySelector('input[aria-label="Nom, ligne 1"]').value, 'Magie arcanique');
  assert.equal(view.container.querySelector('input[aria-label="Niveau, ligne 1"]').value, '2', 'le niveau reste visible même replié');
  assert.equal(view.container.querySelector('input[aria-label="Niveau, ligne 2"]').value, '3');

  await act(async () => { toggles[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  assert.equal(toggles[0].getAttribute('aria-expanded'), 'true');
  assert.equal(details[0].hidden, false);
  const detailInput = details[0].querySelector('textarea[aria-label="Détail de la compétence, détail ligne 1"]');
  assert.equal(detailInput.value, 'Premier détail');
  assert.equal(detailInput.dataset.richText, 'crepe');
  assert.equal(detailInput.disabled, true);
  assert.equal(details[0].querySelector('.dynamic-table-detail-field-number'), null, 'le niveau n’est plus dans la zone de détail');
  assert.equal(details[1].hidden, true, 'les autres lignes restent repliées');
  assert.equal(details[1].querySelector('textarea'), null);

  await act(async () => { toggles[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  assert.equal(toggles[0].getAttribute('aria-expanded'), 'false');
  assert.equal(details[0].hidden, true);
  assert.equal(details[0].querySelector('textarea'), null, 'replier démonte l’éditeur sans perdre le brouillon');
  await view.unmount();
});

test('un niveau modifié et un détail rich text replié sont sauvegardés', async () => {
  const character = makeCharacter(false);
  character.values.competences = [
    { competence_nom: 'Magie arcanique', competence_niveau: 4, competence_detail: 'Description initiale' },
  ];
  const saves = [];
  const view = await render(modal(character, { onSave: async (patch) => { saves.push(patch); } }));
  await openTab(view, 'Capacité');
  await startEdit(view);
  const expand = view.container.querySelector('button[aria-label="Déplier le détail, ligne 1"]');
  await act(async () => { expand.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  const detailInput = view.container.querySelector('textarea[aria-label="Détail de la compétence, détail ligne 1"]');
  assert.ok(detailInput);
  assert.equal(detailInput.dataset.richText, 'crepe');
  assert.equal(detailInput.disabled, false);
  const niveauInput = view.container.querySelector('input[aria-label="Niveau, ligne 1"]');
  assert.equal(niveauInput.type, 'number');
  assert.equal(niveauInput.value, '4');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(niveauInput, '7');
    niveauInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    niveauInput.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  assert.equal(niveauInput.value, '7');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(detailInput, '**Description mise à jour**');
    detailInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    detailInput.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  const collapse = view.container.querySelector('button[aria-label="Replier le détail, ligne 1"]');
  await act(async () => { collapse.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  assert.equal(view.container.querySelector('.dynamic-table-detail-row').hidden, true);
  assert.equal(view.container.querySelector('.dynamic-table-detail-row textarea'), null);

  // « Terminer » déclenche l'envoi immédiat des saisies en attente (debounce).
  const finish = [...view.container.querySelectorAll('.modal-footer button')].find((button) => button.textContent.includes('Terminer'));
  await act(async () => {
    finish.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(saves.length, 1);
  assert.deepEqual(saves[0].values.competences, [
    { competence_nom: 'Magie arcanique', competence_niveau: 7, competence_detail: '**Description mise à jour**' },
  ]);
  await view.unmount();
});

test('la sélection d12 alimente le jet et la sauvegarde typée', async () => {
  const rolls = [];
  const saves = [];
  let closeCalls = 0;
  const view = await render(modal(makeCharacter(false), {
    onRoll: (formula) => rolls.push(formula),
    onSave: async (patch) => { saves.push(patch); },
    onClose: () => { closeCalls += 1; },
  }));
  await startEdit(view);
  const dex = view.container.querySelector('select[aria-label="DEX (Dextérité)"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(dex, '3');
    dex.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  assert.equal(dex.value, '3');
  const action = [...view.container.querySelectorAll('button')].find((button) => button.textContent.includes('Initiative'));
  await act(async () => { action.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  assert.deepEqual(rolls, ['1d12 + 1d8 + 0 + 0']);
  // Le select a été enregistré aussitôt ; « Terminer » quitte l'édition sans nouvel envoi.
  assert.equal(saves.length, 1);
  assert.equal(saves[0].values.dex, 12);
  assert.equal(typeof saves[0].values.dex, 'number');
  const finish = [...view.container.querySelectorAll('.modal-footer button')].find((button) => button.textContent.includes('Terminer'));
  await act(async () => { finish.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  assert.equal(closeCalls, 0, 'la fiche reste ouverte et revient en lecture');
  assert.ok(view.container.querySelector('.modal-header .character-edit-button'));
  assert.equal(saves.length, 1);
  await view.unmount();
});

test('une erreur de sauvegarde automatique reste visible sans fermer la fiche', async () => {
  let closeCalls = 0;
  const view = await render(modal(makeCharacter(false), {
    onSave: async () => { throw new Error('API indisponible'); },
    onClose: () => { closeCalls += 1; },
  }));
  await startEdit(view);
  const dex = view.container.querySelector('select[aria-label="DEX (Dextérité)"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(dex, '3');
    dex.dispatchEvent(new window.Event('change', { bubbles: true }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(closeCalls, 0);
  assert.equal(view.container.querySelector('[role="alert"]').textContent, 'API indisponible');
  assert.ok(view.container.querySelector('.dynamic-character-sheet'), 'la fiche reste ouverte');
  await view.unmount();
});

test('les PV historiques sont modifiables avec − / + en lecture', async () => {
  const saves = [];
  const legacy = {
    id: 'legacy-resource', name: 'Ancien', class: 'Rôdeur', level: 7, player: 'Armand', avatar: '/avatars/lyra.svg',
    color: '#d7b46a', hp: 20, maxHp: 30, status: 'Prêt', stats: { FOR: 14 },
  };
  const view = await render(modal(legacy, { onSave: async (patch) => { saves.push(patch); } }));
  const minus = view.container.querySelector('button[aria-label="Points de vie moins 1"]');
  await act(async () => {
    minus.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve();
  });
  assert.deepEqual(saves, [{ hp: 19 }]);
  assert.equal(view.container.querySelector('output[aria-label="Points de vie actuels"]').textContent.replace(/\s+/g, ' ').trim(), '19 / 30');
  assert.equal(view.container.querySelector('.stats-grid input').disabled, true);
  await view.unmount();
});

test('la fiche historique enregistre automatiquement les saisies en édition', async () => {
  const saves = [];
  const legacy = {
    id: 'legacy-autosave', name: 'Ancien', class: 'Rôdeur', level: 7, player: 'Armand', avatar: '/avatars/lyra.svg',
    color: '#d7b46a', hp: 20, maxHp: 30, status: 'Prêt', stats: { FOR: 14 },
  };
  const view = await render(modal(legacy, { onSave: async (patch) => { saves.push(patch); } }));
  await startEdit(view);
  const hpInput = view.container.querySelector('.hp-edit input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(hpInput, '15');
    hpInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    hpInput.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  const statusInput = view.container.querySelector('.sheet-status-field input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(statusInput, 'Blessé');
    statusInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    statusInput.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  assert.equal(saves.length, 0, 'debounce : rien n’est envoyé pendant la frappe');
  const finish = [...view.container.querySelectorAll('.modal-footer button')].find((button) => button.textContent.includes('Terminer'));
  assert.ok(finish, 'bouton Terminer présent à la place d’Enregistrer/Annuler');
  await act(async () => {
    finish.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(saves.length, 1, 'les deux saisies partent en un seul patch groupé');
  assert.deepEqual(saves[0], { hp: 15, status: 'Blessé' });
  assert.ok(view.container.querySelector('button[aria-label="Points de vie moins 1"]'), 'retour en lecture');
  await view.unmount();
});

test('le détachement est visible en lecture et masqué pendant une édition', async () => {
  const view = await render(modal(makeCharacter(false), { roomId: 'aldor' }));
  const link = view.container.querySelector('.character-popout-link');
  assert.ok(link);
  assert.equal(link.getAttribute('href'), '/campaign/aldor/characters/lyra-dynamic');
  await startEdit(view);
  assert.equal(view.container.querySelector('.character-popout-link'), null);
  await view.unmount();

  const legacy = {
    id: 'legacy-popout', name: 'Ancien', class: 'Rôdeur', level: 7, player: 'Armand', avatar: '/avatars/lyra.svg',
    color: '#d7b46a', hp: 20, maxHp: 30, status: 'Prêt', stats: { FOR: 14 },
  };
  const markup = renderToStaticMarkup(modal(legacy, { roomId: 'aldor' }));
  assert.ok(markup.includes('href="/campaign/aldor/characters/legacy-popout"'));
  assert.ok(markup.includes('Détacher'));
});

test('les personnages historiques conservent leur ancienne fiche', () => {
  const legacy = {
    id: 'legacy', name: 'Ancien', class: 'Rôdeur', level: 7, player: 'Armand', avatar: '/avatars/lyra.svg',
    color: '#d7b46a', hp: 20, maxHp: 30, status: 'Prêt', stats: { FOR: 14, DEX: 18 },
  };
  const markup = renderToStaticMarkup(modal(legacy));
  assert.ok(markup.includes('stats-grid'));
  assert.ok(markup.includes('Jet de sauvegarde'));
  assert.ok(markup.includes('FOR'));
  assert.equal(markup.includes('FEUILLE DE PERSONNAGE DYNAMIQUE'), false);
});

test('le nom ne figure que dans le header, éditable à cet endroit', async () => {
  const saves = [];
  const view = await render(modal(makeCharacter(false), { onSave: async (patch) => { saves.push(patch); } }));
  // Lecture : le nom est le titre de la popup, sans champ dans la grille ni dans le hero.
  assert.equal(view.container.querySelector('.modal-header h2').textContent, 'Lyra');
  assert.equal(view.container.querySelectorAll('input[aria-label="Nom du personnage"]').length, 0);
  assert.equal(view.container.querySelector('.dynamic-sheet-hero h3'), null, 'pas de nom dupliqué dans le hero');
  assert.equal(view.container.textContent.includes('FEUILLE DE PERSONNAGE DYNAMIQUE'), false, 'libellé retiré');
  // Édition : un unique champ nom, placé dans le header.
  await startEdit(view);
  const nameInputs = view.container.querySelectorAll('input[aria-label="Nom du personnage"]');
  assert.equal(nameInputs.length, 1);
  assert.ok(view.container.querySelector('.modal-header input[aria-label="Nom du personnage"]'), 'champ dans le header');
  assert.equal(view.container.querySelector('.dynamic-section-grid input[aria-label="Nom du personnage"]'), null, 'champ retiré de la grille');
  const input = nameInputs[0];
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, 'Lyra la Brave');
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  // Saisie texte : debounce, puis envoi immédiat au clic sur « Terminer ».
  assert.equal(saves.length, 0);
  const finish = [...view.container.querySelectorAll('.modal-footer button')].find((button) => button.textContent.includes('Terminer'));
  await act(async () => {
    finish.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(saves.length, 1);
  assert.equal(saves[0].values.name, 'Lyra la Brave');
  await view.unmount();
});

test('la saisie texte part automatiquement après une pause, groupée en un seul envoi', async () => {
  const saves = [];
  const view = await render(modal(makeCharacter(false), { onSave: async (patch) => { saves.push(patch); } }));
  await startEdit(view);
  const input = view.container.querySelector('input[aria-label="Nom du personnage"]');
  for (const value of ['L', 'Ly', 'Lyr']) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
      input.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
  }
  assert.equal(saves.length, 0, 'aucun envoi pendant la frappe (debounce)');
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1300)); });
  assert.equal(saves.length, 1, 'un seul envoi groupé après la pause');
  assert.equal(saves[0].values.name, 'Lyr');
  await view.unmount();
});

test('une valeur invalide n’est pas enregistrée mais ne bloque pas les autres champs', async () => {
  const saves = [];
  const view = await render(modal(makeCharacter(false), { onSave: async (patch) => { saves.push(patch); } }));
  await startEdit(view);
  const nameInput = view.container.querySelector('input[aria-label="Nom du personnage"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(nameInput, '');
    nameInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    nameInput.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  // Le select part aussitôt avec le nom vide encore en attente : seul le champ valide est envoyé.
  const dex = view.container.querySelector('select[aria-label="DEX (Dextérité)"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(dex, '3');
    dex.dispatchEvent(new window.Event('change', { bubbles: true }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(saves.length, 1);
  assert.deepEqual(Object.keys(saves[0].values), ['dex'], 'le nom requis vide n’est pas envoyé');
  assert.equal(saves[0].values.dex, 12);
  assert.ok(view.container.querySelector('[role="alert"]').textContent.includes('ce champ est requis'), 'erreur de validation affichée');
  // Corriger le champ permet de l'enregistrer au tour suivant.
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(nameInput, 'Lyra');
    nameInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    nameInput.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  const finish = [...view.container.querySelectorAll('.modal-footer button')].find((button) => button.textContent.includes('Terminer'));
  await act(async () => {
    finish.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(saves.length, 2);
  assert.equal(saves[1].values.name, 'Lyra');
  await view.unmount();
});

test('une saisie plus récente n’est pas écrasée par l’acquittement d’un envoi en cours', async () => {
  const saves = [];
  let resolveFirst;
  const firstSave = new Promise((resolve) => { resolveFirst = resolve; });
  let call = 0;
  const view = await render(modal(makeCharacter(false), {
    onSave: (patch) => { saves.push(patch); call += 1; return call === 1 ? firstSave : Promise.resolve(); },
  }));
  await startEdit(view);
  const nameInput = view.container.querySelector('input[aria-label="Nom du personnage"]');
  const type = async (value) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(nameInput, value);
      nameInput.dispatchEvent(new window.Event('input', { bubbles: true }));
      nameInput.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
  };
  await type('L');
  // Un select déclenche l'envoi immédiat du lot (nom + dex), qui reste en vol.
  const dex = view.container.querySelector('select[aria-label="DEX (Dextérité)"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(dex, '3');
    dex.dispatchEvent(new window.Event('change', { bubbles: true }));
    await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(saves.length, 1);
  assert.equal(saves[0].values.name, 'L');
  // Nouvelle frappe pendant que le premier envoi est en vol.
  await type('Ly');
  await act(async () => { resolveFirst(); await firstSave; await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  assert.equal(nameInput.value, 'Ly', 'la saisie en cours n’est pas écrasée par l’envoi précédent');
  const finish = [...view.container.querySelectorAll('.modal-footer button')].find((button) => button.textContent.includes('Terminer'));
  await act(async () => {
    finish.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(saves.length, 2);
  assert.equal(saves[1].values.name, 'Ly');
  await view.unmount();
});

test('les ressources ont des boutons −5 / +5 en plus de − / +', async () => {
  const saves = [];
  const view = await render(modal(makeCharacter(false), { onSave: async (patch) => { saves.push(patch); } }));
  const plus5 = view.container.querySelector('button[aria-label="Points Fabula plus 5"]');
  assert.ok(plus5, 'bouton +5 présent');
  await act(async () => {
    plus5.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(saves.length, 1);
  assert.equal(saves[0].values.fabula.current, 5);
  const minus5 = view.container.querySelector('button[aria-label="Points Fabula moins 5"]');
  await act(async () => {
    minus5.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(saves.length, 2);
  assert.equal(saves[1].values.fabula.current, 0);
  // Au maximum, +5 comme + sont désactivés.
  assert.equal(view.container.querySelector('button[aria-label="Points de Vie (PV) plus 5"]').disabled, true);
  assert.equal(view.container.querySelector('button[aria-label="Points de Vie (PV) plus 1"]').disabled, true);
  await view.unmount();
});

test('la barre de résumé liste les ressources sans les dupliquer dans les sections', () => {
  const markup = renderToStaticMarkup(modal(makeCharacter(false)));
  assert.ok(markup.includes('dynamic-summary-resources'), 'barre de résumé présente');
  for (const label of ['Points de Vie (PV)', 'Points de Magie (PM)', 'Inventaire (PI)', 'Points Fabula']) {
    assert.ok(markup.includes(label), label);
  }
  // Chaque ressource n'apparaît qu'une fois : dans la barre, pas dans la grille.
  assert.equal(markup.split('aria-label="Points de Vie (PV) plus 1"').length - 1, 1, 'un seul bouton +1 pour les PV');
  assert.equal(markup.split('aria-label="Points Fabula actuels"').length - 1, 1, 'un seul afficheur de Points Fabula');
  assert.equal(markup.includes('>Ressources</h3>'), false, 'section Ressources vidée donc masquée');
  const playerMarkup = renderToStaticMarkup(modal(makeCharacter(true), { canEdit: false }));
  assert.ok(playerMarkup.includes('dynamic-summary-resources'), 'barre visible aussi pour les joueurs');
  assert.equal(playerMarkup.includes('Points Fabula plus 1'), false, 'pas de boutons pour un non-associé');
});

test('avatar : zone de dépôt visible selon les droits', () => {
  const editable = renderToStaticMarkup(modal(makeCharacter(false)));
  assert.ok(editable.includes('dynamic-avatar-editable'), 'zone éditable pour le propriétaire');
  assert.ok(editable.includes('Déposer une image'));
  assert.ok(editable.includes('type="file"'));
  const readOnly = renderToStaticMarkup(modal(makeCharacter(true), { canEdit: false }));
  assert.equal(readOnly.includes('dynamic-avatar-editable'), false, 'pas de zone éditable pour un non-associé');
  assert.equal(readOnly.includes('Déposer une image'), false);
});

test('ressource sans maximum : score seul sans jauge et +5 sans plafond', async () => {
  const tokenSchema = sheetModel.validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'tokens', name: 'Jetons',
    summary: { resources: ['jetons'] },
    sections: [{ id: 'main', title: 'Principal', elements: [
      { id: 'jetons', label: 'Jetons', type: 'resource' },
    ] }],
  });
  const projected = sheetModel.projectSheetData(tokenSchema, sheetModel.createInitialValues(tokenSchema), true);
  const character = {
    id: 'token-1', name: 'Tok', class: 'Test', level: 0, player: 'Armand',
    avatar: '/avatars/lyra.svg', color: '#d7b46a', hp: 0, maxHp: 0, status: 'Prêt', stats: {},
    templateId: 't', templateName: 'Jetons', sheet: projected.schema, values: projected.values,
  };
  const saves = [];
  const view = await render(modal(character, { onSave: async (patch) => { saves.push(patch); } }));
  const score = () => view.container.querySelector('output[aria-label="Jetons actuels"]').textContent.replace(/\s+/g, ' ').trim();
  assert.equal(score(), '0', 'score seul, sans « / max »');
  assert.equal(view.container.querySelector('.dynamic-resource-track'), null, 'pas de jauge');
  assert.equal(view.container.querySelector('button[aria-label="Jetons moins 1"]').disabled, true, 'minimum atteint');
  const plus5 = view.container.querySelector('button[aria-label="Jetons plus 5"]');
  assert.equal(plus5.disabled, false, '+5 sans plafond');
  await act(async () => {
    plus5.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve();
  });
  assert.equal(saves.length, 1);
  assert.equal(saves[0].values.jetons.current, 5);
  assert.equal(score(), '5');
  assert.equal(view.container.querySelector('button[aria-label="Jetons moins 1"]').disabled, false);
  await view.unmount();
});

test('les états s’appliquent via une modale et se retirent par la croix du tag', async () => {
  const saves = [];
  const base = makeCharacter(false);
  const character = { ...base, values: { ...base.values, dex: 12 } };
  const view = await render(modal(character, { onSave: async (patch) => { saves.push(patch); } }));
  const defense = () => view.container.querySelector('output[aria-label="Défense"]').textContent;
  assert.equal(defense(), '12', 'Défense = dex 12 + bonus_def 0');
  assert.equal(view.container.querySelector('.dynamic-state-tag'), null, 'aucun état actif au départ');

  // Bouton « Ajouter un état » dans le header, à côté d'Éditer → modale de choix.
  const applyButton = view.container.querySelector('.modal-header .character-state-apply-button');
  assert.ok(applyButton, 'bouton Ajouter un état présent dans le header');
  assert.ok(applyButton.textContent.includes('Ajouter un état'));
  assert.ok(view.container.querySelector('.modal-header .character-edit-button'), 'à côté du bouton Éditer');
  await act(async () => { applyButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  const picker = view.container.querySelector('.state-picker-modal');
  assert.ok(picker, 'modale de choix ouverte');
  const options = [...picker.querySelectorAll('.state-picker-option')];
  assert.equal(options.length, 6, 'les six états du template Fabula sont proposés');
  const ralentiOption = options.find((option) => option.textContent.includes('Ralenti'));
  await act(async () => {
    ralentiOption.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve();
  });
  assert.deepEqual(saves, [{ states: ['ralenti'] }], 'application enregistrée aussitôt en lecture');
  assert.equal(view.container.querySelector('.state-picker-modal'), null, 'modale refermée après le choix');
  const tag = view.container.querySelector('.dynamic-state-tag');
  assert.ok(tag, 'tag de l’état appliqué en haut de la fiche');
  assert.ok(tag.textContent.includes('Ralenti'));
  assert.equal(defense(), '10', 'Ralenti retire 2 à la Dextérité résolue');

  // Retrait par la petite croix du tag.
  const remove = tag.querySelector('.dynamic-state-tag-remove');
  assert.ok(remove, 'croix de retrait sur le tag');
  await act(async () => {
    remove.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve(); await Promise.resolve();
  });
  assert.deepEqual(saves[1], { states: [] }, 'retrait enregistré');
  assert.equal(view.container.querySelector('.dynamic-state-tag'), null, 'tag retiré');
  assert.equal(defense(), '12');
  await view.unmount();
});

test('un état actif apparaît en tag et alimente les jets ; la modale ignore les états déjà actifs', async () => {
  const rolls = [];
  const base = makeCharacter(false);
  const character = { ...base, values: { ...base.values, dex: 12 }, states: ['ralenti'] };
  const view = await render(modal(character, { onRoll: (formula) => { rolls.push(formula); } }));
  const tag = view.container.querySelector('.dynamic-state-tag');
  assert.ok(tag.textContent.includes('Ralenti'), 'tag visible depuis les états du personnage');
  assert.equal(view.container.querySelector('output[aria-label="Défense"]').textContent, '10');
  const rollButton = [...view.container.querySelectorAll('.dynamic-actions button')].find((button) => button.textContent.includes('Initiative'));
  await act(async () => { rollButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  assert.deepEqual(rolls, ['1d10 + 1d8 + 0 + 0'], 'jet résolu avec le modificateur d’état');

  // La modale ne propose pas les états déjà actifs, et Échap la ferme sans fermer la fiche.
  const applyButton = view.container.querySelector('.modal-header .character-state-apply-button');
  await act(async () => { applyButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  const options = [...view.container.querySelectorAll('.state-picker-option')];
  assert.equal(options.length, 5, 'Ralenti déjà actif n’est pas proposé');
  assert.equal(options.some((option) => option.textContent.includes('Ralenti')), false);
  await act(async () => {
    document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  assert.equal(view.container.querySelector('.state-picker-modal'), null, 'modale fermée par Échap');
  assert.ok(view.container.querySelector('.dynamic-character-sheet'), 'la fiche reste ouverte');
  await view.unmount();
});

test('une armure équipée remplace les défenses affichées et alimente le jet d’initiative', async () => {
  const rolls = [];
  const base = makeCharacter(false);
  const character = { ...base, values: {
    ...base.values,
    dex: 10, intu: 8, pui: 12, vol: 6, bonus_def: 2, bonus_defm: 1, init_mod: 1,
    armures: [{ armure_type: 'Armure lourde', armure_def_attr: 'pui', armure_def_bonus: 3, armure_defm_attr: 'vol', armure_defm_bonus: 2, armure_equipee: true, armure_init_malus: -2 }],
  } };
  const view = await render(modal(character, { onRoll: (formula) => { rolls.push(formula); } }));
  assert.equal(view.container.querySelector('output[aria-label="Défense"]').textContent, '17', 'max du d12 de PUI (12) + bonus armure 3 + bonus fiche 2');
  assert.equal(view.container.querySelector('output[aria-label="Défense magique"]').textContent, '9', 'max du d6 de VOL (6) + bonus armure 2 + bonus fiche 1');
  assert.equal(view.container.querySelector('output[aria-label="Malus d\'initiative (armure équipée)"]').textContent, '-2');
  const initiative = [...view.container.querySelectorAll('.dynamic-actions button')].find((button) => button.textContent.includes('Initiative'));
  await act(async () => { initiative.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  assert.deepEqual(rolls, ['1d10 + 1d8 + 1 - 2'], 'DEX + INT + mod personnage + malus armure');
  await view.unmount();
});

test('sans armure cochée, les défenses reviennent aux attributs de base', async () => {
  const base = makeCharacter(false);
  const character = { ...base, values: {
    ...base.values,
    dex: 10, pui: 12, bonus_def: 2,
    armures: [{ armure_type: 'Armure lourde', armure_def_attr: 'pui', armure_def_bonus: 3, armure_defm_attr: 'vol', armure_defm_bonus: 2, armure_equipee: false, armure_init_malus: -2 }],
  } };
  const view = await render(modal(character));
  assert.equal(view.container.querySelector('output[aria-label="Défense"]').textContent, '12', 'DEX 10 + bonus fiche 2, armure non cochée ignorée');
  assert.equal(view.container.querySelector('output[aria-label="Malus d\'initiative (armure équipée)"]').textContent, '0');
  await view.unmount();
});

test('les états sont en lecture seule pour un non-associé', async () => {
  const base = makeCharacter(true);
  const view = await render(modal({ ...base, states: ['ralenti'] }, { canEdit: false }));
  const tag = view.container.querySelector('.dynamic-state-tag');
  assert.ok(tag, 'le tag de l’état reste visible');
  assert.equal(tag.querySelector('.dynamic-state-tag-remove'), null, 'pas de croix de retrait');
  assert.equal(view.container.querySelector('.character-state-apply-button'), null, 'pas de bouton d’ajout');
  await view.unmount();
});

test('une action paramétrée ouvre une modale puis lance le jet résolu', async () => {
  const rolls = [];
  const base = makeCharacter(false);
  const character = { ...base, values: { ...base.values, dex: 12 } };
  const view = await render(modal(character, { onRoll: (formula) => { rolls.push(formula); } }));
  const actionButton = [...view.container.querySelectorAll('.dynamic-actions button')].find((button) => button.textContent.includes("Test d'attribut"));
  assert.ok(actionButton, "bouton Test d'attribut présent");
  await act(async () => { actionButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  const paramsModal = view.container.querySelector('.action-params-modal');
  assert.ok(paramsModal, 'la modale de paramètres s’ouvre');
  const selects = paramsModal.querySelectorAll('select');
  assert.equal(selects.length, 2, 'deux sélecteurs d’attribut');
  // Attribut 2 : INT (index 1) ; Attribut 1 reste DEX (défaut, dex = 12).
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(selects[1], '1');
    selects[1].dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  const bonus = paramsModal.querySelector('input[type="number"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(bonus, '5');
    bonus.dispatchEvent(new window.Event('input', { bubbles: true }));
    bonus.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  const launch = [...paramsModal.querySelectorAll('button')].find((button) => button.textContent.includes('Lancer le jet'));
  await act(async () => { launch.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  assert.deepEqual(rolls, ['1d12 + 1d8 + 5'], 'DéAttribut1 + DéAttribut2 + Bonus/Malus');
  assert.equal(view.container.querySelector('.action-params-modal'), null, 'modale refermée après le jet');
  await view.unmount();
});

test('Échap ferme la modale de paramètres sans fermer la fiche', async () => {
  const view = await render(modal(makeCharacter(false)));
  const actionButton = [...view.container.querySelectorAll('.dynamic-actions button')].find((button) => button.textContent.includes("Test d'attribut"));
  await act(async () => { actionButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
  assert.ok(view.container.querySelector('.action-params-modal'));
  await act(async () => {
    document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  assert.equal(view.container.querySelector('.action-params-modal'), null, 'modale de paramètres fermée');
  assert.ok(view.container.querySelector('.dynamic-character-sheet'), 'la fiche reste ouverte');
  await view.unmount();
});

test('les sections déclarent des onglets : barre sous le résumé et bascule des sections', async () => {
  const view = await render(modal(makeCharacter(false)));
  const tabs = [...view.container.querySelectorAll('[role="tab"]')];
  assert.deepEqual(tabs.map((tab) => tab.textContent), ['Principale', 'Capacité', 'Inventaire', 'Background']);
  assert.equal(tabs[0].getAttribute('aria-selected'), 'true', 'premier onglet actif par défaut');
  assert.equal(tabs[1].getAttribute('aria-selected'), 'false');
  // Le résumé des ressources reste au-dessus de la barre d'onglets.
  const summary = view.container.querySelector('.dynamic-summary-resources');
  const tabbar = view.container.querySelector('.dynamic-tabs');
  assert.ok(summary && tabbar);
  assert.ok(summary.compareDocumentPosition(tabbar) & window.Node.DOCUMENT_POSITION_FOLLOWING, 'résumé au-dessus des onglets');
  // Onglet Principale : attributs visibles, compétences absentes.
  assert.ok(view.container.querySelector('select[aria-label="DEX (Dextérité)"]'));
  assert.equal(view.container.querySelector('.dynamic-table-detail-button'), null);
  const panelTitles = () => [...view.container.querySelectorAll('[role="tabpanel"] .dynamic-sheet-section h3')].map((h) => h.textContent);
  assert.deepEqual(panelTitles(), ['Identité', 'Attributs (taille des dés)', 'Bonus (classes & équipement)', 'Défenses & initiative']);
  await openTab(view, 'Capacité');
  assert.equal(view.container.querySelector('select[aria-label="DEX (Dextérité)"]'), null, 'attributs masqués hors onglet actif');
  assert.deepEqual(panelTitles(), ['Classes', 'Compétences', 'Arcana et Sorts']);
  assert.equal([...view.container.querySelectorAll('[role="tab"]')][1].getAttribute('aria-selected'), 'true');
  await openTab(view, 'Inventaire');
  assert.deepEqual(panelTitles(), ['Armes', 'Armure', 'Inventaire']);
  await openTab(view, 'Background');
  const backgroundTitles = panelTitles();
  assert.equal(backgroundTitles.length, 3, 'Liens, Notes et section MJ pour l’admin');
  assert.ok(backgroundTitles[2].includes('Maître du jeu'));
  // Projection joueur : la section MJ disparaît, l'onglet reste avec Liens et Notes.
  const playerView = await render(modal(makeCharacter(true), { canEdit: false }));
  await openTab(playerView, 'Background');
  const playerTitles = [...playerView.container.querySelectorAll('[role="tabpanel"] .dynamic-sheet-section h3')].map((h) => h.textContent);
  assert.deepEqual(playerTitles, ['Liens', 'Notes']);
  await playerView.unmount();
  await view.unmount();
});

test('un template sans onglet conserve le rendu historique sans barre d’onglets', async () => {
  const plainSchema = sheetModel.validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'sans-onglets', name: 'Sans onglets',
    sections: [
      { id: 'main', title: 'Principal', elements: [{ id: 'name', label: 'Nom', type: 'text', default: 'Aventurier' }] },
      { id: 'extra', title: 'Extra', elements: [{ id: 'note', label: 'Note', type: 'text' }] },
    ],
  });
  const projected = sheetModel.projectSheetData(plainSchema, sheetModel.createInitialValues(plainSchema), true);
  const character = {
    id: 'plain-1', name: 'Plain', class: 'Test', level: 0, player: 'Armand',
    avatar: '/avatars/lyra.svg', color: '#d7b46a', hp: 0, maxHp: 0, status: 'Prêt', stats: {},
    templateId: 't', templateName: 'Sans onglets', sheet: projected.schema, values: projected.values,
  };
  const view = await render(modal(character));
  assert.equal(view.container.querySelector('.dynamic-tabs'), null, 'pas de barre d’onglets');
  const titles = [...view.container.querySelectorAll('.dynamic-sheet-section h3')].map((h) => h.textContent);
  assert.deepEqual(titles, ['Principal', 'Extra'], 'toutes les sections visibles comme avant');
  await view.unmount();
});

test('les actions de jet sont dans le hero, à droite de l’avatar et du récapitulatif', async () => {
  const view = await render(modal(makeCharacter(false)));
  const hero = view.container.querySelector('.dynamic-sheet-hero');
  const actions = hero.querySelector('.dynamic-actions');
  assert.ok(actions, 'actions dans le hero');
  assert.ok(actions.textContent.includes('Initiative'));
  assert.ok(actions.textContent.includes("Test d'attribut"));
  const avatar = hero.querySelector('.dynamic-avatar');
  assert.ok(avatar.compareDocumentPosition(actions) & window.Node.DOCUMENT_POSITION_FOLLOWING, 'actions après l’avatar');
  assert.equal(view.container.querySelector('.dynamic-character-sheet > .dynamic-actions'), null, 'ancienne barre d’actions sous le résumé supprimée');
  await view.unmount();
});
