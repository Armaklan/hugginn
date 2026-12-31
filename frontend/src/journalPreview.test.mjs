import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-journal-preview-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'journalPreview.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./journalPreview.ts', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
const { notePreview } = await import(pathToFileURL(outfile).href);
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); });

test('un texte simple reste inchangé', () => {
  assert.equal(notePreview('Les joueurs entrent dans la taverne.'), 'Les joueurs entrent dans la taverne.');
});

test('les <br /> des paragraphes vides (Milkdown) sont retirés', () => {
  // Forme émise par Milkdown quand une ligne vide sépare deux paragraphes.
  assert.equal(notePreview('Première ligne\n\n<br />\n\nTroisième ligne'), 'Première ligne Troisième ligne');
  assert.equal(notePreview('<br />'), '');
});

test('les autres balises HTML brutes sont retirées', () => {
  assert.equal(notePreview('avant<div>après</div>'), 'avant après');
});

test('les titres, citations et listes perdent leurs marqueurs', () => {
  assert.equal(notePreview('# Grande taverne\n\n> entrée interdite\n\n- un\n- deux\n1. trois'), 'Grande taverne entrée interdite un deux trois');
});

test('gras, italique et barré gardent leur texte', () => {
  assert.equal(notePreview('**gras** et *italique* et ~~barré~~ et __gras2__'), 'gras et italique et barré et gras2');
});

test('les liens et images gardent leur texte alternatif', () => {
  assert.equal(notePreview('voir [la carte](https://example.com/carte) et ![portrait](img.png)'), 'voir la carte et portrait');
  assert.equal(notePreview('voir [la carte][ref]'), 'voir la carte');
});

test('les auto-liens gardent leur URL', () => {
  assert.equal(notePreview('site <https://example.com> ici'), 'site https://example.com ici');
});

test('le code est retiré ou gardé selon le cas', () => {
  assert.equal(notePreview('avant ```\ncode secret\n``` après'), 'avant après');
  assert.equal(notePreview('utiliser `1d20` pour le jet'), 'utiliser 1d20 pour le jet');
});

test('les entités HTML sont décodées après le retrait des balises', () => {
  assert.equal(notePreview('a &amp; b &lt;tag&gt; &quot;c&quot;'), 'a & b <tag> "c"');
});

test('les mots avec tirets ou underscore sont préservés', () => {
  assert.equal(notePreview('porte-clés et snake_case'), 'porte-clés et snake_case');
});

test("l'aperçu est tronqué avec ellipse au-delà de la limite", () => {
  const long = 'mot '.repeat(40).trim();
  const preview = notePreview(long, 80);
  assert.ok(preview.length <= 81);
  assert.ok(preview.endsWith('…'));
  assert.equal(notePreview('court', 80), 'court');
});

test('une note vide donne une chaîne vide', () => {
  assert.equal(notePreview(''), '');
  assert.equal(notePreview('   \n  '), '');
});
