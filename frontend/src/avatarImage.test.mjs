import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-avatar-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'avatarImage.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./avatarImage.ts', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
const { validateAvatarFile, AVATAR_MAX_FILE_SIZE } = await import(pathToFileURL(outfile).href);

after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); });

test('validateAvatarFile accepte les formats image courants sous 2 Mo', () => {
  for (const type of ['image/png', 'image/jpeg', 'image/webp', 'image/gif']) {
    assert.equal(validateAvatarFile({ type, size: 1024 }), null, type);
  }
  assert.equal(validateAvatarFile({ type: 'image/png', size: AVATAR_MAX_FILE_SIZE }), null, 'limite exacte acceptée');
});

test('validateAvatarFile refuse les autres formats, les fichiers vides et les images trop lourdes', () => {
  assert.match(validateAvatarFile({ type: 'text/plain', size: 1024 }), /Format image/);
  assert.match(validateAvatarFile({ type: 'image/svg+xml', size: 1024 }), /Format image/);
  assert.match(validateAvatarFile({ type: 'application/pdf', size: 1024 }), /Format image/);
  assert.match(validateAvatarFile({ type: 'image/png', size: 0 }), /vide/);
  assert.match(validateAvatarFile({ type: 'image/png', size: AVATAR_MAX_FILE_SIZE + 1 }), /2 Mo/);
});
