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

const { isApiResourceUrl, appendQueryParam } = await loadTypeScriptModule('./fileUrl.ts');

test('isApiResourceUrl ne reconnaît que les chemins /api/', () => {
  assert.equal(isApiResourceUrl('/api/rooms/aldor/uploads/x.png'), true);
  assert.equal(isApiResourceUrl('/avatars/lyra.svg'), false);
  assert.equal(isApiResourceUrl('/assets/chest.svg'), false);
  assert.equal(isApiResourceUrl('https://example.com/api/x.png'), false, 'une URL externe ne doit jamais recevoir le jeton');
  assert.equal(isApiResourceUrl('data:image/png;base64,QUJD'), false);
  assert.equal(isApiResourceUrl(''), false);
  assert.equal(isApiResourceUrl(undefined), false);
  assert.equal(isApiResourceUrl(null), false);
});

test('appendQueryParam gère le ? et le & existants et encode les valeurs', () => {
  assert.equal(appendQueryParam('/api/x.png', 'token', 'abc'), '/api/x.png?token=abc');
  assert.equal(appendQueryParam('/api/x.png?foo=1', 'token', 'abc'), '/api/x.png?foo=1&token=abc');
  assert.equal(appendQueryParam('/api/x.png', 'token', 'a b&c=d'), '/api/x.png?token=a%20b%26c%3Dd');
});
