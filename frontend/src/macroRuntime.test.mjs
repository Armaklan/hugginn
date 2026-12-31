import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-macro-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
await build({
  entryPoints: [
    fileURLToPath(new URL('./macroRuntime.ts', import.meta.url)),
    fileURLToPath(new URL('./macroStorage.ts', import.meta.url)),
  ],
  outdir: cacheDirectory,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
const { createMacroApi, executeMacro, MacroCancelledError } = await import(pathToFileURL(path.join(cacheDirectory, 'macroRuntime.js')).href);
const { exampleMacros } = await import(pathToFileURL(path.join(cacheDirectory, 'macroStorage.js')).href);
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); });

function makeSheet() {
  return {
    format: 'hugginn.character-sheet',
    version: 1,
    id: 'test-sheet',
    name: 'Fiche test',
    sections: [{
      id: 'principal',
      title: 'Principal',
      columns: 1,
      gmOnly: false,
      elements: [
        { id: 'xp', label: 'XP', type: 'number', min: 0, max: 9999, integer: true, default: 0, required: false, gmOnly: false, wide: false },
        { id: 'fabula', label: 'Points Fabula', type: 'resource', min: 0, starts: 'empty', required: false, gmOnly: false, wide: false },
        { id: 'defense', label: 'Défense', type: 'computed', formula: '1 + 1', required: false, gmOnly: false, wide: false },
        { id: 'inventaire', label: 'Inventaire', type: 'table', columns: [], minRows: 0, maxRows: 5, default: [], required: false, gmOnly: false, wide: false },
      ],
    }],
    actions: [],
  };
}

function makeDeps(overrides = {}) {
  const room = {
    id: 'room-1',
    characters: [
      { id: 'c1', name: 'Lyra', class: 'Rôdeuse', values: { xp: 5, fabula: { current: 2 } }, sheet: makeSheet() },
      { id: 'c2', name: 'Bram', class: 'Guerrier', values: { xp: 0, fabula: { current: 0 } }, sheet: makeSheet() },
      { id: 'c3', name: 'Vieux', class: 'Historique', stats: { force: 10 } },
    ],
  };
  const calls = { updates: [], rolls: [], chats: [], notifs: [], prompts: [] };
  const deps = {
    getRoom: () => room,
    getUser: () => ({ id: 'u1', login: 'mj', displayName: 'MJ', role: 'admin', campaignIds: ['room-1'], createdAt: '' }),
    updateCharacter: async (id, patch) => {
      calls.updates.push({ id, patch });
      const character = room.characters.find((entry) => entry.id === id);
      if (character && patch.values) character.values = { ...character.values, ...patch.values };
    },
    roll: (formula) => { calls.rolls.push(formula); },
    sendChat: (text) => { calls.chats.push(text); },
    notify: (message, kind) => { calls.notifs.push({ message, kind }); },
    requestPrompt: async (request) => { calls.prompts.push(request); throw new Error('prompt inattendu'); },
    ...overrides,
  };
  return { room, calls, deps };
}

test('executeMacro exécute le corps de fonction async avec api et retourne sa valeur', async () => {
  const { deps } = makeDeps();
  const api = createMacroApi(deps);
  assert.equal(await executeMacro('return 1 + 1;', api), 2);
  assert.equal(await executeMacro('return api.user.displayName;', api), 'MJ');
  assert.equal(await executeMacro('const x = await Promise.resolve(40); return x + 2;', api), 42);
});

test('executeMacro signale les erreurs de syntaxe et laisse propager les erreurs d’exécution', async () => {
  const { deps } = makeDeps();
  const api = createMacroApi(deps);
  await assert.rejects(() => executeMacro('return (;', api), /Erreur de syntaxe/);
  await assert.rejects(() => executeMacro('throw new Error("boom");', api), /boom/);
});

test('addResource incrémente le courant d’une ressource et patch la fiche', async () => {
  const { room, calls, deps } = makeDeps();
  const api = createMacroApi(deps);
  const next = await api.addResource('c1', 'fabula', 1);
  assert.equal(next, 3);
  assert.equal(room.characters[0].values.fabula.current, 3);
  assert.deepEqual(calls.updates.at(-1), { id: 'c1', patch: { values: { fabula: { current: 3 } } } });
  // Delta négatif accepté (retrait de points).
  assert.equal(await api.addResource('c1', 'fabula', -1), 2);
});

test('addValue incrémente un champ nombre', async () => {
  const { room, deps } = makeDeps();
  const api = createMacroApi(deps);
  assert.equal(await api.addValue('c1', 'xp', 10), 15);
  assert.equal(room.characters[0].values.xp, 15);
});

test('les helpers refusent les champs incompatibles avec des messages clairs', async () => {
  const { deps } = makeDeps();
  const api = createMacroApi(deps);
  await assert.rejects(() => api.addValue('c1', 'fabula', 1), /utilisez addResource/);
  await assert.rejects(() => api.addResource('c1', 'xp', 1), /n’est pas une ressource/);
  await assert.rejects(() => api.addValue('c1', 'inexistant', 1), /n’existe pas/);
  await assert.rejects(() => api.setValue('c1', 'defense', 12), /calculé automatiquement/);
  await assert.rejects(() => api.setValue('c1', 'inventaire', []), /tableau/);
  await assert.rejects(() => api.addValue('inconnu', 'xp', 1), /Personnage introuvable/);
  await assert.rejects(() => api.addValue('c3', 'xp', 1), /fiche historique/);
  await assert.rejects(() => api.addValue('c1', 'xp', Number.NaN), /nombre fini/);
});

test('setValue affecte une valeur simple et normalise les ressources', async () => {
  const { room, deps } = makeDeps();
  const api = createMacroApi(deps);
  await api.setValue('c1', 'xp', 42);
  assert.equal(room.characters[0].values.xp, 42);
  await api.setValue('c1', 'fabula', 7);
  assert.deepEqual(room.characters[0].values.fabula, { current: 7 });
});

test('selectCharacters résout les personnages sélectionnés et en retourne des copies', async () => {
  const { room, calls, deps } = makeDeps({
    requestPrompt: async (request) => { calls.prompts.push(request); return ['c1', 'c2', 'supprime']; },
  });
  const api = createMacroApi(deps);
  const characters = await api.selectCharacters({ title: 'Cibles' });
  assert.deepEqual(characters.map((character) => character.id), ['c1', 'c2']);
  assert.equal(calls.prompts[0].kind, 'characters');
  assert.equal(calls.prompts[0].title, 'Cibles');
  // Copie profonde : modifier le résultat ne touche pas à l’état de la salle.
  characters[0].name = 'Modifié';
  assert.equal(room.characters[0].name, 'Lyra');
});

test('annuler une modale de saisie interrompt la macro via MacroCancelledError', async () => {
  const { deps } = makeDeps({
    requestPrompt: async () => { throw new MacroCancelledError(); },
  });
  const api = createMacroApi(deps);
  await assert.rejects(() => api.selectCharacters(), (error) => error instanceof MacroCancelledError);
  await assert.rejects(() => executeMacro('await api.promptNumber(); return 1;', api), (error) => error instanceof MacroCancelledError);
});

test('promptNumber, promptText et confirm transmettent la saisie de l’utilisateur', async () => {
  const answers = { number: 12, text: 'Bonjour', confirm: true };
  const { calls, deps } = makeDeps({
    requestPrompt: async (request) => { calls.prompts.push(request); return answers[request.kind]; },
  });
  const api = createMacroApi(deps);
  assert.equal(await api.promptNumber({ title: 'Points', min: 0, defaultValue: 10 }), 12);
  assert.equal(await api.promptText({ label: 'Message' }), 'Bonjour');
  assert.equal(await api.confirm({ message: 'Continuer ?' }), true);
  assert.deepEqual(calls.prompts.map((prompt) => prompt.kind), ['number', 'text', 'confirm']);
  answers.confirm = false;
  assert.equal(await api.confirm(), false);
});

test('promptNumber rejette une réponse qui n’est pas un nombre fini', async () => {
  const { deps } = makeDeps({ requestPrompt: async () => 'abc' });
  const api = createMacroApi(deps);
  await assert.rejects(() => api.promptNumber(), /Nombre invalide/);
});

test('getRoom et getCharacters retournent des copies de l’état courant', async () => {
  const { room, deps } = makeDeps();
  const api = createMacroApi(deps);
  const characters = api.getCharacters();
  assert.equal(characters.length, 3);
  characters.pop();
  assert.equal(api.getCharacters().length, 3);
  const snapshot = api.getRoom();
  snapshot.characters[0].values.xp = 999;
  assert.equal(room.characters[0].values.xp, 5);
  assert.equal(api.getCharacter('c1').name, 'Lyra');
  assert.equal(api.getCharacter('inconnu'), undefined);
});

test('notify, roll et sendChat réutilisent les actions de la table', async () => {
  const { calls, deps } = makeDeps();
  const api = createMacroApi(deps);
  api.notify('Bravo', 'success');
  api.roll('1d20 + 5');
  api.sendChat('  Bonjour  ');
  assert.deepEqual(calls.notifs, [{ message: 'Bravo', kind: 'success' }]);
  assert.deepEqual(calls.rolls, ['1d20 + 5']);
  assert.deepEqual(calls.chats, ['Bonjour']);
  assert.throws(() => api.roll('   '), /Formule de dés vide/);
  assert.throws(() => api.sendChat(''), /Message vide/);
});

test('la macro d’exemple Fabula s’exécute de bout en bout sur l’API', async () => {
  const { room, deps } = makeDeps({
    requestPrompt: async (request) => {
      assert.equal(request.kind, 'characters');
      return ['c1', 'c2'];
    },
  });
  const api = createMacroApi(deps);
  const [fabula] = exampleMacros();
  const result = await executeMacro(fabula.code, api);
  assert.match(String(result), /2 personnage\(s\) : \+1 point Fabula/);
  assert.equal(room.characters[0].values.fabula.current, 3);
  assert.equal(room.characters[1].values.fabula.current, 1);
});

test('la macro d’exemple XP enchaîne sélection puis saisie du nombre de points', async () => {
  const { room, calls, deps } = makeDeps({
    requestPrompt: async (request) => {
      calls.prompts.push(request);
      return request.kind === 'characters' ? ['c1', 'c2'] : 10;
    },
  });
  const api = createMacroApi(deps);
  const [, xp] = exampleMacros();
  const result = await executeMacro(xp.code, api);
  assert.match(String(result), /10 XP attribué\(s\) à 2 personnage\(s\)/);
  assert.deepEqual(calls.prompts.map((prompt) => prompt.kind), ['characters', 'number']);
  assert.equal(room.characters[0].values.xp, 15);
  assert.equal(room.characters[1].values.xp, 10);
});
