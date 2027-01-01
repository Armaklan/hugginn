import type { BoardBounds, BoardElement, BoardSettings, Camera } from './types';
import { computeLinkGeometry, isEllipseElement, type LinkEndpointResolver } from '../../shared/linkGeometry.js';

export const BOARD_PADDING = 80;
/** Limites de zoom de la caméra, partagées avec Board.tsx. */
export const MIN_CAMERA_SCALE = 0.05;
export const MAX_CAMERA_SCALE = 4;

const finite = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function normalizeBounds(board: BoardSettings): BoardBounds {
  const width = Math.max(1, finite(board.width, 1600));
  const height = Math.max(1, finite(board.height, 1000));
  const fallback = { minX: 0, minY: 0, maxX: width, maxY: height };
  const stored = board.bounds || fallback;
  const bounds = {
    minX: finite(stored.minX, fallback.minX),
    minY: finite(stored.minY, fallback.minY),
    maxX: finite(stored.maxX, fallback.maxX),
    maxY: finite(stored.maxY, fallback.maxY),
  };
  return {
    minX: Math.min(bounds.minX, bounds.maxX - 1),
    minY: Math.min(bounds.minY, bounds.maxY - 1),
    maxX: Math.max(bounds.maxX, bounds.minX + 1),
    maxY: Math.max(bounds.maxY, bounds.minY + 1),
  };
}

/**
 * Résolveur d'extrémités de lien pour une liste d'éléments : bornes et forme
 * de chaque élément, ou null pour un id inconnu ou un autre lien. Miroir de
 * makeEndpointResolver côté backend (même module partagé pour le calcul).
 */
export function makeEndpointResolver(elements: BoardElement[]): LinkEndpointResolver {
  const byId = new Map(elements.map((element) => [element.id, element]));
  return (id) => {
    const element = byId.get(id);
    if (!element || element.type === 'link') return null;
    return { bounds: getElementBounds(element), ellipse: isEllipseElement(element) };
  };
}

/** Retourne les coordonnées absolues occupées par un élément. */
export function getElementBounds(element: BoardElement, resolveEndpoint: LinkEndpointResolver | null = null): BoardBounds {
  // Un lien n'occupe pas de rectangle propre : ses bornes sont recalculées
  // depuis les positions courantes de ses extrémités. Sans résolveur (ou
  // extrémité introuvable), repli sur le rectangle stocké.
  if (element.type === 'link' && resolveEndpoint) {
    const geometry = computeLinkGeometry(element, resolveEndpoint);
    if (geometry) return geometry.bounds;
  }
  if (element.type === 'draw' && Array.isArray(element.data.points) && element.data.points.length) {
    const points = element.data.points.filter((point) => Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]));
    if (points.length) {
      const xs = points.map((point) => point[0]);
      const ys = points.map((point) => point[1]);
      const stroke = finite(element.data.strokeWidth, 4) / 2;
      return { minX: Math.min(...xs) - stroke, minY: Math.min(...ys) - stroke, maxX: Math.max(...xs) + stroke, maxY: Math.max(...ys) + stroke };
    }
  }
  const x = finite(element.x, 0);
  const y = finite(element.y, 0);
  const width = Math.max(1, finite(element.width, 1));
  const height = Math.max(1, finite(element.height, 1));
  const angle = finite(element.rotation, 0) * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  const corners = [[x, y], [x + width, y], [x + width, y + height], [x, y + height]].map(([px, py]) => {
    const dx = px - centerX;
    const dy = py - centerY;
    return [centerX + dx * cos - dy * sin, centerY + dx * sin + dy * cos];
  });
  const xs = corners.map((point) => point[0]);
  const ys = corners.map((point) => point[1]);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** Centre un élément dans le viewport sans modifier le zoom courant. */
export function centerCameraOnElement(element: BoardElement, viewportWidth: number, viewportHeight: number, scale: number): Camera {
  const bounds = getElementBounds(element);
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  return {
    scale,
    x: viewportWidth / 2 - centerX * scale,
    y: viewportHeight / 2 - centerY * scale,
  };
}

/**
 * Caméra qui centre un élément dans le viewport EN ajustant le zoom : la cible
 * est ajustée avec une marge `margin` (pixels écran) autour d'elle, sans sortir
 * des limites de zoom. Utilisée par les liens « Lien vers » : un clic sur
 * l'élément source déplace et zoome la vue sur la cible.
 */
export function focusCameraOnElement(element: BoardElement, viewportWidth: number, viewportHeight: number, margin = 80): Camera {
  const bounds = getElementBounds(element);
  const size = boundsSize(bounds);
  const scale = clamp(
    Math.min((viewportWidth - margin * 2) / size.width, (viewportHeight - margin * 2) / size.height),
    MIN_CAMERA_SCALE,
    MAX_CAMERA_SCALE,
  );
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  return {
    scale,
    x: viewportWidth / 2 - centerX * scale,
    y: viewportHeight / 2 - centerY * scale,
  };
}

export function expandBounds(bounds: BoardBounds, element: BoardElement, padding = 0, resolveEndpoint: LinkEndpointResolver | null = null): BoardBounds {
  const elementBounds = getElementBounds(element, resolveEndpoint);
  return {
    minX: Math.min(bounds.minX, elementBounds.minX - padding),
    minY: Math.min(bounds.minY, elementBounds.minY - padding),
    maxX: Math.max(bounds.maxX, elementBounds.maxX + padding),
    maxY: Math.max(bounds.maxY, elementBounds.maxY + padding),
  };
}

export function unionBounds(a: BoardBounds, b: BoardBounds): BoardBounds {
  return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) };
}

export function getBoardBounds(board: BoardSettings, elements: BoardElement[]): BoardBounds {
  const resolveEndpoint = makeEndpointResolver(elements);
  return elements.reduce((bounds, element) => expandBounds(bounds, element, 0, resolveEndpoint), normalizeBounds(board));
}

export function expandBoardForElement(board: BoardSettings, element: BoardElement, padding = BOARD_PADDING, resolveEndpoint: LinkEndpointResolver | null = null): BoardSettings {
  const normalized = { ...board, bounds: normalizeBounds(board) };
  return { ...normalized, bounds: expandBounds(normalized.bounds!, element, padding, resolveEndpoint) };
}

export function expandBoardForElements(board: BoardSettings, elements: BoardElement[], padding = BOARD_PADDING): BoardSettings {
  const resolveEndpoint = makeEndpointResolver(elements);
  return elements.reduce<BoardSettings>((current, element) => expandBoardForElement(current, element, padding, resolveEndpoint), { ...board, bounds: normalizeBounds(board) });
}

export function boundsSize(bounds: BoardBounds) {
  return { width: Math.max(1, bounds.maxX - bounds.minX), height: Math.max(1, bounds.maxY - bounds.minY) };
}
