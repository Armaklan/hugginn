import type { BoardElement } from './types';

export type ResizeHandle = 'tl' | 'tc' | 'tr' | 'rc' | 'br' | 'bc' | 'bl' | 'lc';
export interface Point { x: number; y: number }
export const MIN_ELEMENT_SIZE = 24;
export const MIN_NOTE_WIDTH = 120;
export const MIN_NOTE_HEIGHT = 90;
export const MIN_CARD_WIDTH = 160;
export const MIN_CARD_HEIGHT = 100;
export const MIN_GAUGE_SIZE = 48;

export function getMinimumElementSize(element: Pick<BoardElement, 'type'>) {
  if (element.type === 'note') return { width: MIN_NOTE_WIDTH, height: MIN_NOTE_HEIGHT };
  if (element.type === 'card') return { width: MIN_CARD_WIDTH, height: MIN_CARD_HEIGHT };
  if (element.type === 'gauge') return { width: MIN_GAUGE_SIZE, height: MIN_GAUGE_SIZE };
  return { width: MIN_ELEMENT_SIZE, height: MIN_ELEMENT_SIZE };
}

export function getDragPatch(element: BoardElement, start: Point, point: Point): Partial<BoardElement> {
  const dx = point.x - start.x;
  const dy = point.y - start.y;
  const patch: Partial<BoardElement> = { x: element.x + dx, y: element.y + dy };
  if (element.type === 'draw' && element.data.points) {
    patch.data = { ...element.data, points: element.data.points.map(([x, y]) => [x + dx, y + dy] as [number, number]) };
  }
  return patch;
}

export function getResizePatch(element: BoardElement, handle: ResizeHandle, start: Point, point: Point): Partial<BoardElement> {
  const dx = point.x - start.x;
  const dy = point.y - start.y;
  // Les poignées tournent avec l’élément : on ramène le delta dans son repère local.
  const angle = -(element.rotation || 0) * Math.PI / 180;
  const localDx = dx * Math.cos(angle) - dy * Math.sin(angle);
  const localDy = dx * Math.sin(angle) + dy * Math.cos(angle);
  const minimum = getMinimumElementSize(element);
  const originalWidth = Math.max(minimum.width, element.width);
  const originalHeight = Math.max(minimum.height, element.height);
  let left = element.x;
  let top = element.y;
  let right = element.x + originalWidth;
  let bottom = element.y + originalHeight;
  if (handle === 'tl' || handle === 'lc' || handle === 'bl') left = Math.min(left + localDx, right - minimum.width);
  if (handle === 'tr' || handle === 'rc' || handle === 'br') right = Math.max(right + localDx, left + minimum.width);
  if (handle === 'tl' || handle === 'tc' || handle === 'tr') top = Math.min(top + localDy, bottom - minimum.height);
  if (handle === 'bl' || handle === 'bc' || handle === 'br') bottom = Math.max(bottom + localDy, top + minimum.height);
  const patch: Partial<BoardElement> = {
    x: left,
    y: top,
    width: Math.max(minimum.width, right - left),
    height: Math.max(minimum.height, bottom - top),
  };
  if (element.type === 'draw' && element.data.points) {
    const scaleX = Number(patch.width) / originalWidth;
    const scaleY = Number(patch.height) / originalHeight;
    patch.data = {
      ...element.data,
      points: element.data.points.map(([x, y]) => [
        left + (x - element.x) * scaleX,
        top + (y - element.y) * scaleY,
      ] as [number, number]),
    };
  }
  return patch;
}
