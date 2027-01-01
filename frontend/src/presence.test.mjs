import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { createInitialValues, projectSheetData, validateSheetSchema } from '../../shared/characterSheet.js';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const { window } = dom;
for (const key of ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent']) {
  Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true });
}

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-presence-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
async function load(name, entry) {
  const outfile = path.join(cacheDirectory, `${name}.mjs`);
  await build({
    entryPoints: [fileURLToPath(new URL(entry, import.meta.url))],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
    // Les feuilles de style (dont celles de Crepe/Milkdown et leurs polices)
    // sont sans objet dans ces tests de rendu statique.
    loader: { '.css': 'empty' },
    // Vite injecte import.meta.env à la compilation ; esbuild ne le fait pas.
    define: { 'import.meta.env': '{}' },
  });
  return import(pathToFileURL(outfile).href);
}
const [presenceModel, { default: GameRail }, React, { renderToStaticMarkup }] = await Promise.all([
  load('presence', './presence.ts'),
  load('game-rail', './components/GameRail.tsx'),
  import('react'),
  import('react-dom/server'),
]);
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); window.close(); });

const player = (id, userId, name) => ({
  id, userId, name, role: 'Joueur', avatar: '/avatars/lyra.svg', color: '#7f9fb2',
  diceColor: '#7f9fb2', cursor: null, sceneId: 'main',
});
const firstTab = player('tab-1', 'user-1', 'Léa');
const secondTab = player('tab-2', 'user-1', 'Léa');
const bob = player('tab-3', 'user-2', 'Bob');
const presence = [firstTab, secondTab, bob];

const character = {
  id: 'lyra', name: 'Lyra', class: 'Rôdeur', level: 5, player: 'Léa', ownerId: 'user-1', canEdit: true,
  avatar: '/avatars/lyra.svg', color: '#d7b46a', hp: 20, maxHp: 30, status: 'Prêt', stats: {},
};
const room = {
  id: 'aldor', name: 'Aldor', sceneId: 'main', scene: 'Crypte', chapter: '', sceneVisibility: 'public', activeSceneId: 'main', scenes: [],
  revision: 1, createdAt: '', updatedAt: '', board: {}, elements: [], characters: [character], messages: [], rolls: [], notes: [],
  musicTracks: [], musicPlayback: { trackId: null, playing: false, startedAt: null, startedBy: null },
  isGm: false,
};
const user = { id: 'user-1', login: 'lea', displayName: 'Léa', role: 'user', campaignIds: ['aldor'], createdAt: '' };
const noop = () => undefined;
function rail(activePanel, openPanels, roomOverride = room, userOverride = user, extraProps = {}) {
  return React.createElement(GameRail, {
    room: roomOverride, user: userOverride, presence, self: secondTab, connected: true, unreadRolls: 0, unreadMessages: 0,
    activePanel, openPanels, onPanel: noop, onRoll: noop, onDiceColor: noop, onSendMessage: noop,
    onOpenCharacter: noop, onCreateCharacter: noop, onInvite: noop, onSaveNote: noop, onDeleteNote: noop,
    onJoinScene: noop, onCreateScene: noop, onEditScene: noop, onActivateScene: noop,
    onSceneSettings: noop, onSearch: noop, onExit: noop,
    musicVolume: 0.7, onMusicVolume: noop, audioBlocked: false, onEnableAudio: noop,
    onUploadMusic: async () => undefined, onPlayMusic: noop, onStopMusic: noop,
    onRenameMusic: async () => undefined, onDeleteMusic: noop,
    ...extraProps,
  });
}
const fragment = (element) => new JSDOM(renderToStaticMarkup(element)).window.document;

test('la présence du panel Paramètres est dédoublonnée par compte et privilégie soi', () => {
  const visible = presenceModel.deduplicatePresence(presence, secondTab);
  assert.deepEqual(visible.map((entry) => entry.id), ['tab-2', 'tab-3']);
  assert.equal(visible.length, 2);
  assert.equal(presenceModel.presenceAccountKey(firstTab), presenceModel.presenceAccountKey(secondTab));
  assert.notEqual(presenceModel.presenceAccountKey(firstTab), presenceModel.presenceAccountKey(bob));
  // Les outils sans compte ne sont pas fusionnés arbitrairement par leur nom.
  const anonymousA = player('api-1', null, 'Outil');
  const anonymousB = player('api-2', null, 'Outil');
  assert.equal(presenceModel.deduplicatePresence([anonymousA, anonymousB], null).length, 2);
});

test('le panel Paramètres affiche une seule ligne par joueur même avec deux onglets', () => {
  const documentFragment = fragment(rail('players'));
  const entries = [...documentFragment.querySelectorAll('.player-entry')];
  assert.equal(entries.length, 2);
  assert.equal(documentFragment.querySelector('.panel-heading b').textContent, '2');
  assert.equal(entries.filter((entry) => entry.textContent.includes('Léa')).length, 1);
  assert.equal(entries.filter((entry) => entry.textContent.includes('Bob')).length, 1);
  const selfEntry = entries.find((entry) => entry.textContent.includes('Léa'));
  assert.ok(selfEntry.textContent.includes('(vous)'));
  assert.equal(selfEntry.querySelector('.dice-color-swatch').disabled, false);
  const otherEntry = entries.find((entry) => entry.textContent.includes('Bob'));
  assert.equal(otherEntry.querySelector('.dice-color-swatch').disabled, true);
});

test('le compteur de présence du rail de scènes compte aussi les comptes uniques', () => {
  const documentFragment = fragment(rail('scenes'));
  assert.equal(documentFragment.querySelector('.scene-presence-count').textContent, '2 ici');
});

test('le panel Personnages ne montre plus les joueurs connectés', () => {
  const documentFragment = fragment(rail('characters'));
  assert.equal(documentFragment.querySelectorAll('.character-row').length, 1);
  const text = documentFragment.documentElement.textContent;
  assert.ok(text.includes('Lyra'));
  assert.equal(documentFragment.querySelector('.presence-summary'), null);
  assert.equal(text.includes('connecté'), false);
  assert.equal(text.includes('à la table'), false);
});

test('plusieurs panneaux restent ouverts simultanément et ont chacun leur état actif', () => {
  const documentFragment = fragment(rail(null, ['chat', 'dice']));
  const panels = [...documentFragment.querySelectorAll('.game-panel')];
  assert.deepEqual(panels.map((panel) => panel.getAttribute('data-panel-id')), ['chat', 'dice']);
  assert.equal(documentFragment.querySelectorAll('.game-rail-button.active').length, 2);
  assert.ok(documentFragment.querySelector('.chat-panel'));
  assert.ok(documentFragment.querySelector('.dice-section'));
});

test('une fiche ouverte dans son panel reste flottante et indépendante des autres panels', () => {
  const sheet = React.createElement('div', { className: 'character-sheet-panel' }, 'Fiche de Lyra');
  const documentFragment = fragment(rail(null, ['chat', 'character'], room, user, {
    characterPanel: sheet,
    characterPanelTitle: 'Lyra',
  }));
  const panel = documentFragment.querySelector('[data-panel-id="character"]');
  assert.ok(panel, 'le panel de fiche est rendu');
  assert.equal(panel.getAttribute('aria-label'), 'Lyra');
  assert.ok(panel.querySelector('.character-sheet-panel'));
  assert.equal(panel.querySelector('.game-panel-header').getAttribute('title'), 'Glisser pour déplacer le panneau');
  assert.ok(documentFragment.querySelector('[data-panel-id="chat"]'), 'les autres panels restent ouverts');
  assert.equal(documentFragment.querySelector('.modal-backdrop'), null, 'aucun backdrop ne bloque le plateau');
  assert.equal(documentFragment.querySelector('.game-rail-button[aria-label="Lyra"]'), null, 'pas de bouton rail dédié');
});

test('les raccourcis F1 à F7 sont exposés dans le rail (le panel Carte n’a pas de bouton)', () => {
  const documentFragment = fragment(rail(null, []));
  const shortcuts = [...documentFragment.querySelectorAll('.game-rail-button[aria-keyshortcuts]')]
    .map((button) => button.getAttribute('aria-keyshortcuts'));
  assert.deepEqual(shortcuts, ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7']);
});

test('le panel Musique affiche le volume pour tous et la bibliothèque, avec les actions admin réservées au MJ', () => {
  const withTrack = {
    ...room,
    isGm: false,
    musicTracks: [{ id: 'track-1', name: 'Ambiance crypte', mimeType: 'audio/mpeg', size: 2048, addedBy: 'Chef', createdAt: '' }],
    musicPlayback: { trackId: 'track-1', playing: true, startedAt: '', startedBy: 'Chef' },
  };
  const playerView = fragment(rail('music', ['music'], withTrack));
  assert.ok(playerView.querySelector('.music-panel input[type="range"]'), 'le réglage de volume est visible pour un joueur');
  assert.ok(playerView.querySelector('.music-now-playing'), 'la lecture en cours est visible');
  assert.equal(playerView.querySelector('.music-dropzone'), null, 'pas de dépôt de fichier pour un joueur');
  assert.equal(playerView.querySelector('.music-track-actions'), null, 'pas d’actions de diffusion pour un joueur');
  assert.equal(playerView.querySelector('.music-enable-audio'), null, 'pas de bouton de déblocage sans blocage autoplay');

  const admin = { ...user, role: 'admin' };
  const adminRoom = { ...withTrack, isGm: true };
  const adminView = fragment(rail('music', ['music'], adminRoom, admin));
  assert.ok(adminView.querySelector('.music-dropzone'), 'le dépôt de fichier est visible pour le MJ');
  assert.ok(adminView.querySelector('.music-track-actions'), 'les actions de diffusion sont visibles pour le MJ');
});

test('le panel Carte ouvert depuis le board s’affiche sans bouton dans le rail', () => {
  const documentFragment = fragment(rail(null, ['card']));
  assert.ok(documentFragment.querySelector('[data-panel-id="card"]'), 'le panel ouvert reste rendu');
  const railLabels = [...documentFragment.querySelectorAll('.game-rail-button')].map((button) => button.getAttribute('aria-label'));
  assert.equal(railLabels.includes('Carte'), false, 'aucun bouton Carte dans le rail');
});

test('les statuts et mentions purement informatifs sont retirés des panels', () => {
  const players = fragment(rail('players'));
  assert.equal(players.querySelector('.presence-summary'), null);
  assert.equal(players.querySelector('.players-hint'), null);
  assert.equal(players.documentElement.textContent.includes('En direct'), false);

  const dice = fragment(rail('dice'));
  assert.equal(dice.querySelector('.panel-footnote'), null);
  assert.equal(dice.documentElement.textContent.includes('Les jets sont visibles'), false);
});

test('le panel Personnages empile les jauges (bornées) et les scores texte (sans maximum)', () => {
  const schema = validateSheetSchema({
    format: 'hugginn.character-sheet', version: 1, id: 'rail-tokens', name: 'Rail',
    summary: { resources: ['pv', 'jetons'] },
    sections: [{ id: 'main', title: 'M', elements: [
      { id: 'pv', label: 'Points de Vie (PV)', type: 'resource', max: 30, starts: 'full' },
      { id: 'jetons', label: 'Jetons', type: 'resource' },
    ] }],
  });
  const values = { ...createInitialValues(schema), jetons: { current: 7 } };
  const projected = projectSheetData(schema, values, true);
  const dynamic = {
    id: 'lyra-dyn', name: 'Lyra Dyn', class: 'Test', level: 0, player: 'Léa', ownerId: 'user-1', canEdit: true,
    avatar: '/avatars/lyra.svg', color: '#d7b46a', hp: 30, maxHp: 30, status: 'Prêt', stats: {},
    templateId: 't', templateName: 'Rail', sheet: projected.schema, values: projected.values,
  };
  const documentFragment = fragment(rail('characters', undefined, { ...room, characters: [dynamic] }));
  const container = documentFragment.querySelector('.character-resources');
  assert.ok(container, 'conteneur de ressources présent');
  assert.equal(container.children.length, 2, 'une ligne par ressource, empilées');

  // Ressource bornée : jauge avec barre de progression et texte « 30 / 30 PV ».
  const gauge = container.querySelector('.character-resource-line');
  assert.ok(gauge, 'ligne de jauge pour la ressource bornée');
  const bar = gauge.querySelector('.hp-track span');
  assert.ok(bar, 'barre de progression');
  assert.equal(bar.style.width, '100%');
  assert.ok(gauge.textContent.replace(/\s+/g, ' ').includes('30 / 30 PV'), gauge.textContent);
  // Couleur auto de la palette (pv = première ressource du schéma).
  assert.ok(/background:\s*#d7b46a/i.test(bar.getAttribute('style')), bar.getAttribute('style'));

  // Ressource sans maximum : score texte seul, sans barre, teinté de sa couleur auto.
  const score = container.querySelector('.character-resource-score');
  assert.ok(score, 'ligne de score pour la ressource sans maximum');
  assert.equal(score.querySelector('.hp-track'), null, 'pas de barre pour un score');
  assert.ok(score.textContent.replace(/\s+/g, ' ').includes('7 Jetons'), score.textContent);
  const scoreValue = score.querySelector('b');
  assert.ok(/color:\s*#7f9fb2/i.test(scoreValue.getAttribute('style')), 'score teinté de la deuxième couleur auto, distincte de la jauge');
});
