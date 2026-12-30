import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const cacheDirectory = fileURLToPath(new URL('../node_modules/.cache/hugginn-panel-layout-tests/', import.meta.url));
fs.mkdirSync(cacheDirectory, { recursive: true });
const outfile = path.join(cacheDirectory, 'panelLayout.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./panelLayout.ts', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
const {
  clampPanelRect, movePanelRect, resizePanelRect,
  loadPanelLayouts, savePanelLayouts,
  PANEL_MIN_WIDTH, PANEL_MIN_HEIGHT, PANEL_MARGIN,
} = await import(pathToFileURL(outfile).href);
after(() => { fs.rmSync(cacheDirectory, { recursive: true, force: true }); });

const rect = { x: 100, y: 100, width: 300, height: 400 };

test('déplacer un panneau applique le delta sans sortir du conteneur', () => {
  assert.deepEqual(movePanelRect(rect, 50, 40, 1000, 800), { x: 150, y: 140, width: 300, height: 400 });
  assert.deepEqual(movePanelRect(rect, 10000, 10000, 1000, 800), { x: 700, y: 400, width: 300, height: 400 });
  assert.deepEqual(movePanelRect(rect, -10000, -10000, 1000, 800), { x: 0, y: 0, width: 300, height: 400 });
});

test('redimensionner respecte les minimums et les bords du conteneur', () => {
  assert.deepEqual(resizePanelRect(rect, 200, 100, 1000, 800), { x: 100, y: 100, width: 500, height: 500 });
  const shrunk = resizePanelRect(rect, -10000, -10000, 1000, 800);
  assert.equal(shrunk.width, PANEL_MIN_WIDTH);
  assert.equal(shrunk.height, PANEL_MIN_HEIGHT);
  // Le bord droit et le bord bas ne sont jamais dépassés.
  const grown = resizePanelRect(rect, 10000, 10000, 1000, 800);
  assert.equal(grown.width, 1000 - rect.x - PANEL_MARGIN);
  assert.equal(grown.height, 800 - rect.y - PANEL_MARGIN);
  assert.equal(grown.x, rect.x);
  assert.equal(grown.y, rect.y);
});

test('une position sauvegardée hors écran ou trop grande est ramenée dans la fenêtre', () => {
  const clamped = clampPanelRect({ x: 5000, y: -200, width: 2000, height: 50 }, 1000, 800);
  assert.equal(clamped.width, 1000 - PANEL_MARGIN * 2);
  assert.equal(clamped.height, PANEL_MIN_HEIGHT);
  assert.equal(clamped.x, 1000 - clamped.width);
  assert.equal(clamped.y, 0);
  // Une géométrie déjà valide n'est pas modifiée.
  assert.deepEqual(clampPanelRect(rect, 1000, 800), rect);
});

test('la disposition est persistée par utilisateur et relue à l’identique', () => {
  const data = new Map();
  const storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  const layouts = { chat: rect, dice: { x: 20, y: 30, width: 320, height: 480 } };
  savePanelLayouts(storage, 'user-1', layouts);
  assert.deepEqual(loadPanelLayouts(storage, 'user-1'), layouts);
  // Un autre utilisateur ne voit pas la disposition de user-1.
  assert.deepEqual(loadPanelLayouts(storage, 'user-2'), {});
});

test('un stockage vide ou corrompu redonne une disposition par défaut', () => {
  const empty = { getItem: () => null, setItem: () => undefined };
  assert.deepEqual(loadPanelLayouts(empty, 'user-1'), {});
  const corrupted = { getItem: () => '{pas du json', setItem: () => undefined };
  assert.deepEqual(loadPanelLayouts(corrupted, 'user-1'), {});
  const array = { getItem: () => '[1,2,3]', setItem: () => undefined };
  assert.deepEqual(loadPanelLayouts(array, 'user-1'), {});
});
