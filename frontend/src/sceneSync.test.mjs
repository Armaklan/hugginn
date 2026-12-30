import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-scene-sync-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'sceneSync.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./sceneSync.ts', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
const { resolveInit } = await import(pathToFileURL(outfile).href);
after(() => fs.rmSync(cacheDirectory, { recursive: true, force: true }));

const room = (sceneId, activeSceneId, revision = 1) => ({ sceneId, activeSceneId, revision });

test('un init plus ancien que la révision locale est ignoré', () => {
  assert.deepEqual(resolveInit(room('b', 'a', 4), 'b', room('a', 'a', 3)), { action: 'ignore' });
});

test('un init de même révision ne remplace pas une navigation HTTP plus récente', () => {
  assert.deepEqual(resolveInit(room('b', 'a', 2), 'b', room('a', 'a', 2)), { action: 'join', sceneId: 'b' });
});

test('une activation plus récente est prioritaire sur une ancienne scène explicite', () => {
  assert.deepEqual(resolveInit(room('a', 'a', 2), 'a', room('a', 'b', 3)), { action: 'join', sceneId: 'b' });
  assert.deepEqual(resolveInit(room('a', 'a', 2), 'a', room('b', 'b', 3)), { action: 'accept' });
});

test('un init initial ou déjà aligné est accepté', () => {
  assert.deepEqual(resolveInit(null, null, room('a', 'a', 1)), { action: 'accept' });
  assert.deepEqual(resolveInit(room('a', 'a', 1), 'a', room('a', 'a', 1)), { action: 'accept' });
});
