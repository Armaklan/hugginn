import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-store-'));
process.env.DATA_DIR = directory;
const store = await import('./store.js');

test('les éléments et le board sont persistés puis relus', () => {
  const roomId = 'persistence-test';
  const initial = store.getRoom(roomId);
  assert.equal(initial.id, roomId);
  const element = store.addElement(roomId, { type: 'note', x: 10, y: 20, width: 200, height: 100, rotation: 0, data: { text: 'à conserver' } });
  store.updateElement(roomId, element.id, { x: 99, data: { text: 'modifié' } });
  store.updateBoard(roomId, { gridVisible: false });
  store.flush();
  const file = path.join(directory, roomId + '.json');
  assert.ok(fs.existsSync(file));
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.elements.find((item) => item.id === element.id).x, 99);
  assert.equal(saved.elements.find((item) => item.id === element.id).data.text, 'modifié');
  assert.equal(saved.board.gridVisible, false);
  assert.ok(saved.revision > initial.revision);
});

test('les messages, jets et personnages partagent la même salle', () => {
  const roomId = 'persistence-test';
  const message = store.addMessage(roomId, { author: 'Test', text: 'Bonjour' });
  const roll = store.addRoll(roomId, { author: 'Test', formula: '1d20', results: [12], modifier: 0, total: 12 });
  const character = store.updateCharacter(roomId, 'lyra', { hp: 17 });
  store.flush();
  const room = store.getRoom(roomId);
  assert.ok(room.messages.some((item) => item.id === message.id));
  assert.ok(room.rolls.some((item) => item.id === roll.id));
  assert.equal(room.characters.find((item) => item.id === character.id).hp, 17);
});

test('les dimensions redimensionnées et les bornes négatives sont persistées', () => {
  const roomId = 'bounds-test';
  const item = store.addElement(roomId, { type: 'image', x: 1700, y: 1200, width: 100, height: 100, rotation: 0, data: {} });
  store.updateElement(roomId, item.id, { x: -400, y: -250, width: 320, height: 180 });
  store.flush();
  const saved = JSON.parse(fs.readFileSync(path.join(directory, roomId + '.json'), 'utf8'));
  const savedElement = saved.elements.find((entry) => entry.id === item.id);
  assert.equal(savedElement.width, 320);
  assert.equal(savedElement.height, 180);
  assert.equal(saved.board.bounds.minX, -480);
  assert.equal(saved.board.bounds.minY, -330);
  // L’extension initiale à droite reste conservée après le déplacement retour.
  assert.equal(saved.board.bounds.maxX, 1880);
  assert.equal(saved.board.bounds.maxY, 1380);
});

test('les identifiants de salle dangereux sont refusés', () => {
  assert.throws(() => store.getRoom('../secret'), /invalide/);
});
