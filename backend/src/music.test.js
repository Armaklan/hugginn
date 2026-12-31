import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hugginn-music-'));
process.env.DATA_DIR = directory;
const store = await import('./store.js');
const { normalizeRoom, projectRoom } = await import('./roomModel.js');

// Minuscules charges audio factices mais valides (data URL base64).
const dataUrl = (mime = 'audio/mpeg', payload = 'QUJD') => `data:${mime};base64,${payload}`;
const admin = { id: 'admin-1', role: 'admin', displayName: 'Chef' };
const player = { id: 'user-1', role: 'user', displayName: 'Alice' };

test('ajout de musique : nom libre, métadonnées et persistance', () => {
  const roomId = 'music-unit';
  store.ensureRoom(roomId, 'Campagne test');
  const track = store.addMusicTrack(roomId, { name: 'Ambiance crypte', dataUrl: dataUrl() }, 'Chef');
  assert.ok(track.id);
  assert.equal(track.name, 'Ambiance crypte');
  assert.equal(track.mimeType, 'audio/mpeg');
  assert.equal(track.addedBy, 'Chef');
  assert.ok(track.size > 0);
  assert.equal(track.dataUrl, undefined, 'la projection ne doit pas exposer la data URL');

  const state = store.getRoom(roomId);
  assert.equal(state.musicTracks.length, 1);
  assert.equal(state.musicTracks[0].dataUrl, dataUrl(), 'la data URL est conservée côté serveur');

  store.flush();
  const saved = JSON.parse(fs.readFileSync(path.join(directory, roomId + '.json'), 'utf8'));
  assert.equal(saved.musicTracks.length, 1);
  assert.equal(saved.musicTracks[0].name, 'Ambiance crypte');
});

test('validation des fichiers audio : type, taille et nom requis', () => {
  const roomId = 'music-unit';
  assert.throws(() => store.addMusicTrack(roomId, { name: 'X', dataUrl: 'data:image/png;base64,QUJD' }), /Format audio invalide/);
  assert.throws(() => store.addMusicTrack(roomId, { name: 'X', dataUrl: 'not-a-data-url' }), /Format audio invalide|10 Mo maximum/);
  assert.throws(() => store.addMusicTrack(roomId, { name: '  ', dataUrl: dataUrl() }), /nom de la musique est requis/);
  assert.throws(() => store.addMusicTrack(roomId, { name: 'X', dataUrl: 'data:audio/mpeg;base64,' + 'A'.repeat(14_000_001) }), /10 Mo maximum/);
  // Les variantes de types MIME audio courantes sont acceptées.
  for (const mime of ['audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/webm', 'audio/flac']) {
    const track = store.addMusicTrack(roomId, { name: mime, dataUrl: dataUrl(mime) });
    assert.equal(track.mimeType, mime);
  }
});

test('la projection de salle expose les métadonnées et la lecture, jamais la data URL', () => {
  const roomId = 'music-unit';
  const state = store.getRoom(roomId);
  const projection = projectRoom(state, player);
  assert.ok(projection.musicTracks.length > 0);
  assert.ok(projection.musicTracks.every((track) => track.dataUrl === undefined));
  assert.deepEqual(projection.musicPlayback, { trackId: null, playing: false, startedAt: null, startedBy: null });
  // Le joueur comme l'admin reçoivent la même projection musicale.
  const adminProjection = projectRoom(state, admin);
  assert.deepEqual(adminProjection.musicTracks, projection.musicTracks);
});

test('lecture diffusée : piste existante requise, arrêt et changement de piste', () => {
  const roomId = 'music-unit';
  const [first, second] = store.getRoom(roomId).musicTracks;
  assert.throws(() => store.setMusicPlayback(roomId, { trackId: 'inconnue', playing: true }), /Musique introuvable/);
  assert.throws(() => store.setMusicPlayback(roomId, { playing: true }), /Musique introuvable/);

  const playing = store.setMusicPlayback(roomId, { trackId: first.id, playing: true }, 'Chef');
  assert.equal(playing.playing, true);
  assert.equal(playing.trackId, first.id);
  assert.equal(playing.startedBy, 'Chef');
  assert.ok(playing.startedAt);

  // Changer de piste remplace la lecture courante.
  const switched = store.setMusicPlayback(roomId, { trackId: second.id, playing: true }, 'Chef');
  assert.equal(switched.trackId, second.id);

  const stopped = store.setMusicPlayback(roomId, { playing: false });
  assert.deepEqual(stopped, { trackId: null, playing: false, startedAt: null, startedBy: null });
});

test('supprimer la piste en cours de lecture arrête la diffusion', () => {
  const roomId = 'music-unit';
  const track = store.getRoom(roomId).musicTracks[0];
  store.setMusicPlayback(roomId, { trackId: track.id, playing: true }, 'Chef');
  store.deleteMusicTrack(roomId, track.id);
  const state = store.getRoom(roomId);
  assert.ok(!state.musicTracks.some((entry) => entry.id === track.id));
  assert.deepEqual(state.musicPlayback, { trackId: null, playing: false, startedAt: null, startedBy: null });
  assert.throws(() => store.deleteMusicTrack(roomId, track.id), /Musique introuvable/);
});

test('renommage d\'une musique', () => {
  const roomId = 'music-unit';
  const track = store.getRoom(roomId).musicTracks[0];
  const renamed = store.renameMusicTrack(roomId, track.id, '  Nouveau titre  ');
  assert.equal(renamed.name, 'Nouveau titre');
  assert.throws(() => store.renameMusicTrack(roomId, track.id, '   '), /nom de la musique est requis/);
  assert.throws(() => store.renameMusicTrack(roomId, 'inconnue', 'Titre'), /Musique introuvable/);
});

test('migration : une ancienne salle sans musique démarre vide et une lecture orpheline est coupée', () => {
  const legacy = normalizeRoom({ id: 'legacy', name: 'Ancienne', scenes: [{ id: 'main', name: 'Scène', visibility: 'public', board: {}, elements: [] }] });
  assert.deepEqual(legacy.musicTracks, []);
  assert.deepEqual(legacy.musicPlayback, { trackId: null, playing: false, startedAt: null, startedBy: null });

  const orphan = normalizeRoom({
    id: 'orphan',
    musicTracks: [],
    musicPlayback: { trackId: 'disparue', playing: true, startedAt: '2024-01-01T00:00:00.000Z', startedBy: 'Chef' },
    scenes: [{ id: 'main', name: 'Scène', visibility: 'public', board: {}, elements: [] }],
  });
  assert.deepEqual(orphan.musicPlayback, { trackId: null, playing: false, startedAt: null, startedBy: null });

  // Les entrées de bibliothèque invalides sont écartées à la normalisation.
  const dirty = normalizeRoom({
    id: 'dirty',
    musicTracks: [null, { id: 'ok', dataUrl: dataUrl(), name: 'Piste' }, { name: 'sans id' }],
    scenes: [{ id: 'main', name: 'Scène', visibility: 'public', board: {}, elements: [] }],
  });
  assert.equal(dirty.musicTracks.length, 1);
  assert.equal(dirty.musicTracks[0].id, 'ok');
});

test('le streaming audio relit la piste complète côté serveur', () => {
  const roomId = 'music-unit';
  const track = store.getRoom(roomId).musicTracks[0];
  const full = store.getMusicTrackAudio(roomId, track.id);
  assert.equal(full.dataUrl, dataUrl(full.mimeType));
  assert.throws(() => store.getMusicTrackAudio(roomId, 'inconnue'), /Musique introuvable/);
  const parsed = store.parseMusicDataUrl(full.dataUrl);
  assert.equal(parsed.mimeType, full.mimeType);
  assert.ok(parsed.base64.length > 0);
});
