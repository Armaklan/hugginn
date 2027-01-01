import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-search-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'search.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./search.ts', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
const { buildSearchResults, parseSearchCommand } = await import(pathToFileURL(outfile).href);
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); });

const room = {
  activeSceneId: 'main',
  characters: [{ id: 'character-1', name: 'Lyra', class: 'Rôdeuse', avatar: '/avatars/lyra.svg' }],
  elements: [{ id: 'element-1', type: 'note', data: { label: 'Indice', text: 'La porte est scellée' } }],
  scenes: [
    { id: 'main', name: 'Crypte', chapter: 'Chapitre 1', visibility: 'public' },
    { id: 'secret', name: 'Préparation', chapter: 'Coulisses', visibility: 'private' },
  ],
  notes: [{ id: 'note-1', title: 'Les runes', author: 'MJ', content: 'Trois runes ouvrent la porte.' }],
};

test('les commandes /msg et /roll conservent leur argument et signalent les arguments vides', () => {
  assert.deepEqual(parseSearchCommand('  /msg Bonjour   tout le monde  '), {
    kind: 'msg', value: 'Bonjour   tout le monde', valid: true,
  });
  assert.deepEqual(parseSearchCommand('/roll 1d6'), { kind: 'roll', value: '1d6', valid: true });
  assert.deepEqual(parseSearchCommand('/MSG 2d6+3'), { kind: 'msg', value: '2d6+3', valid: true });
  assert.deepEqual(parseSearchCommand('/msg'), { kind: 'msg', value: '', valid: false });
  assert.deepEqual(parseSearchCommand('/roll   '), { kind: 'roll', value: '', valid: false });
  assert.equal(parseSearchCommand('/msgfoo'), null);
  assert.equal(parseSearchCommand('Lyra'), null);
});

test('les alias /m et /r sont reconnus comme /msg et /roll', () => {
  assert.deepEqual(parseSearchCommand('/m Bonjour'), { kind: 'msg', value: 'Bonjour', valid: true });
  assert.deepEqual(parseSearchCommand('/M Bonjour'), { kind: 'msg', value: 'Bonjour', valid: true });
  assert.deepEqual(parseSearchCommand('/r 1d6'), { kind: 'roll', value: '1d6', valid: true });
  assert.deepEqual(parseSearchCommand('/R 2d6+3'), { kind: 'roll', value: '2d6+3', valid: true });
  assert.deepEqual(parseSearchCommand('/m'), { kind: 'msg', value: '', valid: false });
  assert.deepEqual(parseSearchCommand('/r'), { kind: 'roll', value: '', valid: false });
  // /mfoo et /rfoo ne sont pas des commandes (pas d'espace après l'alias).
  assert.equal(parseSearchCommand('/mfoo'), null);
  assert.equal(parseSearchCommand('/rfoo'), null);
  // /msg et /roll restent reconnus.
  assert.deepEqual(parseSearchCommand('/msg hello'), { kind: 'msg', value: 'hello', valid: true });
  assert.deepEqual(parseSearchCommand('/roll 1d20'), { kind: 'roll', value: '1d20', valid: true });
});

test('une scène propose affichage et activation à l’admin, mais seulement affichage à un joueur', () => {
  const admin = buildSearchResults(room, 'crypte', true);
  assert.deepEqual(admin.map((result) => [result.kind, result.action, result.id]), [
    ['scene', 'open', 'main'],
    ['scene', 'activate', 'main'],
  ]);
  assert.equal(admin[1].disabled, false);
  assert.match(admin[1].subtitle, /Réactiver/);

  const player = buildSearchResults(room, 'crypte', false);
  assert.deepEqual(player.map((result) => result.action), ['open']);
});

test('une scène privée ne peut pas être activée depuis la recherche', () => {
  const results = buildSearchResults(room, 'préparation', true);
  const activation = results.find((result) => result.action === 'activate');
  assert.ok(activation);
  assert.equal(activation.disabled, true);
  assert.match(activation.subtitle, /privée/i);
});

test('le journal est recherchable par titre, auteur et contenu', () => {
  for (const query of ['runes', 'MJ', 'trois runes']) {
    const results = buildSearchResults(room, query);
    assert.ok(results.some((result) => result.kind === 'journal' && result.id === 'note-1'), query);
  }
});

test('les anciens résultats personnage et élément sont conservés et les commandes ne polluent pas la recherche', () => {
  assert.ok(buildSearchResults(room, 'lyra').some((result) => result.kind === 'character'));
  assert.ok(buildSearchResults(room, 'porte').some((result) => result.kind === 'element'));
  assert.deepEqual(buildSearchResults(room, '/roll 1d6', true), []);
  assert.deepEqual(buildSearchResults(room, '   ', true), []);
});

test('la recherche permet de basculer chaque panel et indique son état et son raccourci', () => {
  const results = buildSearchResults(room, 'panel', false, ['chat']);
  // Sept panels à raccourci pour un joueur : le panel Carte ne s'ouvre que depuis
  // une carte du board et le panel Macro est réservé au MJ.
  assert.equal(results.length, 7);
  assert.ok(results.every((result) => result.kind === 'panel' && result.action === 'toggle'));
  assert.equal(results[0].panelId, 'chat');
  assert.match(results[0].subtitle, /Fermer.*F1/);
  assert.equal(results[1].panelId, 'dice');
  assert.match(results[1].subtitle, /Ouvrir.*F2/);
  assert.equal(results[6].panelId, 'music');
  assert.match(results[6].subtitle, /Ouvrir.*F7/);

  const shortcut = buildSearchResults(room, 'F4');
  assert.equal(shortcut.length, 1);
  assert.equal(shortcut[0].panelId, 'journal');

  const music = buildSearchResults(room, 'musique');
  assert.equal(music.length, 1);
  assert.equal(music[0].panelId, 'music');
});

test('le panel Macro n’apparaît dans la recherche que pour le MJ', () => {
  // Joueur : ni la catégorie « panel » ni une recherche directe ne révèle Macro.
  assert.ok(!buildSearchResults(room, 'panel', false).some((result) => result.panelId === 'macro'));
  assert.deepEqual(buildSearchResults(room, 'macro', false), []);
  assert.deepEqual(buildSearchResults(room, 'F8', false), []);
  // MJ : le panel Macro est proposé avec son raccourci F8.
  const adminPanels = buildSearchResults(room, 'panel', true);
  assert.equal(adminPanels.length, 8);
  const macro = buildSearchResults(room, 'macro', true);
  assert.equal(macro.length, 1);
  assert.equal(macro[0].panelId, 'macro');
  assert.equal(macro[0].action, 'toggle');
  assert.match(macro[0].subtitle, /Ouvrir.*F8/);
});

test('les notes de contenu des cartes ne polluent pas les résultats du journal', () => {
  const withCard = {
    ...room,
    notes: [
      ...room.notes,
      { id: 'note-card-1', title: 'Les runes', author: 'MJ', content: 'Contenu secret de la carte.', kind: 'card' },
    ],
    elements: [
      ...room.elements,
      { id: 'card-1', type: 'card', data: { label: 'Pierre runique', tags: ['indice', 'porte'], noteId: 'note-card-1' } },
    ],
  };
  const journalResults = buildSearchResults(withCard, 'runes');
  assert.ok(journalResults.some((result) => result.kind === 'journal' && result.id === 'note-1'));
  assert.equal(journalResults.some((result) => result.kind === 'journal' && result.id === 'note-card-1'), false);
  // La carte reste trouvable comme élément, par son nom ou ses tags.
  assert.ok(buildSearchResults(withCard, 'runique').some((result) => result.kind === 'element' && result.id === 'card-1'));
  assert.ok(buildSearchResults(withCard, 'indice').some((result) => result.kind === 'element' && result.id === 'card-1'));
});

test('la recherche trouve les musiques : diffusion pour le MJ, panel pour les joueurs', () => {
  const withMusic = {
    ...room,
    musicTracks: [
      { id: 'track-1', name: 'Ambiance crypte', mimeType: 'audio/mpeg', size: 3.5 * 1024 * 1024, addedBy: 'Chef', createdAt: '' },
      { id: 'track-2', name: 'Combat final', mimeType: 'audio/ogg', size: 2048, addedBy: 'Chef', createdAt: '' },
    ],
    musicPlayback: { trackId: 'track-1', playing: true, startedAt: '', startedBy: 'Chef' },
  };

  // Joueur : une seule ligne par piste, qui ouvre le panel Musique.
  const playerResults = buildSearchResults(withMusic, 'ambiance', false);
  assert.equal(playerResults.length, 1);
  assert.equal(playerResults[0].kind, 'music');
  assert.equal(playerResults[0].action, 'open');
  assert.match(playerResults[0].subtitle, /Ouvrir le panel Musique/);
  assert.match(playerResults[0].subtitle, /3,5 Mo/);

  // MJ : une seconde ligne pour diffuser — ou arrêter si la piste est en cours.
  const adminResults = buildSearchResults(withMusic, 'ambiance', true);
  assert.equal(adminResults.length, 2);
  const current = adminResults.find((result) => result.action !== 'open');
  assert.equal(current.action, 'stop');
  assert.match(current.subtitle, /Arrêter la diffusion/);

  const other = buildSearchResults(withMusic, 'combat', true);
  const launch = other.find((result) => result.action !== 'open');
  assert.equal(launch.action, 'play');
  assert.match(launch.subtitle, /Diffuser pour toute la table/);

  // La catégorie « musique » retrouve les pistes, comme « panel » retrouve les panels.
  const byCategory = buildSearchResults(withMusic, 'musique', true);
  assert.ok(byCategory.filter((result) => result.kind === 'music').length >= 2);
  assert.ok(byCategory.some((result) => result.kind === 'panel' && result.panelId === 'music'));

  // Une salle sans musique ne produit aucun résultat musical.
  assert.deepEqual(buildSearchResults(room, 'ambiance', true), []);
});
