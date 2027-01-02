import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-journal-import-'));
process.env.DATA_DIR = directory;
const {
  importJournal,
  normalizeArchivePath,
  parseJournalImportPayload,
  rewriteMarkdownImages,
} = await import('./journalImport.js');
const { createJournalFolder, flush, getRoom } = await import('./store.js');
const { getRoomUpload } = await import('./uploads.js');

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const png = Buffer.from(PNG_BASE64, 'base64');
const zipDataUrl = (files) => `data:application/zip;base64,${Buffer.from(zipSync(files)).toString('base64')}`;
const bufferZipDataUrl = (buffer) => `data:application/zip;base64,${Buffer.from(buffer).toString('base64')}`;

/** Modifie une métadonnée centrale sans recalculer le reste de l'archive. */
function forgeZipEntry(files, target, { originalSize, compressedSize, crc } = {}) {
  const buffer = Buffer.from(zipSync(files));
  let eocd = buffer.length - 22;
  while (eocd >= 0 && buffer.readUInt32LE(eocd) !== 0x06054b50) eocd -= 1;
  assert.ok(eocd >= 0, 'EOCD du fixture ZIP');
  let cursor = buffer.readUInt32LE(eocd + 16);
  const count = buffer.readUInt16LE(eocd + 10);
  for (let index = 0; index < count; index += 1) {
    assert.equal(buffer.readUInt32LE(cursor), 0x02014b50);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    if (name === target) {
      const localOffset = buffer.readUInt32LE(cursor + 42);
      if (originalSize !== undefined) {
        buffer.writeUInt32LE(originalSize, cursor + 24);
        buffer.writeUInt32LE(originalSize, localOffset + 22);
      }
      if (compressedSize !== undefined) {
        buffer.writeUInt32LE(compressedSize, cursor + 20);
        buffer.writeUInt32LE(compressedSize, localOffset + 18);
      }
      if (crc !== undefined) {
        buffer.writeUInt32LE(crc, cursor + 16);
        buffer.writeUInt32LE(crc, localOffset + 14);
      }
      return buffer;
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`Entrée absente du fixture : ${target}`);
}

test('parseJournalImportPayload accepte Markdown texte/data URL et refuse les formats invalides', () => {
  assert.deepEqual(parseJournalImportPayload({ name: 'note.md', content: '\uFEFF# Titre' }), {
    kind: 'markdown', name: 'note.md', content: '# Titre',
  });
  const fromDataUrl = parseJournalImportPayload({
    name: 'note.markdown',
    dataUrl: `data:text/markdown;charset=utf-8;base64,${Buffer.from('Bonjour').toString('base64')}`,
  });
  assert.equal(fromDataUrl.content, 'Bonjour');
  assert.throws(() => parseJournalImportPayload({ name: 'note.txt', content: 'x' }), /Format invalide/);
  assert.throws(() => parseJournalImportPayload({ name: 'note.md' }), /Contenu Markdown requis/);
  assert.throws(() => parseJournalImportPayload({ name: 'archive.zip', dataUrl: 'data:application/zip;base64,!!!' }), /data URL base64|base64 illisible/);
  assert.throws(() => parseJournalImportPayload({ name: 'long.md', content: 'x'.repeat(100001) }), /100000/);
});

test('normalizeArchivePath refuse les traversées et accepte les chemins relatif normalisés', () => {
  assert.equal(normalizeArchivePath('chapter/./one.md'), 'chapter/one.md');
  assert.equal(normalizeArchivePath('chapter\\one.md'), 'chapter/one.md');
  for (const value of ['../secret.md', 'chapter/../../secret.md', '/absolute.md', 'C:\\secret.md', 'bad\0.md']) {
    assert.throws(() => normalizeArchivePath(value), /Chemin invalide/, value);
  }
});

test('rewriteMarkdownImages réécrit seulement les images locales et préserve le code et les liens', () => {
  const urls = new Map([
    ['images/pixel.png', '/api/rooms/room/uploads/pixel.png'],
    ['assets/space image.png', '/api/rooms/room/uploads/space.png'],
  ]);
  const source = [
    '![inline](../images/pixel.png)',
    '![space](../assets/space%20image.png)',
    '![angle](<../assets/space image.png> "titre")',
    '![external](https://example.com/pixel.png)',
    '![reference][pixel]',
    '',
    '[pixel]: ../images/pixel.png',
    '[ordinary-link]: ../images/pixel.png',
    '[ordinary-link]',
    '`<img src="../images/pixel.png">` and `![code](../images/pixel.png)`',
    '```md',
    '![code-block](../images/pixel.png)',
    '```',
    '<img src="../images/pixel.png" alt="pixel">',
  ].join('\n');
  const result = rewriteMarkdownImages(source, 'chapter/one.md', urls);
  assert.match(result, /!\[inline\]\(\/api\/rooms\/room\/uploads\/pixel\.png\)/);
  assert.match(result, /!\[space\]\(\/api\/rooms\/room\/uploads\/space\.png\)/);
  assert.match(result, /!\[angle\]\(<\/api\/rooms\/room\/uploads\/space\.png> "titre"\)/);
  assert.match(result, /!\[external\]\(https:\/\/example\.com\/pixel\.png\)/);
  assert.match(result, /\[pixel\]: \/api\/rooms\/room\/uploads\/pixel\.png/);
  assert.match(result, /\[ordinary-link\]: \.\.\/images\/pixel\.png/, 'un lien ordinaire ne doit pas être réécrit');
  assert.ok(result.includes('`<img src="../images/pixel.png">`'), 'le HTML dans du code inline reste intact');
  assert.ok(result.includes('`![code](../images/pixel.png)`'));
  assert.ok(result.includes('![code-block](../images/pixel.png)'));
  assert.match(result, /<img src="\/api\/rooms\/room\/uploads\/pixel\.png" alt="pixel">/);
});

test('rewriteMarkdownImages gère les parenthèses, borne le repli et neutralise les jetons sans regex catastrophique', () => {
  const urls = new Map([
    ['images/foo(1).png', '/api/rooms/room/uploads/foo.png'],
    ['images/pixel.png', '/api/rooms/room/uploads/pixel.png'],
  ]);
  assert.equal(
    rewriteMarkdownImages('![balanced](../images/foo(1).png)', 'chapter/one.md', urls),
    '![balanced](/api/rooms/room/uploads/foo.png)',
  );
  assert.equal(
    rewriteMarkdownImages('![alt `]` code](../images/pixel.png)', 'chapter/one.md', urls),
    '![alt `]` code](/api/rooms/room/uploads/pixel.png)',
    'un code span dans le texte alternatif ne casse pas la destination',
  );
  assert.equal(
    rewriteMarkdownImages('![outside](../outside/pixel.png)', 'chapter/one.md', urls),
    '![outside](../outside/pixel.png)',
    'un chemin relatif ne doit pas utiliser le repli par nom de fichier',
  );
  assert.equal(
    rewriteMarkdownImages('![bare](pixel.png)', 'chapter/one.md', urls),
    '![bare](/api/rooms/room/uploads/pixel.png)',
  );
  assert.equal(
    rewriteMarkdownImages('![api](/api/rooms/room/uploads/pixel.png?token=secret&foo=1)', 'chapter/one.md', urls),
    '![api](/api/rooms/room/uploads/pixel.png?foo=1)',
  );
  const malformed = `![bad](images/foo${'\\'.repeat(1000)}`;
  const started = Date.now();
  assert.equal(rewriteMarkdownImages(malformed, 'chapter/one.md', urls), malformed);
  assert.ok(Date.now() - started < 1000, 'une destination malformée ne doit pas bloquer la boucle d’événements');
});

test('rewriteMarkdownImages convertit les embeds Obsidian sans toucher au code', () => {
  const target = 'tokenizer-pc-images-isabelle_dornfeld.Avatar.webp';
  const urls = new Map([
    [`zz_asset-files/${target}`, '/api/rooms/room/uploads/avatar.webp'],
    ['zz_asset-files/literal.webp?123', '/api/rooms/room/uploads/literal.webp'],
  ]);
  const source = [
    `![[${target}?1746037569717]]`,
    `![[zz_asset-files/${target}?1746037569717|Isabelle]]`,
    '![[literal.webp?123]]',
    `\`![[${target}]]\``,
    `\`\`\`md\n![[${target}]]\n\`\`\``,
  ].join('\n\n');
  const result = rewriteMarkdownImages(source, 'journal/one.md', urls);
  assert.equal((result.match(/\/api\/rooms\/room\/uploads\/avatar\.webp/g) || []).length, 2);
  assert.match(result, /!\[Isabelle\]\(\/api\/rooms\/room\/uploads\/avatar\.webp\)/);
  assert.match(result, /!\[\]\(\/api\/rooms\/room\/uploads\/literal\.webp\)/);
  assert.ok(result.includes(`\`![[${target}]]\``));
  assert.ok(result.includes(`\`\`\`md\n![[${target}]]\n\`\`\``));
  assert.equal(result.includes('1746037569717'), false);

  const ambiguous = new Map([
    ['a/shared.webp', '/api/rooms/room/uploads/a.webp'],
    ['b/shared.webp', '/api/rooms/room/uploads/b.webp'],
  ]);
  assert.equal(rewriteMarkdownImages('![[shared.webp]]', 'journal.md', ambiguous), '![[shared.webp]]');
});

test('importJournal uploade les data URL image et retire les jetons des URL API', async () => {
  const dataUrl = `data:image/png;base64,${PNG_BASE64}`;
  const result = await importJournal('embedded-room', {
    name: 'embedded.md',
    content: `![pixel](${dataUrl})\n![api](/api/rooms/embedded-room/uploads/existing.png?token=secret&foo=1)`,
  }, { author: 'Alice' });
  assert.equal(result.imageCount, 1);
  assert.equal(result.notes[0].content.includes('data:image'), false);
  assert.equal(result.notes[0].content.includes('token='), false);
  assert.match(result.notes[0].content, /!\[pixel\]\(\/api\/rooms\/embedded-room\/uploads\/[a-z0-9-]{36}\.png\)/);
  assert.match(result.notes[0].content, /!\[api\]\(\/api\/rooms\/embedded-room\/uploads\/existing\.png\?foo=1\)/);
  flush();
  const persisted = JSON.parse(fs.readFileSync(path.join(directory, 'embedded-room.json'), 'utf8'));
  assert.equal(JSON.stringify(persisted).includes('data:image'), false);
  assert.equal(JSON.stringify(persisted).includes('token=secret'), false);
});

test('importJournal crée un Markdown seul puis un dossier ZIP avec ses images', async () => {
  const single = await importJournal('single-room', { name: 'Mon journal.md', content: '# Bonjour' }, { author: 'Alice' });
  assert.equal(single.folder, null);
  assert.equal(single.notes.length, 1);
  assert.equal(single.notes[0].title, 'Mon journal');
  assert.equal(single.notes[0].content, '# Bonjour');
  assert.equal(single.notes[0].author, 'Alice');
  assert.equal(single.imageCount, 0);

  const result = await importJournal('zip-room', {
    name: 'Campagne.zip',
    dataUrl: zipDataUrl({
      'chapter/one.md': strToU8('# Un\n\n![pixel](../images/pixel.png)'),
      'chapter/two.markdown': strToU8('Deux'),
      'chapter/empty.md': strToU8(''),
      'images/pixel.png': png,
      'README.txt': strToU8('ignored'),
    }),
  }, { isGm: true, author: 'MJ' });
  assert.equal(result.notes.length, 3);
  assert.equal(result.folder.name, 'Campagne');
  assert.deepEqual(result.folder.itemIds, result.notes.map((note) => note.id));
  assert.equal(result.imageCount, 1);
  assert.equal(result.ignoredCount, 1);
  assert.match(result.notes[0].content, /!\[pixel\]\(\/api\/rooms\/zip-room\/uploads\/[a-z0-9-]{36}\.png\)/);
  assert.equal(result.notes[2].content, '', 'un Markdown vide reste importable avec son titre');
  const room = getRoom('zip-room');
  assert.equal(room.notes.filter((note) => result.notes.some((imported) => imported.id === note.id)).length, 3);
  assert.equal(room.journalFolders.length, 1);
  const imageUrl = result.notes[0].content.match(/\(\/api\/[^)]+\)/)[0].slice(1, -1);
  const resolved = getRoomUpload(directory, 'zip-room', imageUrl.split('/').pop());
  assert.deepEqual(fs.readFileSync(resolved.filePath), png);
  flush();
  const persisted = JSON.parse(fs.readFileSync(path.join(directory, 'zip-room.json'), 'utf8'));
  assert.equal(JSON.stringify(persisted).includes('data:image'), false);
});

test('importJournal résout les embeds Obsidian avec cache-buster et dossier zz_asset-files', async () => {
  const roomId = 'obsidian-zip-room';
  const target = 'tokenizer-pc-images-isabelle_dornfeld.Avatar.webp';
  const literal = 'literal.webp?123';
  const result = await importJournal(roomId, {
    name: 'Obsidian.zip',
    dataUrl: zipDataUrl({
      'journal/one.md': strToU8(`# Isabelle\n\n![[${target}?1746037569717]]\n\n![[zz_asset-files/${target}?1746037569717|Portrait]]`),
      'journal/two.md': strToU8(`![[${literal}]]`),
      [`zz_asset-files/${target}`]: png,
      [`zz_asset-files/${literal}`]: png,
    }),
  }, { isGm: true, author: 'MJ' });
  assert.equal(result.notes.length, 2);
  assert.equal(result.imageCount, 2, 'les entrées avec et sans query littéral sont reconnues');
  const first = result.notes.find((note) => note.title === 'one');
  const second = result.notes.find((note) => note.title === 'two');
  assert.ok(first && second);
  assert.equal(/!\[\[/.test(first.content), false);
  assert.equal(first.content.includes('1746037569717'), false);
  assert.match(first.content, /!\[\]\(\/api\/rooms\/obsidian-zip-room\/uploads\/[a-z0-9-]{36}\.webp\)/);
  assert.match(first.content, /!\[Portrait\]\(\/api\/rooms\/obsidian-zip-room\/uploads\/[a-z0-9-]{36}\.webp\)/);
  assert.match(second.content, /!\[\]\(\/api\/rooms\/obsidian-zip-room\/uploads\/[a-z0-9-]{36}\.webp\)/);
  assert.equal(/!\[\[/.test(second.content), false);
  assert.equal(second.content.includes('?123'), false);
  const urls = `${first.content}\n${second.content}`.match(/\/api\/rooms\/obsidian-zip-room\/uploads\/[a-z0-9-]+\.webp/g) || [];
  assert.equal(new Set(urls).size, 2);
  for (const url of new Set(urls)) {
    const resolved = getRoomUpload(directory, roomId, url.split('/').pop());
    assert.deepEqual(fs.readFileSync(resolved.filePath), png);
  }
  flush();
  const persisted = JSON.parse(fs.readFileSync(path.join(directory, `${roomId}.json`), 'utf8'));
  const imported = persisted.notes.filter((note) => result.notes.some((entry) => entry.id === note.id));
  assert.equal(imported.some((note) => /!\[\[/.test(note.content)), false);
  assert.equal(imported.some((note) => note.content.includes('1746037569717')), false);
});

test('importJournal applique les droits MJ et ne laisse pas de mutation ou image partielle après erreur', async () => {
  const before = getRoom('atomic-room');
  await assert.rejects(importJournal('atomic-room', {
    name: 'archive.zip',
    dataUrl: zipDataUrl({ 'one.md': strToU8('one') }),
  }, { isGm: false }), /réservé au Maître du jeu/);
  assert.equal(getRoom('atomic-room').revision, before.revision);

  await assert.rejects(importJournal('atomic-room', {
    name: 'archive.zip',
    dataUrl: zipDataUrl({ 'images/pixel.png': png }),
  }, { isGm: true }), /Aucun fichier Markdown/);
  assert.equal(getRoom('atomic-room').revision, before.revision);

  // Le Markdown dépasse la limite de caractères après l'upload de l'image :
  // le nettoyage doit supprimer le fichier récemment écrit et conserver la salle.
  await assert.rejects(importJournal('atomic-room', {
    name: 'archive.zip',
    dataUrl: zipDataUrl({
      'one.md': strToU8('x'.repeat(100001)),
      'images/pixel.png': png,
    }),
  }, { isGm: true }), /100000/);
  assert.equal(getRoom('atomic-room').revision, before.revision);
  const uploadsDirectory = path.join(directory, 'uploads', 'atomic-room');
  assert.equal(fs.existsSync(uploadsDirectory) ? fs.readdirSync(uploadsDirectory).length : 0, 0);

  await assert.rejects(importJournal('atomic-room', {
    name: 'archive.zip',
    dataUrl: zipDataUrl({ '../escape.md': strToU8('escape') }),
  }, { isGm: true }), /Chemin invalide/);
});

test('importJournal refuse un 101e dossier sans créer de notes orphelines', async () => {
  const roomId = 'folder-cap-room';
  for (let index = 0; index < 100; index += 1) {
    createJournalFolder(roomId, `Dossier ${index}`, { isGm: true });
  }
  assert.throws(() => createJournalFolder(roomId, 'Dossier de trop', { isGm: true }), /100 dossiers/);
  const before = getRoom(roomId);
  await assert.rejects(importJournal(roomId, {
    name: 'overflow.zip',
    dataUrl: zipDataUrl({ 'one.md': strToU8('one') }),
  }, { isGm: true }), /100 dossiers/);
  const after = getRoom(roomId);
  assert.equal(after.journalFolders.length, 100);
  assert.equal(after.notes.length, before.notes.length);
  assert.equal(after.revision, before.revision);
});

test('importJournal nettoie les data URL et credentials dans tous les types d’URL', async () => {
  const result = await importJournal('url-cleanup-room', {
    name: 'urls.md',
    content: [
      `![upper](DATA:image/png;base64,${PNG_BASE64})`,
      '[lien](/api/rooms/url-cleanup-room/uploads/existing.png?%74oken=secret&foo=1)',
      '[unused]: /api/rooms/url-cleanup-room/uploads/existing.png?access_token=secret',
      '<a href="/api/rooms/url-cleanup-room/uploads/existing.png?key=secret">lien HTML</a>',
    ].join('\n\n'),
  }, { author: 'Alice' });
  const content = result.notes[0].content;
  assert.equal(result.imageCount, 1, 'la data URL avec casse mixte est uploadée');
  assert.equal(/data:image/i.test(content), false);
  assert.equal(/token|access_token|key=secret/i.test(content), false, content);
  assert.match(content, /\[lien\]\(\/api\/rooms\/url-cleanup-room\/uploads\/existing\.png\?foo=1\)/);
  assert.match(content, /\[unused\]: \/api\/rooms\/url-cleanup-room\/uploads\/existing\.png/);
  assert.match(content, /<a href="\/api\/rooms\/url-cleanup-room\/uploads\/existing\.png">/);
});

test('importJournal refuse les tailles forgées et les CRC invalides sans mutation', async () => {
  const roomId = 'forged-zip-room';
  const before = getRoom(roomId);
  const files = { 'one.md': strToU8('# Contenu complet qui ne doit pas être tronqué') };
  const forgedSize = forgeZipEntry(files, 'one.md', { originalSize: 2 });
  await assert.rejects(importJournal(roomId, {
    name: 'forged.zip', dataUrl: bufferZipDataUrl(forgedSize),
  }, { isGm: true }), /incohérente|incohérentes|ZIP invalide/i);
  assert.equal(getRoom(roomId).revision, before.revision);

  const forgedCrc = forgeZipEntry(files, 'one.md', { crc: 0 });
  await assert.rejects(importJournal(roomId, {
    name: 'forged.zip', dataUrl: bufferZipDataUrl(forgedCrc),
  }, { isGm: true }), /CRC/i);
  assert.equal(getRoom(roomId).revision, before.revision);
  assert.equal(getRoom(roomId).notes.length, before.notes.length);
});

test('importJournal revérifie les droits après la décompression asynchrone', async () => {
  const roomId = 'stale-authorization-room';
  const before = getRoom(roomId);
  let checks = 0;
  await assert.rejects(importJournal(roomId, {
    name: 'stale.zip',
    dataUrl: zipDataUrl({ 'one.md': strToU8('one'), 'images/pixel.png': png }),
  }, {
    isGm: true,
    reauthorize: () => { checks += 1; return checks === 1; },
  }), /réservé au Maître du jeu/);
  assert.equal(checks, 2, 'le droit est contrôlé avant et après await');
  assert.equal(getRoom(roomId).revision, before.revision);
  assert.equal(getRoom(roomId).notes.length, before.notes.length);
});

test('importJournal préserve un gros fichier décompressé par le worker', async () => {
  const roomId = 'large-worker-room';
  const large = randomBytes(400000);
  const result = await importJournal(roomId, {
    name: 'large.zip',
    dataUrl: zipDataUrl({
      'one.md': strToU8('![large](images/large.png)'),
      'images/large.png': large,
    }),
  }, { isGm: true });
  assert.equal(result.imageCount, 1);
  const imageUrl = result.notes[0].content.match(/\(\/api\/[^)]+\)/)[0].slice(1, -1);
  const resolved = getRoomUpload(directory, roomId, imageUrl.split('/').pop());
  assert.deepEqual(fs.readFileSync(resolved.filePath), large);
});

test('importJournal rejette un flux DEFLATE tronqué sans rester en attente', async () => {
  const files = {
    'one.md': strToU8('one'),
    'images/large.png': randomBytes(400000),
  };
  const truncated = forgeZipEntry(files, 'images/large.png', { compressedSize: 1000 });
  await assert.rejects(importJournal('truncated-worker-room', {
    name: 'truncated.zip', dataUrl: bufferZipDataUrl(truncated),
  }, { isGm: true }), /ZIP|tronqué|illisible|incohérente|CRC/i);
});
