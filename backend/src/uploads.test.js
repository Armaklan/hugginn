import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-uploads-'));
process.env.DATA_DIR = directory;
const store = await import('./store.js');
const { saveRoomUpload, getRoomUpload, parseImageDataUrl, migrateImageDataUrls, isImageDataUrl, UPLOAD_MAX_SIZE } = await import('./uploads.js');

// Plus petit PNG valide (1×1 transparent).
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const pngDataUrl = `data:image/png;base64,${PNG_BASE64}`;
const pngBuffer = Buffer.from(PNG_BASE64, 'base64');

test('parseImageDataUrl : types acceptés, refus des autres formats et des tailles excessives', () => {
  const { mimeType, buffer } = parseImageDataUrl(pngDataUrl);
  assert.equal(mimeType, 'image/png');
  assert.deepEqual(buffer, pngBuffer);
  for (const mime of ['image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']) {
    assert.equal(parseImageDataUrl(`data:${mime};base64,QUJD`).mimeType, mime);
  }
  assert.throws(() => parseImageDataUrl('data:audio/mpeg;base64,QUJD'), /Format image invalide/);
  assert.throws(() => parseImageDataUrl('data:text/html;base64,PHNjcmlwdD4='), /Format image invalide/);
  assert.throws(() => parseImageDataUrl('https://example.com/x.png'), /10 Mo maximum|Format image invalide/);
  assert.throws(() => parseImageDataUrl('data:image/png;base64,'), /Format image invalide|Image vide/);
  assert.throws(() => parseImageDataUrl('data:image/png;base64,' + 'A'.repeat(14_000_001)), /10 Mo maximum/);
  assert.throws(() => parseImageDataUrl(`data:image/png;base64,${Buffer.alloc(UPLOAD_MAX_SIZE + 1).toString('base64')}`), /10 Mo maximum/);
  assert.equal(isImageDataUrl(pngDataUrl), true);
  assert.equal(isImageDataUrl('/api/rooms/x/uploads/y.png'), false);
  assert.equal(isImageDataUrl(undefined), false);
});

test('saveRoomUpload : fichier écrit sur disque et URL standard retournée', () => {
  const upload = saveRoomUpload(directory, 'aldor', { name: '  Carte du donjon  ', dataUrl: pngDataUrl });
  assert.match(upload.id, /^[a-z0-9-]{36}$/);
  assert.equal(upload.url, `/api/rooms/aldor/uploads/${upload.id}.png`);
  assert.equal(upload.name, 'Carte du donjon');
  assert.equal(upload.mimeType, 'image/png');
  assert.equal(upload.size, pngBuffer.length);
  const saved = fs.readFileSync(path.join(directory, 'uploads', 'aldor', `${upload.id}.png`));
  assert.deepEqual(saved, pngBuffer);

  // Nom facultatif : repli « Image ».
  const unnamed = saveRoomUpload(directory, 'aldor', { dataUrl: pngDataUrl });
  assert.equal(unnamed.name, 'Image');

  // Identifiant de salle invalide refusé.
  assert.throws(() => saveRoomUpload(directory, '../secret', { dataUrl: pngDataUrl }), /Identifiant de salle invalide/);
});

test('getRoomUpload : sert le fichier, refuse les noms invalides et les absents', () => {
  const upload = saveRoomUpload(directory, 'aldor', { dataUrl: pngDataUrl });
  const fileName = upload.url.split('/').pop();
  const resolved = getRoomUpload(directory, 'aldor', fileName);
  assert.equal(resolved.mimeType, 'image/png');
  assert.deepEqual(fs.readFileSync(resolved.filePath), pngBuffer);

  for (const bad of ['../aldor.json', '..%2faldor.json', 'a/b.png', 'x.exe', '.png', 'UPPER.PNG', '']) {
    assert.throws(() => getRoomUpload(directory, 'aldor', bad), (error) => error.status === 404, `nom refusé : ${bad}`);
  }
  assert.throws(() => getRoomUpload(directory, 'aldor', '00000000-0000-0000-0000-000000000000.png'), (error) => error.status === 404);
  assert.throws(() => getRoomUpload(directory, '../secret', fileName), /Identifiant de salle invalide/);
});

test('migrateImageDataUrls : extrait les images des éléments et du fond, ignore le reste', () => {
  const roomId = 'migrate-unit';
  const state = {
    scenes: [{
      id: 'main',
      board: { background: pngDataUrl },
      elements: [
        { id: 'img-1', type: 'image', data: { image: pngDataUrl, label: 'Tableau' } },
        { id: 'tok-1', type: 'token', data: { image: `data:image/webp;base64,${PNG_BASE64}` } },
        { id: 'note-1', type: 'note', data: { text: pngDataUrl } }, // texte : intact
        { id: 'img-2', type: 'image', data: { image: '/api/rooms/x/uploads/deja.png' } }, // déjà une URL : intact
        { id: 'img-3', type: 'image', data: { image: 'data:image/png;base64,!!!pas-du-base64!!!' } }, // illisible : conservé
      ],
    }],
    musicTracks: [{ id: 'm1', dataUrl: 'data:audio/mpeg;base64,QUJD' }], // musique : intacte
    characters: [{ id: 'c1', avatar: pngDataUrl }], // avatar : intact
  };
  const migrated = migrateImageDataUrls(directory, roomId, state);
  assert.equal(migrated, 3, 'fond + image + jeton');
  const scene = state.scenes[0];
  assert.match(scene.board.background, new RegExp(`^/api/rooms/${roomId}/uploads/[a-z0-9-]{36}\\.png$`));
  assert.match(scene.elements[0].data.image, new RegExp(`^/api/rooms/${roomId}/uploads/[a-z0-9-]{36}\\.png$`));
  assert.match(scene.elements[1].data.image, new RegExp(`^/api/rooms/${roomId}/uploads/[a-z0-9-]{36}\\.webp$`));
  assert.equal(scene.elements[2].data.text, pngDataUrl, 'le texte d’une note n’est pas touché');
  assert.equal(scene.elements[3].data.image, '/api/rooms/x/uploads/deja.png');
  assert.equal(scene.elements[3].data.image.startsWith('data:'), false);
  assert.equal(scene.elements[4].data.image, 'data:image/png;base64,!!!pas-du-base64!!!', 'data URL illisible conservée');
  assert.equal(state.musicTracks[0].dataUrl, 'data:audio/mpeg;base64,QUJD', 'les musiques ne sont pas migrées');
  assert.equal(state.characters[0].avatar, pngDataUrl, 'les avatars ne sont pas migrés');

  // Les fichiers extraits sont bien sur disque et servis par getRoomUpload.
  for (const owner of [scene.board, scene.elements[0].data, scene.elements[1].data]) {
    const fileName = owner.background || owner.image;
    const resolved = getRoomUpload(directory, roomId, fileName.split('/').pop());
    assert.ok(fs.statSync(resolved.filePath).size > 0);
  }
  // Seconde passe : plus rien à migrer.
  assert.equal(migrateImageDataUrls(directory, roomId, state), 0);
});

test('store : la lecture d’une salle migre les data URL et allège le JSON persisté', () => {
  const roomId = 'migrate-load';
  store.ensureRoom(roomId, 'Campagne migration');
  store.flush(); // ensureRoom ne persiste qu’en différé : on force l’écriture.
  const sceneId = store.getRoom(roomId).activeSceneId;
  // On réinjecte une data URL « historique » directement dans le fichier.
  const file = path.join(directory, `${roomId}.json`);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const scene = raw.scenes.find((entry) => entry.id === sceneId);
  scene.elements.push({ id: 'legacy-image', type: 'image', x: 0, y: 0, width: 100, height: 100, rotation: 0, z: 1, data: { image: pngDataUrl, label: 'Ancienne' } });
  scene.board.background = pngDataUrl;
  fs.writeFileSync(file, JSON.stringify(raw));

  // Nouvelle instance de store ? Non : on vide le cache en rechargeant via un
  // identifiant frais — getRoom relit le fichier puisque la salle n'est pas
  // en mémoire sous ce nom.
  const freshRoomId = 'migrate-load-fresh';
  fs.copyFileSync(file, path.join(directory, `${freshRoomId}.json`));
  const loaded = store.getRoom(freshRoomId);
  const loadedScene = loaded.scenes.find((entry) => entry.id === sceneId);
  const image = loadedScene.elements.find((entry) => entry.id === 'legacy-image');
  assert.match(image.data.image, new RegExp(`^/api/rooms/${freshRoomId}/uploads/[a-z0-9-]{36}\\.png$`));
  assert.match(loadedScene.board.background, new RegExp(`^/api/rooms/${freshRoomId}/uploads/`));

  store.flush();
  const persisted = JSON.parse(fs.readFileSync(path.join(directory, `${freshRoomId}.json`), 'utf8'));
  const persistedScene = persisted.scenes.find((entry) => entry.id === sceneId);
  assert.equal(JSON.stringify(persisted).includes('data:image'), false, 'le JSON persisté ne contient plus de data URL image');
  assert.match(persistedScene.elements.find((entry) => entry.id === 'legacy-image').data.image, /^\/api\/rooms\//);
});

test('store : une data URL introduite par une mutation est extraite vers le disque', () => {
  const roomId = 'migrate-mutation';
  store.ensureRoom(roomId, 'Campagne mutation');
  const sceneId = store.getRoom(roomId).activeSceneId;
  const element = store.addElement(roomId, { type: 'image', x: 10, y: 10, width: 100, height: 100, rotation: 0, data: { image: pngDataUrl, label: 'Collée' } }, sceneId);
  const stored = store.getRoom(roomId).scenes.find((scene) => scene.id === sceneId).elements.find((entry) => entry.id === element.id);
  assert.match(stored.data.image, new RegExp(`^/api/rooms/${roomId}/uploads/[a-z0-9-]{36}\\.png$`), 'la salle en mémoire référence l’URL standard');
  const resolved = getRoomUpload(directory, roomId, stored.data.image.split('/').pop());
  assert.deepEqual(fs.readFileSync(resolved.filePath), pngBuffer);

  // Idem via un patch (champ image collé dans la modale d'édition).
  const note = store.addElement(roomId, { type: 'image', x: 0, y: 0, width: 50, height: 50, rotation: 0, data: { image: '' } }, sceneId);
  store.updateElement(roomId, note.id, { data: { image: pngDataUrl } }, sceneId);
  const patched = store.getRoom(roomId).scenes.find((scene) => scene.id === sceneId).elements.find((entry) => entry.id === note.id);
  assert.match(patched.data.image, new RegExp(`^/api/rooms/${roomId}/uploads/`));
});
