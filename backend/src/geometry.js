export const BOARD_PADDING = 80;

const finite = (value, fallback) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;

export function normalizeBoard(board = {}) {
  const width = Math.max(1, finite(board.width, 1600));
  const height = Math.max(1, finite(board.height, 1000));
  const fallback = { minX: 0, minY: 0, maxX: width, maxY: height };
  const stored = board.bounds || fallback;
  const minX = finite(stored.minX, fallback.minX);
  const minY = finite(stored.minY, fallback.minY);
  const maxX = finite(stored.maxX, fallback.maxX);
  const maxY = finite(stored.maxY, fallback.maxY);
  return {
    ...board,
    width,
    height,
    bounds: {
      minX: Math.min(minX, maxX - 1),
      minY: Math.min(minY, maxY - 1),
      maxX: Math.max(maxX, minX + 1),
      maxY: Math.max(maxY, minY + 1),
    },
  };
}

export function getElementBounds(element) {
  if (element.type === 'draw' && Array.isArray(element.data?.points) && element.data.points.length) {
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

export function expandBounds(bounds, element, padding = 0) {
  const item = getElementBounds(element);
  return {
    minX: Math.min(bounds.minX, item.minX - padding),
    minY: Math.min(bounds.minY, item.minY - padding),
    maxX: Math.max(bounds.maxX, item.maxX + padding),
    maxY: Math.max(bounds.maxY, item.maxY + padding),
  };
}

export function expandBoardForElement(board, element, padding = BOARD_PADDING) {
  const normalized = normalizeBoard(board);
  return { ...normalized, bounds: expandBounds(normalized.bounds, element, padding) };
}

export function expandBoardForElements(board, elements, padding = BOARD_PADDING) {
  return elements.reduce((current, element) => expandBoardForElement(current, element, padding), normalizeBoard(board));
}
