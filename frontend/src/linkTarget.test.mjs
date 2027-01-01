import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

async function loadTypeScriptModule(relativePath) {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(relativePath, import.meta.url))],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const source = Buffer.from(result.outputFiles[0].text).toString('base64');
  return import(`data:text/javascript;base64,${source}`);
}

const {
  LINK_TARGET_KINDS,
  formatLinkTarget,
  parseLinkTarget,
  externalLinkTargetGroups,
} = await loadTypeScriptModule('./linkTarget.ts');

test('formatLinkTarget / parseLinkTarget : aller-retour pour chaque kind', () => {
  for (const kind of LINK_TARGET_KINDS) {
    const formatted = formatLinkTarget(kind, 'abc-123');
    assert.equal(formatted, `${kind}:abc-123`);
    assert.deepEqual(parseLinkTarget(formatted), { kind, id: 'abc-123' });
  }
});

test('parseLinkTarget : identifiant nu historique = élément du tableau', () => {
  assert.deepEqual(parseLinkTarget('element-42'), { kind: 'element', id: 'element-42' });
  assert.deepEqual(parseLinkTarget('550e8400-e29b-41d4-a716-446655440000'), {
    kind: 'element',
    id: '550e8400-e29b-41d4-a716-446655440000',
  });
});

test('parseLinkTarget : valeurs invalides -> null', () => {
  assert.equal(parseLinkTarget(undefined), null);
  assert.equal(parseLinkTarget(null), null);
  assert.equal(parseLinkTarget(''), null);
  assert.equal(parseLinkTarget(42), null);
  assert.equal(parseLinkTarget({}), null);
  assert.equal(parseLinkTarget(':id-sans-kind'), null);
  assert.equal(parseLinkTarget('character:'), null, 'identifiant vide');
  assert.equal(parseLinkTarget('music:track-1'), null, 'kind inconnu');
  assert.equal(parseLinkTarget('Element:abc'), null, 'casse non normalisée');
});

test('externalLinkTargetGroups : personnages, notes (hors cartes) et scènes', () => {
  const room = {
    characters: [
      { id: 'char-1', name: 'Lyra' },
      { id: 'char-2', name: '' },
    ],
    notes: [
      { id: 'note-1', title: 'Session 1', kind: undefined },
      { id: 'note-2', title: 'Contenu de carte', kind: 'card' },
      { id: 'note-3', title: '' },
    ],
    scenes: [{ id: 'scene-1', name: 'Crypte' }],
  };
  const groups = externalLinkTargetGroups(room);
  assert.deepEqual(groups.map((group) => group.kind), ['character', 'note', 'scene']);
  assert.deepEqual(groups[0].items, [
    { id: 'char-1', label: 'Lyra' },
    { id: 'char-2', label: 'Sans nom' },
  ]);
  // Les notes de cartes sont exclues, comme dans le journal et la recherche.
  assert.deepEqual(groups[1].items, [
    { id: 'note-1', label: 'Session 1' },
    { id: 'note-3', label: 'Sans titre' },
  ]);
  assert.deepEqual(groups[2].items, [{ id: 'scene-1', label: 'Crypte' }]);
});

test('externalLinkTargetGroups : groupes vides omis', () => {
  const groups = externalLinkTargetGroups({ characters: [], notes: [], scenes: [{ id: 's1', name: 'Seule' }] });
  assert.deepEqual(groups.map((group) => group.kind), ['scene']);
  assert.deepEqual(externalLinkTargetGroups({ characters: [], notes: [], scenes: [] }), []);
});

test('externalLinkTargetGroups : tableaux absents tolérés (anciennes salles, fixtures)', () => {
  assert.deepEqual(externalLinkTargetGroups({}), []);
  assert.deepEqual(externalLinkTargetGroups({ characters: undefined, notes: undefined, scenes: undefined }), []);
});
