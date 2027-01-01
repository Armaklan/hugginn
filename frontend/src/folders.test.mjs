import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const result = await build({
  entryPoints: [fileURLToPath(new URL('./folders.ts', import.meta.url))],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const source = Buffer.from(result.outputFiles[0].text).toString('base64');
const {
  UNFILED_FOLDER_ID, unfiledFolder, groupByFolders, folderIdByItemId,
  applyAssignment, toggleFolderCollapsed, loadCollapsedFolderIds, saveCollapsedFolderIds,
  appendFolderIfMissing, dragMimeForKind,
} = await import(`data:text/javascript;base64,${source}`);

const memoryStorage = () => {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    map,
  };
};

const folder = (id, name, itemIds) => ({ id, name, itemIds, createdAt: '', updatedAt: '' });
const item = (id) => ({ id, name: `Élément ${id}` });

test('groupByFolders : regroupe par dossier et laisse les autres dans « sans dossier »', () => {
  const items = [item('a'), item('b'), item('c'), item('d')];
  const folders = [folder('f1', 'PJ', ['a', 'c']), folder('f2', 'PNJ', ['b'])];
  const { groups, unfiled } = groupByFolders(items, folders);
  assert.deepEqual(groups.map((group) => group.folder.id), ['f1', 'f2']);
  assert.deepEqual(groups[0].items.map((entry) => entry.id), ['a', 'c'], 'ordre du dossier préservé');
  assert.deepEqual(groups[1].items.map((entry) => entry.id), ['b']);
  assert.deepEqual(unfiled.map((entry) => entry.id), ['d'], 'ordre d’origine préservé');
});

test('groupByFolders : identifiants orphelins ignorés, double appartenance au premier dossier', () => {
  const items = [item('a'), item('b')];
  const folders = [folder('f1', 'Un', ['a', 'inconnu']), folder('f2', 'Deux', ['a', 'b'])];
  const { groups, unfiled } = groupByFolders(items, folders);
  assert.deepEqual(groups[0].items.map((entry) => entry.id), ['a']);
  assert.deepEqual(groups[1].items.map((entry) => entry.id), ['b'], 'a déjà rangé dans f1');
  assert.deepEqual(unfiled, []);
});

test('folderIdByItemId : associe chaque élément à son dossier (premier gagnant)', () => {
  const map = folderIdByItemId([folder('f1', 'Un', ['a']), folder('f2', 'Deux', ['a', 'b'])]);
  assert.equal(map.get('a'), 'f1');
  assert.equal(map.get('b'), 'f2');
  assert.equal(map.get('inconnu'), undefined);
});

test('applyAssignment : déplace un élément d’un dossier à l’autre en un appel', () => {
  const folders = [folder('f1', 'Un', ['a', 'b']), folder('f2', 'Deux', ['c'])];
  const moved = applyAssignment(folders, 'a', 'f2');
  assert.deepEqual(moved[0].itemIds, ['b'], 'retiré de l’ancien dossier');
  assert.deepEqual(moved[1].itemIds, ['c', 'a'], 'ajouté à la cible');
  // Les dossiers inchangés gardent leur identité (pas de rendu inutile).
  assert.equal(moved[0] === folders[0], false);
  const untouched = applyAssignment(folders, 'z', null);
  assert.equal(untouched[0], folders[0], 'aucun changement → même référence');
  assert.equal(untouched[1], folders[1]);
});

test('applyAssignment : null retire l’élément de tout dossier', () => {
  const folders = [folder('f1', 'Un', ['a']), folder('f2', 'Deux', [])];
  const next = applyAssignment(folders, 'a', null);
  assert.deepEqual(next[0].itemIds, []);
  assert.deepEqual(next[1].itemIds, []);
});

test('toggleFolderCollapsed : plie puis déplie', () => {
  assert.deepEqual(toggleFolderCollapsed([], 'f1'), ['f1']);
  assert.deepEqual(toggleFolderCollapsed(['f1', 'f2'], 'f1'), ['f2']);
  assert.deepEqual(toggleFolderCollapsed(['f1'], 'f2'), ['f1', 'f2']);
});

test('état plié persisté localement par campagne et par type', () => {
  const storage = memoryStorage();
  assert.deepEqual(loadCollapsedFolderIds('room1', 'characters', storage), [], 'absent au départ');
  saveCollapsedFolderIds('room1', 'characters', ['f1', UNFILED_FOLDER_ID], storage);
  saveCollapsedFolderIds('room1', 'music', ['f9'], storage);
  saveCollapsedFolderIds('room2', 'characters', ['f7'], storage);
  assert.deepEqual(loadCollapsedFolderIds('room1', 'characters', storage), ['f1', UNFILED_FOLDER_ID]);
  assert.deepEqual(loadCollapsedFolderIds('room1', 'music', storage), ['f9'], 'collections indépendantes');
  assert.deepEqual(loadCollapsedFolderIds('room2', 'characters', storage), ['f7'], 'campagnes indépendantes');
  assert.ok([...storage.map.keys()].every((key) => key.startsWith('hugginn:folders-collapsed:')));
});

test('état plié : JSON invalide ou forme inattendue retombent sur une liste vide', () => {
  const storage = memoryStorage();
  storage.setItem('hugginn:folders-collapsed:room1:characters', '{pas du json');
  assert.deepEqual(loadCollapsedFolderIds('room1', 'characters', storage), []);
  storage.setItem('hugginn:folders-collapsed:room1:characters', '{"pas":"un tableau"}');
  assert.deepEqual(loadCollapsedFolderIds('room1', 'characters', storage), []);
  storage.setItem('hugginn:folders-collapsed:room1:characters', '["f1", 42, null]');
  assert.deepEqual(loadCollapsedFolderIds('room1', 'characters', storage), ['f1'], 'entrées non textuelles filtrées');
  assert.deepEqual(loadCollapsedFolderIds('room1', 'characters', null), [], 'sans storage (node)');
});

test('unfiledFolder : pseudo-dossier stable pour « Sans dossier »', () => {
  const pseudo = unfiledFolder();
  assert.equal(pseudo.id, UNFILED_FOLDER_ID);
  assert.equal(pseudo.name, 'Sans dossier');
  assert.deepEqual(pseudo.itemIds, []);
});

test('appendFolderIfMissing : pas de doublon quand la diffusion WS précède la réponse REST', () => {
  const created = folder('f1', 'PJ', []);
  // Cas nominal : le dossier n'est pas encore dans l'état local.
  const added = appendFolderIfMissing([], created);
  assert.deepEqual(added.map((entry) => entry.id), ['f1']);
  // Régression du bug « dossier en double » : la diffusion WebSocket (qui
  // contient déjà le dossier) est arrivée avant la réponse REST, puis la
  // réponse tente de l'ajouter — il ne doit pas apparaître deux fois.
  const afterBroadcast = [created];
  const merged = appendFolderIfMissing(afterBroadcast, created);
  assert.equal(merged.length, 1, 'le dossier ne doit pas être dupliqué');
  assert.equal(merged, afterBroadcast, 'liste inchangée → même référence');
  // Deux dossiers distincts s'ajoutent normalement.
  const two = appendFolderIfMissing([created], folder('f2', 'PNJ', []));
  assert.deepEqual(two.map((entry) => entry.id), ['f1', 'f2']);
});

test('dragMimeForKind : un type MIME distinct par collection', () => {
  assert.equal(dragMimeForKind('characters'), 'application/x-hugginn-character');
  assert.equal(dragMimeForKind('music'), 'application/x-hugginn-track');
  assert.equal(dragMimeForKind('journal'), 'application/x-hugginn-note');
  assert.equal(new Set([dragMimeForKind('characters'), dragMimeForKind('music'), dragMimeForKind('journal')]).size, 3);
});
