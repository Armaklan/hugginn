import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const result = await build({
  entryPoints: [fileURLToPath(new URL('./panelShortcuts.ts', import.meta.url))],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const source = Buffer.from(result.outputFiles[0].text).toString('base64');
const { PANEL_SHORTCUTS, panelForShortcut, shortcutForPanel, visiblePanelShortcuts, isPanelAllowed } = await import(`data:text/javascript;base64,${source}`);

test('les raccourcis suivent l’ordre du rail de F1 à F8', () => {
  assert.deepEqual(PANEL_SHORTCUTS.map((entry) => entry.key), ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8']);
  assert.deepEqual(PANEL_SHORTCUTS.map((entry) => entry.panel), ['chat', 'dice', 'characters', 'journal', 'scenes', 'players', 'music', 'macro']);
});

test('la touche est résolue sans tenir compte de la casse et les autres touches sont ignorées', () => {
  assert.equal(panelForShortcut('F1'), 'chat');
  assert.equal(panelForShortcut('f6'), 'players');
  assert.equal(panelForShortcut(' F4 '), 'journal');
  assert.equal(panelForShortcut('F7'), 'music');
  assert.equal(panelForShortcut('f7'), 'music');
  assert.equal(panelForShortcut('F8'), 'macro');
  assert.equal(shortcutForPanel('music'), 'F7');
  assert.equal(shortcutForPanel('macro'), 'F8');
  // Le panel Carte n’a ni bouton rail ni raccourci : il s’ouvre depuis une carte du board.
  assert.equal(shortcutForPanel('card'), '');
  assert.equal(panelForShortcut('F9'), null);
  assert.equal(panelForShortcut('Space'), null);
  assert.equal(shortcutForPanel('dice'), 'F2');
});

test('le panel Macro est réservé au MJ : masqué du rail et interdit aux joueurs', () => {
  const macro = PANEL_SHORTCUTS.find((entry) => entry.panel === 'macro');
  assert.equal(macro.adminOnly, true);
  assert.deepEqual(visiblePanelShortcuts(false).map((entry) => entry.panel), ['chat', 'dice', 'characters', 'journal', 'scenes', 'players', 'music']);
  assert.deepEqual(visiblePanelShortcuts(true).map((entry) => entry.panel), ['chat', 'dice', 'characters', 'journal', 'scenes', 'players', 'music', 'macro']);
  assert.equal(isPanelAllowed('macro', false), false);
  assert.equal(isPanelAllowed('macro', true), true);
  // Les autres panels restent ouvrables par tous, y compris la Carte sans raccourci.
  assert.equal(isPanelAllowed('chat', false), true);
  assert.equal(isPanelAllowed('music', false), true);
  assert.equal(isPanelAllowed('card', false), true);
});
