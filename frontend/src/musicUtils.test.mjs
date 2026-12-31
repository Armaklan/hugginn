import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const result = await build({
  entryPoints: [fileURLToPath(new URL('./musicUtils.ts', import.meta.url))],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const source = Buffer.from(result.outputFiles[0].text).toString('base64');
const {
  DEFAULT_MUSIC_VOLUME, MUSIC_MAX_FILE_SIZE, clampVolume,
  loadMusicVolume, saveMusicVolume, defaultTrackName, isAudioFile, formatTrackSize,
} = await import(`data:text/javascript;base64,${source}`);

const memoryStorage = () => {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    map,
  };
};

test('le volume est borné dans [0, 1] et les valeurs invalides retombent sur le défaut', () => {
  assert.equal(clampVolume(0.5), 0.5);
  assert.equal(clampVolume(-1), 0);
  assert.equal(clampVolume(2), 1);
  assert.equal(clampVolume('0.3'), 0.3);
  assert.equal(clampVolume('abc'), DEFAULT_MUSIC_VOLUME);
  assert.equal(clampVolume(NaN), DEFAULT_MUSIC_VOLUME);
  assert.equal(clampVolume(undefined), DEFAULT_MUSIC_VOLUME);
  assert.ok(MUSIC_MAX_FILE_SIZE === 10 * 1024 * 1024);
});

test('le volume est persisté par utilisateur et relu à l’identique', () => {
  const storage = memoryStorage();
  assert.equal(loadMusicVolume(storage, 'user-1'), DEFAULT_MUSIC_VOLUME);
  saveMusicVolume(storage, 'user-1', 0.25);
  assert.equal(loadMusicVolume(storage, 'user-1'), 0.25);
  // Un autre utilisateur conserve son propre réglage.
  assert.equal(loadMusicVolume(storage, 'user-2'), DEFAULT_MUSIC_VOLUME);
  // Les valeurs stockées hors bornes sont bornées à la relecture.
  storage.setItem('hugginn.music-volume.v1:user-1', '42');
  assert.equal(loadMusicVolume(storage, 'user-1'), 1);
  storage.setItem('hugginn.music-volume.v1:user-1', '{invalid json');
  assert.equal(loadMusicVolume(storage, 'user-1'), DEFAULT_MUSIC_VOLUME);
});

test('le nom de piste par défaut retire l’extension et les chemins', () => {
  assert.equal(defaultTrackName('ambiance-crypte.mp3'), 'ambiance-crypte');
  assert.equal(defaultTrackName('C:\\sons\\Theme Final.ogg'), 'Theme Final');
  assert.equal(defaultTrackName('/music/combat final.wav'), 'combat final');
  assert.equal(defaultTrackName('sans-extension'), 'sans-extension');
  assert.equal(defaultTrackName('archive.tar.gz'), 'archive.tar');
  assert.equal(defaultTrackName(''), '');
});

test('seuls les fichiers audio sont acceptés à l’import', () => {
  assert.equal(isAudioFile({ type: 'audio/mpeg' }), true);
  assert.equal(isAudioFile({ type: 'audio/ogg' }), true);
  assert.equal(isAudioFile({ type: 'image/png' }), false);
  assert.equal(isAudioFile({ type: '' }), false);
});

test('les tailles de piste sont formatées en français', () => {
  assert.equal(formatTrackSize(0), '');
  assert.equal(formatTrackSize(512), '512 o');
  assert.equal(formatTrackSize(2048), '2,0 Ko');
  assert.equal(formatTrackSize(3.5 * 1024 * 1024), '3,5 Mo');
  assert.equal(formatTrackSize(NaN), '');
});
