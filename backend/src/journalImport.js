import path from 'node:path';
import { AsyncUnzipInflate } from 'fflate';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { httpError } from './roomModel.js';
import { DATA_DIR, importJournalNotes } from './store.js';
import {
  deleteRoomUpload,
  imageMimeTypeForFileName,
  parseImageDataUrl,
  saveRoomUploadBuffer,
  UPLOAD_MAX_SIZE,
} from './uploads.js';

export const JOURNAL_MARKDOWN_MAX_LENGTH = 100000;
export const JOURNAL_ZIP_MAX_SIZE = 10 * 1024 * 1024;
// La limite compressée ne suffit pas contre une archive très fortement
// compressée : on borne aussi le volume décompressé et le nombre de fichiers.
export const JOURNAL_ZIP_MAX_TOTAL_SIZE = 50 * 1024 * 1024;
export const JOURNAL_ZIP_MAX_FILES = 200;
const JOURNAL_MARKDOWN_MAX_BYTES = 4 * JOURNAL_MARKDOWN_MAX_LENGTH;
const MARKDOWN_PATTERN = /\.(md|markdown)$/i;
const ZIP_PATTERN = /\.zip$/i;
const DATA_URL_PATTERN = /^data:([^,]*);base64,([A-Za-z0-9+/=\r\n]+)$/i;
const ZIP_CHUNK_SIZE = 64 * 1024;
const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CENTRAL_SIGNATURE = 0x02014b50;
const ZIP_LOCAL_SIGNATURE = 0x04034b50;
const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  return crc >>> 0;
});

function fileBaseName(value) {
  return String(value || '').replace(/\\/g, '/').split('/').pop()?.trim() || '';
}

function withoutExtension(value) {
  return String(value || '').replace(/\.[^.]+$/, '').trim();
}

function isMarkdownName(value) {
  return MARKDOWN_PATTERN.test(String(value || ''));
}

function isZipName(value) {
  return ZIP_PATTERN.test(String(value || ''));
}

function decodeDataUrl(value, maxSize, label) {
  if (typeof value !== 'string' || !value) throw httpError(400, `${label} est requis`);
  const match = value.match(DATA_URL_PATTERN);
  if (!match) throw httpError(400, `${label} invalide : data URL base64 attendue`);
  const base64 = match[2].replace(/\s/g, '');
  // Buffer.from est volontairement tolérant : on vérifie nous-mêmes la forme
  // base64 pour ne pas accepter silencieusement un fichier tronqué.
  if (!base64 || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
    throw httpError(400, `${label} invalide : base64 illisible`);
  }
  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length) throw httpError(400, `${label} vide`);
  if (buffer.length > maxSize) throw httpError(400, `${label} trop volumineux`);
  return buffer;
}

function decodeMarkdown(value) {
  const text = Buffer.isBuffer(value) || value instanceof Uint8Array
    ? Buffer.from(value).toString('utf8')
    : String(value ?? '');
  const content = text.replace(/^\uFEFF/, '');
  if (content.length > JOURNAL_MARKDOWN_MAX_LENGTH) {
    throw httpError(400, `Un journal Markdown ne peut pas dépasser ${JOURNAL_MARKDOWN_MAX_LENGTH} caractères`);
  }
  return content;
}

/** Interprète la charge JSON de la route d'import, sans toucher au disque. */
export function parseJournalImportPayload(payload = {}) {
  const name = fileBaseName(payload?.name || payload?.fileName);
  if (!name) throw httpError(400, 'Le nom du fichier est requis');
  if (isZipName(name)) {
    return {
      kind: 'zip',
      name,
      buffer: decodeDataUrl(payload?.dataUrl, JOURNAL_ZIP_MAX_SIZE, 'Archive ZIP'),
    };
  }
  if (!isMarkdownName(name)) {
    throw httpError(400, 'Format invalide : un fichier .md, .markdown ou .zip est attendu');
  }
  if (typeof payload?.content === 'string') {
    return { kind: 'markdown', name, content: decodeMarkdown(payload.content) };
  }
  if (typeof payload?.dataUrl === 'string') {
    const buffer = decodeDataUrl(payload.dataUrl, JOURNAL_MARKDOWN_MAX_BYTES, 'Fichier Markdown');
    return { kind: 'markdown', name, content: decodeMarkdown(buffer) };
  }
  throw httpError(400, 'Contenu Markdown requis (content ou dataUrl)');
}

/** Normalise un chemin d'archive en refusant les sorties de répertoire. */
export function normalizeArchivePath(value) {
  const raw = String(value || '').replace(/\\/g, '/');
  if (!raw || raw.includes('\0') || raw.startsWith('/') || /^[a-zA-Z]:\//.test(raw)) {
    throw httpError(400, 'Chemin invalide dans l’archive ZIP');
  }
  const segments = [];
  for (const segment of raw.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') throw httpError(400, 'Chemin invalide dans l’archive ZIP');
    segments.push(segment);
  }
  return segments.join('/');
}

function archiveAssetPath(name) {
  // Obsidian ajoute parfois un cache-buster à la référence. Certains ZIP
  // contiennent aussi ce suffixe littéralement dans le nom de l'entrée.
  return String(name || '').split(/[?#]/, 1)[0];
}

function archiveKind(name) {
  const assetPath = archiveAssetPath(name);
  if (isMarkdownName(assetPath)) return 'markdown';
  if (imageMimeTypeForFileName(assetPath)) return 'image';
  return null;
}

function zipError(message = 'Archive ZIP invalide ou illisible') {
  return httpError(400, message);
}

function zipUint16(buffer, offset) {
  if (offset < 0 || offset + 2 > buffer.length) throw zipError();
  return buffer.readUInt16LE(offset);
}

function zipUint32(buffer, offset) {
  if (offset < 0 || offset + 4 > buffer.length) throw zipError();
  return buffer.readUInt32LE(offset);
}

function decodeZipFilename(bytes, utf8) {
  try {
    return new TextDecoder(utf8 ? 'utf-8' : 'latin1', { fatal: utf8 }).decode(bytes);
  } catch {
    throw zipError('Nom de fichier ZIP invalide');
  }
}

/** Lit et valide l'EOCD et le répertoire central avant toute décompression. */
function readZipCentralDirectory(buffer) {
  if (buffer.length < 22) throw zipError();
  let eocd = -1;
  const minimum = Math.max(0, buffer.length - 22 - 65535);
  for (let offset = buffer.length - 22; offset >= minimum; offset -= 1) {
    if (zipUint32(buffer, offset) !== ZIP_EOCD_SIGNATURE) continue;
    const commentLength = zipUint16(buffer, offset + 20);
    if (offset + 22 + commentLength === buffer.length) { eocd = offset; break; }
  }
  if (eocd < 0) throw zipError();
  if (zipUint16(buffer, eocd + 4) !== 0 || zipUint16(buffer, eocd + 6) !== 0) {
    throw zipError('Archive ZIP multi-disques non prise en charge');
  }
  const diskEntries = zipUint16(buffer, eocd + 8);
  const totalEntries = zipUint16(buffer, eocd + 10);
  if (diskEntries !== totalEntries || totalEntries === 0xffff) {
    throw zipError('Archive ZIP ZIP64 ou multi-disques non prise en charge');
  }
  const centralSize = zipUint32(buffer, eocd + 12);
  const centralOffset = zipUint32(buffer, eocd + 16);
  if (centralSize === 0xffffffff || centralOffset === 0xffffffff || centralOffset + centralSize > eocd) {
    throw zipError('Répertoire ZIP invalide ou ZIP64 non pris en charge');
  }
  const centralEnd = centralOffset + centralSize;
  let cursor = centralOffset;
  const entries = [];
  for (let index = 0; index < totalEntries; index += 1) {
    if (index >= JOURNAL_ZIP_MAX_FILES) {
      throw zipError('Archive ZIP trop volumineuse : 200 entrées maximum');
    }
    if (cursor + 46 > centralEnd || zipUint32(buffer, cursor) !== ZIP_CENTRAL_SIGNATURE) throw zipError();
    const flags = zipUint16(buffer, cursor + 8);
    const method = zipUint16(buffer, cursor + 10);
    const crc = zipUint32(buffer, cursor + 16);
    const compressedSize = zipUint32(buffer, cursor + 20);
    const originalSize = zipUint32(buffer, cursor + 24);
    const nameLength = zipUint16(buffer, cursor + 28);
    const extraLength = zipUint16(buffer, cursor + 30);
    const commentLength = zipUint16(buffer, cursor + 32);
    const localOffset = zipUint32(buffer, cursor + 42);
    if (compressedSize === 0xffffffff || originalSize === 0xffffffff || localOffset === 0xffffffff) {
      throw zipError('Archive ZIP ZIP64 non prise en charge');
    }
    const nameStart = cursor + 46;
    const next = nameStart + nameLength + extraLength + commentLength;
    if (next > centralEnd) throw zipError();
    const name = decodeZipFilename(buffer.subarray(nameStart, nameStart + nameLength), Boolean(flags & 0x800));
    const normalized = normalizeArchivePath(name);
    const directory = /[\\/]$/.test(name);
    if (!normalized && !directory) throw zipError('Chemin invalide dans l’archive ZIP');
    entries.push({ name, normalized, directory, flags, method, crc, compressedSize, originalSize, localOffset });
    cursor = next;
  }
  if (cursor !== centralEnd) throw zipError();
  return { entries, centralOffset };
}

/** Retourne les octets compressés délimités par les métadonnées centrales. */
function zipEntryCompressedData(buffer, entry, centralOffset) {
  const offset = entry.localOffset;
  if (offset + 30 > centralOffset || zipUint32(buffer, offset) !== ZIP_LOCAL_SIGNATURE) {
    throw zipError(`En-tête ZIP invalide : ${entry.normalized}`);
  }
  const flags = zipUint16(buffer, offset + 6);
  const method = zipUint16(buffer, offset + 8);
  const nameLength = zipUint16(buffer, offset + 26);
  const extraLength = zipUint16(buffer, offset + 28);
  if (method !== entry.method || Boolean(flags & 1) !== Boolean(entry.flags & 1)
    || Boolean(flags & 8) !== Boolean(entry.flags & 8)) {
    throw zipError(`Métadonnées ZIP incohérentes : ${entry.normalized}`);
  }
  if (!(flags & 8)) {
    const localCrc = zipUint32(buffer, offset + 14);
    const localCompressedSize = zipUint32(buffer, offset + 18);
    const localOriginalSize = zipUint32(buffer, offset + 22);
    if (localCrc !== entry.crc || localCompressedSize !== entry.compressedSize || localOriginalSize !== entry.originalSize) {
      throw zipError(`Métadonnées ZIP incohérentes : ${entry.normalized}`);
    }
  }
  const nameStart = offset + 30;
  const dataStart = nameStart + nameLength + extraLength;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataStart > centralOffset || dataEnd > centralOffset || dataEnd > buffer.length) {
    throw zipError(`Fichier ZIP tronqué : ${entry.normalized}`);
  }
  const localName = decodeZipFilename(buffer.subarray(nameStart, nameStart + nameLength), Boolean(flags & 0x800));
  if (localName !== entry.name) throw zipError(`Nom ZIP incohérent : ${entry.normalized}`);
  return buffer.subarray(dataStart, dataEnd);
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Décompresse un fichier sans allouer sa sortie à partir de la taille déclarée. */
function inflateZipEntry(entry, compressed, maxSize) {
  if (entry.method === 0) {
    const data = Buffer.from(compressed);
    if (data.length > maxSize) throw zipError('Archive ZIP trop volumineuse une fois décompressée');
    return Promise.resolve(data);
  }
  return new Promise((resolve, reject) => {
    let stream;
    let settled = false;
    let total = 0;
    const chunks = [];
    const fail = (error) => {
      if (settled) return;
      settled = true;
      try { stream?.terminate?.(); } catch { /* meilleur effort */ }
      reject(error?.status ? error : zipError(`Fichier ZIP illisible : ${entry.normalized}`));
    };
    try { stream = new AsyncUnzipInflate(entry.normalized, compressed.length); } catch (error) { fail(error); return; }
    stream.ondata = (error, chunk, final) => {
      if (settled) return;
      if (error) { fail(error); return; }
      try {
        if (chunk?.length) {
          total += chunk.length;
          if (total > maxSize) throw zipError('Archive ZIP trop volumineuse une fois décompressée');
          // Les workers transfèrent leur buffer : en conserver une copie.
          chunks.push(Buffer.from(chunk));
        }
        if (final) {
          settled = true;
          const data = Buffer.concat(chunks, total);
          try { stream.terminate?.(); } catch { /* déjà terminé */ }
          resolve(data);
        }
      } catch (callbackError) { fail(callbackError); }
    };
    (async () => {
      try {
        if (!compressed.length) { stream.push(new Uint8Array(), true); return; }
        for (let offset = 0; offset < compressed.length; offset += ZIP_CHUNK_SIZE) {
          if (settled) return;
          const end = Math.min(offset + ZIP_CHUNK_SIZE, compressed.length);
          // Copie également nécessaire car un worker peut détacher le buffer.
          stream.push(new Uint8Array(compressed.subarray(offset, end)), end === compressed.length);
          // Laisse les callbacks et les autres requêtes s'exécuter entre chunks.
          await new Promise((resolveChunk) => setImmediate(resolveChunk));
        }
      } catch (error) { fail(error); }
    })();
  });
}

async function readZipArchive(buffer) {
  const binary = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const { entries: centralEntries, centralOffset } = readZipCentralDirectory(binary);
  const names = new Set();
  const selected = [];
  let ignoredCount = 0;
  let declaredTotal = 0;
  for (const entry of centralEntries) {
    // Le parsing central a déjà borné toutes les entrées, y compris ignorées.
    // On détecte encore les doublons avant toute extraction.
    if (entry.directory || entry.normalized === '__MACOSX' || entry.normalized.startsWith('__MACOSX/')) continue;
    if (names.has(entry.normalized)) throw zipError(`Fichier dupliqué dans l’archive : ${entry.normalized}`);
    names.add(entry.normalized);
    const kind = archiveKind(entry.normalized);
    if (!kind) { ignoredCount += 1; continue; }
    if (entry.flags & 1) throw zipError(`Fichier ZIP chiffré non pris en charge : ${entry.normalized}`);
    if (entry.method !== 0 && entry.method !== 8) throw zipError(`Méthode ZIP non supportée : ${entry.normalized}`);
    const maxSize = kind === 'image' ? UPLOAD_MAX_SIZE : JOURNAL_MARKDOWN_MAX_BYTES;
    if (entry.originalSize > maxSize) throw zipError(`Fichier trop volumineux dans l’archive : ${entry.normalized}`);
    declaredTotal += entry.originalSize;
    if (declaredTotal > JOURNAL_ZIP_MAX_TOTAL_SIZE) throw zipError('Archive ZIP trop volumineuse une fois décompressée');
    selected.push({ ...entry, kind });
  }
  const entries = [];
  let actualTotal = 0;
  for (const entry of selected) {
    const compressed = zipEntryCompressedData(binary, entry, centralOffset);
    const maxSize = Math.min(
      entry.kind === 'image' ? UPLOAD_MAX_SIZE : JOURNAL_MARKDOWN_MAX_BYTES,
      JOURNAL_ZIP_MAX_TOTAL_SIZE - actualTotal,
    );
    const data = await inflateZipEntry(entry, compressed, maxSize);
    // Les métadonnées centrales sont une déclaration à vérifier, jamais une
    // mesure de confiance : la taille réelle et le CRC sont calculés ici.
    if (data.length !== entry.originalSize) {
      throw zipError(`Taille décompressée incohérente : ${entry.normalized}`);
    }
    if (crc32(data) !== entry.crc) throw zipError(`CRC ZIP invalide : ${entry.normalized}`);
    actualTotal += data.length;
    if (actualTotal > JOURNAL_ZIP_MAX_TOTAL_SIZE) throw zipError('Archive ZIP trop volumineuse une fois décompressée');
    if (entry.kind === 'image' && !data.length) throw zipError(`Image vide dans l’archive : ${entry.normalized}`);
    entries.push({ path: entry.normalized, kind: entry.kind, data });
  }
  if (!entries.some((entry) => entry.kind === 'markdown')) {
    throw zipError('Aucun fichier Markdown (.md ou .markdown) dans l’archive ZIP');
  }
  return { entries, ignoredCount };
}

function titleForMarkdown(filePath) {
  return withoutExtension(path.posix.basename(filePath)).slice(0, 120) || 'Sans titre';
}

function destinationValue(raw) {
  const value = String(raw || '').trim();
  return value.startsWith('<') && value.endsWith('>') ? value.slice(1, -1) : value;
}

function destinationWithBrackets(raw, url) {
  return String(raw || '').trim().startsWith('<') ? `<${url}>` : url;
}

/** Retire les secrets de session d'une URL API sans modifier ses autres paramètres. */
export function stripApiCredentials(reference) {
  const match = String(reference || '').match(/^([^?#]*)(\?[^#]*)?(#.*)?$/);
  if (!match) return String(reference || '');
  const original = String(reference || '');
  let removed = false;
  const parts = (match[2] || '').slice(1).split('&')
    .filter((part) => {
      if (!part) return true;
      const rawName = part.split('=', 1)[0];
      let name = rawName;
      try { name = decodeURIComponent(rawName.replace(/\+/g, ' ')); } catch { /* nom littéral */ }
      if (!/^(?:token|key|access_token)$/i.test(name)) return true;
      removed = true;
      return false;
    });
  if (!removed) return original;
  const query = parts.filter(Boolean);
  return `${match[1]}${query.length ? `?${query.join('&')}` : ''}${match[3] || ''}`;
}

function safeImageUrl(url) {
  return typeof url === 'string' && url.startsWith('/api/') ? stripApiCredentials(url) : url;
}

/** Trouve la fin d'un label en ignorant les échappements et les code spans. */
function labelEnd(segment, cursor) {
  let brackets = 0;
  for (; cursor < segment.length; cursor += 1) {
    const char = segment[cursor];
    if (char === '\\') { cursor += 1; continue; }
    if (char === '`') {
      let run = 1;
      while (segment[cursor + run] === '`') run += 1;
      const delimiter = '`'.repeat(run);
      const closing = segment.indexOf(delimiter, cursor + run);
      if (closing >= 0) { cursor = closing + run - 1; continue; }
    }
    if (char === '[') { brackets += 1; continue; }
    if (char === ']') {
      if (brackets > 0) { brackets -= 1; continue; }
      return cursor;
    }
  }
  return -1;
}

/** Trouve la destination dans le segment source d'un lien ou d'une image inline. */
function inlineDestinationSpan(segment) {
  const image = segment.startsWith('![');
  if (!image && !segment.startsWith('[')) {
    // Autolink CommonMark : <https://example.test>.
    return segment.startsWith('<') && segment.endsWith('>')
      ? { start: 1, end: segment.length - 1 }
      : null;
  }
  const cursorStart = image ? 2 : 1;
  const closing = labelEnd(segment, cursorStart);
  if (closing < 0 || segment[closing + 1] !== '(') return null;
  let cursor = closing + 2;
  while (cursor < segment.length && /\s/.test(segment[cursor])) cursor += 1;
  const start = cursor;
  if (segment[cursor] === '<') {
    cursor += 1;
    for (; cursor < segment.length; cursor += 1) {
      if (segment[cursor] === '\\') { cursor += 1; continue; }
      if (segment[cursor] === '>') return { start, end: cursor + 1 };
      if (segment[cursor] === '\n' || segment[cursor] === '\r') return null;
    }
    return null;
  }
  let parentheses = 0;
  for (; cursor < segment.length; cursor += 1) {
    const char = segment[cursor];
    if (char === '\\') { cursor += 1; continue; }
    if (char === '(') { parentheses += 1; continue; }
    if (char === ')') {
      if (parentheses === 0) break;
      parentheses -= 1;
      continue;
    }
    if (parentheses === 0 && /\s/.test(char)) break;
  }
  return { start, end: cursor };
}

/** Trouve la destination dans une définition [id]: url "titre". */
function definitionDestinationSpan(segment) {
  let cursor = 0;
  while (cursor < 3 && segment[cursor] === ' ') cursor += 1;
  if (segment[cursor] !== '[') return null;
  const closing = labelEnd(segment, cursor + 1);
  if (closing < 0 || segment[closing + 1] !== ':') return null;
  cursor = closing + 2;
  while (cursor < segment.length && /[ \t]/.test(segment[cursor])) cursor += 1;
  const start = cursor;
  if (segment[cursor] === '<') {
    cursor += 1;
    for (; cursor < segment.length; cursor += 1) {
      if (segment[cursor] === '\\') { cursor += 1; continue; }
      if (segment[cursor] === '>') return { start, end: cursor + 1 };
    }
    return null;
  }
  for (; cursor < segment.length; cursor += 1) {
    if (segment[cursor] === '\\') { cursor += 1; continue; }
    if (/\s/.test(segment[cursor])) break;
  }
  return { start, end: cursor };
}

function visitMarkdown(node, callback) {
  if (!node || typeof node !== 'object') return;
  callback(node);
  for (const child of node.children || []) visitMarkdown(child, callback);
}

/** Attributs URL du HTML brut, avec leur position dans la source. */
function htmlUrlAttributes(segment) {
  const attributes = [];
  const pattern = /(\s+(src|href|poster)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  for (const match of segment.matchAll(pattern)) {
    const quoted = match[3] !== undefined || match[4] !== undefined;
    const rawToken = match[3] ?? match[4] ?? match[5] ?? '';
    const attribute = String(match[2] || '').toLowerCase();
    const prefix = segment.slice(0, match.index);
    const tag = prefix.match(/<\s*([a-z][a-z0-9-]*)\b[^<>]*$/i)?.[1]?.toLowerCase() || '';
    attributes.push({
      rawToken,
      attribute,
      imageContext: (tag === 'img' && attribute === 'src') || (tag === 'image' && attribute === 'href'),
      valueStart: match.index + match[1].length + (quoted ? 1 : 0),
    });
  }
  return attributes;
}

/** Trouve le `]]` final d'un embed wiki sans être trompé par les échappements. */
function wikiClosingBracket(segment, start) {
  let backslashes = 0;
  for (let cursor = start; cursor < segment.length - 1; cursor += 1) {
    const char = segment[cursor];
    if (char === '\\') { backslashes += 1; continue; }
    const escaped = backslashes % 2 === 1;
    backslashes = 0;
    if (!escaped && char === ']' && segment[cursor + 1] === ']') return cursor;
  }
  return -1;
}

/** Extrait les embeds Obsidian d'un segment source, avec leurs offsets absolus. */
function wikiEmbedsInSegment(segment, offset = 0) {
  const embeds = [];
  let cursor = 0;
  let backslashes = 0;
  while (cursor < segment.length) {
    const char = segment[cursor];
    if (char === '\\') { backslashes += 1; cursor += 1; continue; }
    const escaped = backslashes % 2 === 1;
    backslashes = 0;
    if (escaped || !segment.startsWith('![[', cursor)) { cursor += 1; continue; }
    const start = cursor;
    const closing = wikiClosingBracket(segment, start + 3);
    // Sans fermeture après cette position, aucun embed suivant ne peut être valide.
    if (closing < 0) break;
    cursor = closing + 2;
    const inside = segment.slice(start + 3, closing);
    if (!inside.trim() || /[\r\n]/.test(inside)) continue;
    let separator = -1;
    let aliasBackslashes = 0;
    for (let index = 0; index < inside.length; index += 1) {
      const insideChar = inside[index];
      if (insideChar === '\\') { aliasBackslashes += 1; continue; }
      const escapedPipe = aliasBackslashes % 2 === 1;
      aliasBackslashes = 0;
      if (!escapedPipe && insideChar === '|') { separator = index; break; }
    }
    const target = (separator < 0 ? inside : inside.slice(0, separator)).trim();
    if (!target) continue;
    embeds.push({
      start: offset + start,
      end: offset + closing + 2,
      target,
      alias: separator < 0 ? null : inside.slice(separator + 1).trim(),
    });
  }
  return embeds;
}

function escapeMarkdownAlt(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/\]/g, '\\]');
}

function wikiImageDestination(url) {
  const value = String(url);
  return /[\s()]/.test(value) ? `<${value.replace(/>/g, '\\>')}>` : value;
}

/**
 * Réécrit les images à partir de l'AST Markdown, en ne modifiant que leurs
 * plages d'URL dans la source. Cela évite les regex ambiguës, préserve le
 * formatage et ignore naturellement le code inline et les blocs de code.
 * `options.resolveImage(reference, raw)` peut prendre en charge une URL
 * supplémentaire (par exemple une data URL à uploader) ; `undefined` laisse
 * le résolveur standard continuer, une chaîne est utilisée telle quelle.
 */
export function rewriteMarkdownImages(markdown, markdownPath, imageUrls, options = {}) {
  const source = String(markdown || '');
  const byPath = imageUrls instanceof Map ? imageUrls : new Map(Object.entries(imageUrls || {}));
  const byLowerPath = new Map();
  const byCleanPath = new Map();
  for (const [key, url] of byPath) {
    const lower = key.toLowerCase();
    byLowerPath.set(lower, byLowerPath.has(lower) ? null : url);
    const clean = archiveAssetPath(key).toLowerCase();
    byCleanPath.set(clean, byCleanPath.has(clean) ? null : url);
  }

  const resolve = (rawReference, rawToken = rawReference, imageContext = true, wiki = false) => {
    const additional = options.resolveImage?.(rawReference, rawToken);
    if (additional !== undefined) return additional;
    const reference = destinationValue(rawReference);
    if (!reference || reference.startsWith('#') || reference.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(reference)) return null;
    if (reference.startsWith('/api/')) return stripApiCredentials(reference);
    // Les liens ordinaires et les définitions inutilisées sont tout de même
    // nettoyés ci-dessus, mais leurs chemins locaux ne sont pas des images.
    if (!imageContext) return null;
    const cleanReference = archiveAssetPath(reference);
    const variants = [];
    const addVariant = (value) => {
      if (value && !variants.includes(value)) variants.push(value);
    };
    // L'entrée littérale avec query est essayée avant sa version nettoyée.
    addVariant(reference);
    addVariant(cleanReference);
    for (const value of [...variants]) {
      try { addVariant(decodeURIComponent(value)); } catch { /* chemin littéral */ }
    }
    const candidates = [];
    const addCandidate = (value, root = false) => {
      const relative = root || value.startsWith('/')
        ? value.replace(/^\/+/, '')
        : path.posix.join(path.posix.dirname(markdownPath), value);
      const normalized = path.posix.normalize(relative).replace(/^\.\//, '');
      if (normalized && normalized !== '.' && normalized !== '..' && !normalized.startsWith('../')
        && !candidates.includes(normalized)) candidates.push(normalized);
    };
    for (const value of variants) {
      // Les embeds Obsidian sont relatifs au vault (la racine du ZIP), alors
      // que les images Markdown classiques restent relatifs au fichier.
      if (wiki) addCandidate(value, true);
      addCandidate(value);
    }
    for (const candidate of candidates) {
      if (byPath.has(candidate)) return safeImageUrl(byPath.get(candidate));
      const lower = candidate.toLowerCase();
      if (byLowerPath.get(lower)) return safeImageUrl(byLowerPath.get(lower));
      const clean = archiveAssetPath(candidate).toLowerCase();
      if (byCleanPath.get(clean)) return safeImageUrl(byCleanPath.get(clean));
    }
    let decodedReference = cleanReference;
    try { decodedReference = decodeURIComponent(cleanReference); } catch { /* chemin littéral */ }
    // Le repli par nom de fichier est limité à une vraie valeur nue : un
    // chemin ../outside/x.png ne doit jamais retrouver un autre dossier/x.png.
    if (!cleanReference.includes('/') && !cleanReference.includes('\\')) {
      const base = path.posix.basename(decodedReference).toLowerCase();
      const matches = [...byPath.entries()].filter(([key]) => {
        const keyBase = path.posix.basename(archiveAssetPath(key)).toLowerCase();
        if (keyBase === base) return true;
        try { return decodeURIComponent(keyBase) === base; } catch { return false; }
      });
      // Une ambiguïté entre plusieurs dossiers ne doit jamais choisir une image.
      if (matches.length === 1) return safeImageUrl(matches[0][1]);
    }
    return null;
  };

  let tree;
  try { tree = fromMarkdown(source); } catch { return source; }
  const imageReferenceIds = new Set();
  visitMarkdown(tree, (node) => {
    if (node.type === 'imageReference' && node.identifier) imageReferenceIds.add(String(node.identifier).toLowerCase());
  });
  const replacements = new Map();
  const replaceDestination = (node, definition = false, imageContext = true) => {
    const start = node.position?.start?.offset;
    const end = node.position?.end?.offset;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > source.length) return;
    const segment = source.slice(start, end);
    const span = definition ? definitionDestinationSpan(segment) : inlineDestinationSpan(segment);
    if (!span) return;
    const rawToken = segment.slice(span.start, span.end);
    const reference = node.url ?? destinationValue(rawToken);
    const url = resolve(reference, rawToken, imageContext);
    if (typeof url !== 'string' || !url || url === rawToken) return;
    replacements.set(`${start + span.start}:${start + span.end}`, {
      start: start + span.start,
      end: start + span.end,
      text: destinationWithBrackets(rawToken, url),
    });
  };
  visitMarkdown(tree, (node) => {
    if (node.type === 'text') {
      const start = node.position?.start?.offset;
      const end = node.position?.end?.offset;
      if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end >= start && end <= source.length) {
        for (const embed of wikiEmbedsInSegment(source.slice(start, end), start)) {
          const url = resolve(embed.target, embed.target, true, true);
          if (typeof url !== 'string' || !url) continue;
          const alt = embed.alias === null ? '' : escapeMarkdownAlt(embed.alias);
          replacements.set(`${embed.start}:${embed.end}`, {
            start: embed.start,
            end: embed.end,
            text: `![${alt}](${wikiImageDestination(url)})`,
          });
        }
      }
    }
    if (node.type === 'image') replaceDestination(node, false, true);
    // Les liens ordinaires ne sont pas réécrits vers des images locales, mais
    // leurs éventuels identifiants API et data URL sont traités.
    if (node.type === 'link') replaceDestination(node, false, false);
    if (node.type === 'definition') {
      replaceDestination(node, true, imageReferenceIds.has(String(node.identifier || '').toLowerCase()));
    }
    if (node.type === 'html') {
      const start = node.position?.start?.offset;
      const end = node.position?.end?.offset;
      if (!Number.isInteger(start) || !Number.isInteger(end)) return;
      const segment = source.slice(start, end);
      for (const attribute of htmlUrlAttributes(segment)) {
        const url = resolve(attribute.rawToken, attribute.rawToken, attribute.imageContext);
        if (typeof url !== 'string' || !url || url === attribute.rawToken) continue;
        const valueStart = start + attribute.valueStart;
        replacements.set(`${valueStart}:${valueStart + attribute.rawToken.length}`, {
          start: valueStart,
          end: valueStart + attribute.rawToken.length,
          text: url,
        });
      }
    }
  });
  let transformed = source;
  for (const replacement of [...replacements.values()].sort((a, b) => b.start - a.start)) {
    transformed = transformed.slice(0, replacement.start) + replacement.text + transformed.slice(replacement.end);
  }
  return transformed;
}

/** Refuse qu'une data URL image ou un jeton API survive dans une URL importée. */
export function assertSafeJournalMarkdown(markdown) {
  const source = String(markdown || '');
  let tree;
  try { tree = fromMarkdown(source); } catch {
    throw httpError(400, 'Markdown invalide ou illisible');
  }
  const check = (reference) => {
    const value = destinationValue(String(reference || ''));
    if (/^data:image\//i.test(value)) {
      throw httpError(400, 'Une data URL image n’a pas pu être importée');
    }
    if (value.startsWith('/api/') && stripApiCredentials(value) !== value) {
      throw httpError(400, 'Les jetons de session ne sont pas acceptés dans les URLs importées');
    }
  };
  visitMarkdown(tree, (node) => {
    if (node.type === 'text') {
      const start = node.position?.start?.offset;
      const end = node.position?.end?.offset;
      if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end >= start && end <= source.length) {
        for (const embed of wikiEmbedsInSegment(source.slice(start, end), start)) check(embed.target);
      }
    }
    if (typeof node.url === 'string') check(node.url);
    if (node.type === 'html') {
      const start = node.position?.start?.offset;
      const end = node.position?.end?.offset;
      if (!Number.isInteger(start) || !Number.isInteger(end)) return;
      for (const attribute of htmlUrlAttributes(source.slice(start, end))) check(attribute.rawToken);
    }
  });
  return source;
}

/** Importe un Markdown ou une archive ZIP et persiste le résultat atomiquement. */
export async function importJournal(roomId, payload, { dataDir = DATA_DIR, author = 'Aventurier', isGm = false, reauthorize = null } = {}) {
  const requestedName = fileBaseName(payload?.name || payload?.fileName);
  const currentIsGm = () => typeof reauthorize === 'function' ? reauthorize() : isGm;
  const assertZipAuthorization = () => {
    const current = currentIsGm();
    // Ne même pas décompresser une archive pour un utilisateur qui n'a pas le
    // droit de créer le dossier qu'elle implique, et revérifier après l'await.
    if (!current) throw httpError(403, 'L’import ZIP est réservé au Maître du jeu de la campagne');
    return current;
  };
  if (isZipName(requestedName)) assertZipAuthorization();
  const parsed = parseJournalImportPayload(payload);
  const uploaded = [];
  const dataImages = new Map();
  const resolveDataImage = (reference) => {
    if (typeof reference !== 'string' || !/^data:image\//i.test(reference)) return undefined;
    if (dataImages.has(reference)) return dataImages.get(reference);
    const { mimeType, buffer } = parseImageDataUrl(reference);
    const upload = saveRoomUploadBuffer(dataDir, roomId, buffer, mimeType, 'Image Markdown');
    uploaded.push(upload);
    dataImages.set(reference, upload.url);
    return upload.url;
  };
  try {
    if (parsed.kind === 'markdown') {
      const content = assertSafeJournalMarkdown(rewriteMarkdownImages(parsed.content, parsed.name, new Map(), { resolveImage: resolveDataImage }));
      const result = importJournalNotes(roomId, {
        notes: [{ title: titleForMarkdown(parsed.name), content, author }],
      }, { author, isGm: currentIsGm() });
      return { ...result, imageCount: uploaded.length, ignoredCount: 0 };
    }

    const archive = await readZipArchive(parsed.buffer);
    const currentGm = assertZipAuthorization();
    const imageUrls = new Map();
    for (const entry of archive.entries.filter((item) => item.kind === 'image')) {
      const mimeType = imageMimeTypeForFileName(archiveAssetPath(entry.path));
      const upload = saveRoomUploadBuffer(dataDir, roomId, entry.data, mimeType, path.posix.basename(entry.path));
      uploaded.push(upload);
      imageUrls.set(entry.path, upload.url);
    }
    const notes = archive.entries.filter((entry) => entry.kind === 'markdown').map((entry) => ({
      title: titleForMarkdown(entry.path),
      content: assertSafeJournalMarkdown(rewriteMarkdownImages(decodeMarkdown(entry.data), entry.path, imageUrls, { resolveImage: resolveDataImage })),
      author,
    }));
    const result = importJournalNotes(roomId, {
      folderName: withoutExtension(parsed.name) || 'Journal importé',
      notes,
    }, { author, isGm: currentGm });
    return { ...result, imageCount: uploaded.length, ignoredCount: archive.ignoredCount };
  } catch (error) {
    // Les fichiers sont écrits avant la mutation pour valider leur contenu ;
    // en cas d'échec, ne pas laisser d'orphelins sur le disque.
    for (const upload of uploaded) {
      try { deleteRoomUpload(dataDir, roomId, upload.url.split('/').pop()); } catch { /* meilleur effort */ }
    }
    throw error;
  }
}
