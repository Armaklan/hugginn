import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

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

const { getBoardToolShortcut, isBoardFocused } = await loadTypeScriptModule('./boardShortcuts.ts');

function keyboard(key, overrides = {}) {
  return { key, ctrlKey: false, metaKey: false, altKey: false, ...overrides };
}

function focusFixture() {
  const dom = new JSDOM('<!doctype html><html><body><div class="board-viewport" tabindex="0"><button id="inside">Élément</button></div><button id="outside">Fiche de personnage</button></body></html>');
  const { document } = dom.window;
  return { dom, document, board: document.querySelector('.board-viewport'), inside: document.querySelector('#inside'), outside: document.querySelector('#outside') };
}

test('les raccourcis d’outils sont résolus seulement avec le focus sur le board', () => {
  const { dom, document, board, outside } = focusFixture();
  try {
    outside.focus();
    assert.equal(isBoardFocused(document), false);
    assert.equal(getBoardToolShortcut(keyboard('d'), document), null);
    assert.equal(getBoardToolShortcut(keyboard('c'), document), null);

    board.focus();
    assert.equal(isBoardFocused(document), true);
    const expected = { v: 'select', h: 'pan', d: 'draw', n: 'note', t: 'text', r: 'shape', g: 'gauge', c: 'card', l: 'link' };
    for (const [key, tool] of Object.entries(expected)) {
      assert.equal(getBoardToolShortcut(keyboard(key), document), tool, key);
      assert.equal(getBoardToolShortcut(keyboard(key.toUpperCase()), document), tool, key.toUpperCase());
    }
  } finally {
    dom.window.close();
  }
});

test('le focus sur un contrôle interne au board conserve les raccourcis', () => {
  const { dom, document, inside, outside } = focusFixture();
  try {
    inside.focus();
    assert.equal(isBoardFocused(document), true);
    assert.equal(getBoardToolShortcut(keyboard('r'), document), 'shape');
    outside.focus();
    assert.equal(isBoardFocused(document), false);
    assert.equal(getBoardToolShortcut(keyboard('r'), document), null);
  } finally {
    dom.window.close();
  }
});

test('les combinaisons Ctrl Cmd et Alt ne sont pas des raccourcis d’outils', () => {
  const { dom, document, board } = focusFixture();
  try {
    board.focus();
    for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) {
      assert.equal(getBoardToolShortcut(keyboard('d', { [modifier]: true }), document), null, modifier);
    }
    assert.equal(getBoardToolShortcut(keyboard('Entrée'), document), null);
    assert.equal(getBoardToolShortcut(keyboard('d'), null), null);
  } finally {
    dom.window.close();
  }
});
