import fs from 'node:fs';
import path from 'node:path';
import { httpError } from './roomModel.js';

// Images du board stockées sur disque (DATA_DIR/uploads/<salle>/), référencées
// par une URL standard dans le JSON de la salle : les data URL volumineuses ne
// transitent plus dans les fichiers JSON ni dans les diffusions temps réel.
//
// Ce module n'importe pas store.js (qui l'importe pour la migration au
// chargement et à la mutation) : le répertoire de données est passé en paramètre.

const IMAGE_EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};
const EXTENSION_MIME = Object.fromEntries(Object.entries(IMAGE_EXTENSIONS).map(([mime, ext]) => [ext, mime]));
/** Limite binaire, alignée sur la limite client historique (10 Mo). */
export const UPLOAD_MAX_SIZE = 10 * 1024 * 1024;
// ≈ 10 Mo binaires en base64, pour rester sous la limite JSON de 15 Mo du serveur.
const MAX_DATA_URL_LENGTH = 14_000_000;
const DATA_URL_PATTERN = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]+)$/i;
const ROOM_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
// Nom strict (uuid + extension connue) : aucune traversée de répertoire possible.
const FILE_NAME_PATTERN = /^[a-z0-9-]{1,64}\.(png|jpg|webp|gif|svg)$/;
const INVALID_FORMAT_MESSAGE = 'Format image invalide : PNG, JPEG, WebP, GIF ou SVG attendu';

export function isImageDataUrl(value) {
  return typeof value === 'string' && /^data:image\//i.test(value);
}

/** Valide une data URL image et retourne son type MIME et son contenu binaire. */
export function parseImageDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl || dataUrl.length > MAX_DATA_URL_LENGTH) {
    throw httpError(400, 'Image invalide : 10 Mo maximum attendus');
  }
  const match = dataUrl.match(DATA_URL_PATTERN);
  const mimeType = match ? match[1].toLowerCase() : '';
  if (!match || !IMAGE_EXTENSIONS[mimeType]) throw httpError(400, INVALID_FORMAT_MESSAGE);
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length) throw httpError(400, 'Image vide');
  if (buffer.length > UPLOAD_MAX_SIZE) throw httpError(400, 'Image invalide : 10 Mo maximum attendus');
  return { mimeType, buffer };
}

function uploadsDir(dataDir, roomId) {
  if (!ROOM_ID_PATTERN.test(String(roomId))) throw httpError(400, 'Identifiant de salle invalide');
  return path.join(dataDir, 'uploads', String(roomId));
}

/** Écrit le binaire sur disque et retourne le nom de fichier (uuid + extension). */
function writeUpload(dataDir, roomId, buffer, mimeType) {
  const fileName = `${crypto.randomUUID()}.${IMAGE_EXTENSIONS[mimeType]}`;
  const directory = uploadsDir(dataDir, roomId);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, fileName), buffer);
  return fileName;
}

/** Type MIME déduit de l'extension d'un fichier image importé. */
export function imageMimeTypeForFileName(fileName) {
  const extension = String(fileName || '').split('.').pop()?.toLowerCase();
  if (extension === 'jpeg') return 'image/jpeg';
  return Object.entries(IMAGE_EXTENSIONS).find(([, ext]) => ext === extension)?.[0] || null;
}

/** Enregistre un binaire image déjà décodé (notamment depuis une archive ZIP). */
export function saveRoomUploadBuffer(dataDir, roomId, buffer, mimeType, name = 'Image') {
  const normalizedMime = String(mimeType || '').toLowerCase();
  if (!IMAGE_EXTENSIONS[normalizedMime]) throw httpError(400, INVALID_FORMAT_MESSAGE);
  const binary = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (!binary.length) throw httpError(400, 'Image vide');
  if (binary.length > UPLOAD_MAX_SIZE) throw httpError(400, 'Image invalide : 10 Mo maximum attendus');
  const fileName = writeUpload(dataDir, roomId, binary, normalizedMime);
  return {
    id: fileName.replace(/\.[^.]+$/, ''),
    url: `/api/rooms/${roomId}/uploads/${fileName}`,
    name: String(name || '').trim().slice(0, 120) || 'Image',
    mimeType: normalizedMime,
    size: binary.length,
  };
}

/** Enregistre une image sur disque et retourne métadonnées et URL standard. */
export function saveRoomUpload(dataDir, roomId, payload = {}) {
  const { mimeType, buffer } = parseImageDataUrl(payload.dataUrl);
  return saveRoomUploadBuffer(dataDir, roomId, buffer, mimeType, payload.name);
}

/** Résout un fichier d'upload pour la route GET (nom strict, fichier existant). */
export function getRoomUpload(dataDir, roomId, fileName) {
  const name = String(fileName || '');
  if (!FILE_NAME_PATTERN.test(name)) throw httpError(404, 'Image introuvable');
  const filePath = path.join(uploadsDir(dataDir, roomId), name);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) throw httpError(404, 'Image introuvable');
  const extension = name.split('.').pop();
  return { filePath, mimeType: EXTENSION_MIME[extension] || 'application/octet-stream' };
}

/** Supprime un fichier nouvellement écrit lors d'un import annulé. */
export function deleteRoomUpload(dataDir, roomId, fileName) {
  const { filePath } = getRoomUpload(dataDir, roomId, fileName);
  fs.rmSync(filePath, { force: true });
}

/**
 * Migration : extrait les data URL d'images déjà présentes dans une salle
 * (éléments image/jeton et fond de carte) vers le disque, puis les remplace
 * par leur URL standard. Retourne le nombre d'images migrées. Les autres
 * données (musiques, avatars, textes) ne sont pas touchées. Une data URL
 * illisible ou non écrivable est conservée telle quelle : elle reste
 * affichable via sa data URL et ne fait pas échouer le chargement de la salle.
 */
export function migrateImageDataUrls(dataDir, roomId, state) {
  let migrated = 0;
  const replace = (owner, key) => {
    const value = owner?.[key];
    if (!isImageDataUrl(value)) return;
    try {
      const { mimeType, buffer } = parseImageDataUrl(value);
      const fileName = writeUpload(dataDir, roomId, buffer, mimeType);
      owner[key] = `/api/rooms/${roomId}/uploads/${fileName}`;
      migrated += 1;
    } catch (error) {
      console.warn(`Data URL d'image conservée dans la salle ${roomId} :`, error.message);
    }
  };
  for (const scene of state.scenes || []) {
    replace(scene.board, 'background');
    for (const element of scene.elements || []) {
      if (element && (element.type === 'image' || element.type === 'token')) replace(element.data, 'image');
    }
  }
  return migrated;
}
