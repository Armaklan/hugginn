/** Logique pure du panel Musique : volume local persistant, nom de piste par
 *  défaut et formatage, extraite du composant pour rester testable. */

export const DEFAULT_MUSIC_VOLUME = 0.7;
export const MUSIC_MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 Mo, comme la limite serveur

const storageKey = (userId: string) => `hugginn.music-volume.v1:${userId}`;

/** Borné dans [0, 1] ; toute valeur invalide retombe sur le défaut. */
export function clampVolume(value: unknown, fallback = DEFAULT_MUSIC_VOLUME): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(0, Math.min(1, numeric));
}

export function loadMusicVolume(storage: Pick<Storage, 'getItem'>, userId: string): number {
  try {
    const raw = storage.getItem(storageKey(userId));
    if (raw === null) return DEFAULT_MUSIC_VOLUME;
    return clampVolume(JSON.parse(raw));
  } catch {
    return DEFAULT_MUSIC_VOLUME;
  }
}

export function saveMusicVolume(storage: Pick<Storage, 'setItem'>, userId: string, volume: number): void {
  try {
    storage.setItem(storageKey(userId), JSON.stringify(clampVolume(volume)));
  } catch {
    // Quota atteint ou stockage indisponible : le volume reste en mémoire.
  }
}

/** Nom de piste proposé à l'import : le nom du fichier sans son extension. */
export function defaultTrackName(fileName: string): string {
  const base = String(fileName || '').split(/[\\/]/).pop() || '';
  const withoutExtension = base.replace(/\.[^.]+$/, '');
  return (withoutExtension || base).trim().slice(0, 120);
}

/** Vrai si le fichier est un audio exploitable (type MIME audio/*). */
export function isAudioFile(file: Pick<File, 'type'>): boolean {
  return typeof file.type === 'string' && file.type.startsWith('audio/');
}

/** Taille lisible pour la liste des pistes (ex. « 3,4 Mo »). */
export function formatTrackSize(bytes: number): string {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value < 1024) return `${value} o`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1).replace('.', ',')} Ko`;
  return `${(value / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
}
