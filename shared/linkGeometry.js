/**
 * Géométrie pure des liens du tableau blanc (éléments de type 'link').
 * Partagée par le backend et le frontend via des chemins relatifs, comme
 * characterSheet.js : les deux côtés calculent ainsi des ancres, courbes,
 * flèches et bornes identiques. Aucun accès DOM : fonctions pures testables.
 *
 * Un lien relie deux éléments par data.from / data.to (ids dans la même scène).
 * Sa géométrie est recalculée à partir des positions courantes des extrémités :
 * déplacer un élément fait donc « suivre » le lien sans rien persister.
 */

export const LINK_DEFAULT_COLOR = '#d7b46a';
export const LINK_DEFAULT_STROKE_WIDTH = 2.5;
/** Courbure par défaut : fraction signée de la distance entre les ancres. */
export const LINK_DEFAULT_CURVE = 0.18;
export const LINK_DEFAULT_FONT_SIZE = 13;
export const LINK_MAX_CURVE = 1;

const finite = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const round = (value) => Math.round(value * 100) / 100;

/** Vrai si l'élément s'ancre comme une ellipse (jetons, formes ellipse). */
export function isEllipseElement(element) {
  if (!element) return false;
  if (element.type === 'token') return true;
  return element.type === 'shape' && element.data?.shape === 'ellipse';
}

/**
 * Point d'ancrage sur la bordure d'une boîte englobante, dans la direction
 * (dx, dy) depuis son centre. ellipse=true traite la boîte comme une ellipse
 * inscrite ; sinon c'est l'intersection avec le rectangle (méthode des lames).
 */
export function getAnchorPoint(bounds, ellipse, dx, dy) {
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  const length = Math.hypot(dx, dy);
  if (!length) return { x: centerX, y: centerY };
  const nx = dx / length;
  const ny = dy / length;
  const radiusX = Math.max(1, (bounds.maxX - bounds.minX) / 2);
  const radiusY = Math.max(1, (bounds.maxY - bounds.minY) / 2);
  let scale;
  if (ellipse) {
    scale = 1 / Math.hypot(nx / radiusX, ny / radiusY);
  } else {
    const tx = nx === 0 ? Infinity : radiusX / Math.abs(nx);
    const ty = ny === 0 ? Infinity : radiusY / Math.abs(ny);
    scale = Math.min(tx, ty);
  }
  return { x: centerX + nx * scale, y: centerY + ny * scale };
}

/** Point à le paramètre t d'une courbe de Bézier quadratique. */
function quadraticAt(p0, p1, p2, t) {
  const mt = 1 - t;
  return {
    x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
    y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
  };
}

/** Valeur de l'extremum exact d'une quadratique sur un axe, ou null si hors ]0,1[. */
function quadraticAxisExtremum(p0, p1, p2, axis) {
  const denominator = p0[axis] - 2 * p1[axis] + p2[axis];
  if (denominator === 0) return null;
  const t = (p0[axis] - p1[axis]) / denominator;
  return t > 0 && t < 1 ? quadraticAt(p0, p1, p2, t)[axis] : null;
}

function safeNormalize(x, y) {
  const length = Math.hypot(x, y);
  return length ? { x: x / length, y: y / length } : { x: 0, y: 0 };
}

/** Triangle de flèche dont la pointe est `tip`, orienté dans la direction (dx, dy). */
function arrowPolygon(tip, dx, dy, length) {
  const direction = safeNormalize(dx, dy);
  const baseX = tip.x - direction.x * length;
  const baseY = tip.y - direction.y * length;
  const halfWidth = length * 0.45;
  return {
    tip: { x: round(tip.x), y: round(tip.y) },
    points: [
      [round(tip.x), round(tip.y)],
      [round(baseX - direction.y * halfWidth), round(baseY + direction.x * halfWidth)],
      [round(baseX + direction.y * halfWidth), round(baseY - direction.x * halfWidth)],
    ],
  };
}

/**
 * Calcule la géométrie complète d'un lien.
 * resolveEndpoint(id) retourne { bounds: { minX, minY, maxX, maxY }, ellipse }
 * pour un élément existant, ou null s'il est introuvable / inexploitable.
 * Retourne null si le lien est invalide ou dégénéré (extrémité manquante,
 * centres confondus) : le appelant masque alors le lien.
 */
export function computeLinkGeometry(link, resolveEndpoint) {
  const data = link?.data || {};
  const from = typeof data.from === 'string' ? resolveEndpoint(data.from) : null;
  const to = typeof data.to === 'string' ? resolveEndpoint(data.to) : null;
  if (!from || !to) return null;

  const centerFrom = { x: (from.bounds.minX + from.bounds.maxX) / 2, y: (from.bounds.minY + from.bounds.maxY) / 2 };
  const centerTo = { x: (to.bounds.minX + to.bounds.maxX) / 2, y: (to.bounds.minY + to.bounds.maxY) / 2 };
  const dx = centerTo.x - centerFrom.x;
  const dy = centerTo.y - centerFrom.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 1) return null;

  const start = getAnchorPoint(from.bounds, from.ellipse, dx, dy);
  const end = getAnchorPoint(to.bounds, to.ellipse, -dx, -dy);
  const curve = clamp(finite(data.curve, LINK_DEFAULT_CURVE), -LINK_MAX_CURVE, LINK_MAX_CURVE);
  const span = Math.hypot(end.x - start.x, end.y - start.y) || distance;
  const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  // Perpendiculaire normalisée à (dx, dy) : (-dy, dx) / distance.
  const control = {
    x: mid.x - (dy / distance) * curve * span,
    y: mid.y + (dx / distance) * curve * span,
  };

  const strokeWidth = clamp(finite(data.strokeWidth, LINK_DEFAULT_STROKE_WIDTH), 1, 12);
  const arrowLength = 7 + strokeWidth * 2.4;
  const arrowFrom = data.arrowFrom === true;
  const arrowTo = data.arrowTo === true;
  const startTangent = safeNormalize(control.x - start.x, control.y - start.y);
  const endTangent = safeNormalize(end.x - control.x, end.y - control.y);
  // Le trait s'arrête sous la flèche pour ne pas dépasser de sa pointe.
  const trimStart = arrowFrom ? arrowLength * 0.85 : 0;
  const trimEnd = arrowTo ? arrowLength * 0.85 : 0;
  const pathStart = { x: start.x + startTangent.x * trimStart, y: start.y + startTangent.y * trimStart };
  const pathEnd = { x: end.x - endTangent.x * trimEnd, y: end.y - endTangent.y * trimEnd };
  const path = `M ${round(pathStart.x)} ${round(pathStart.y)} Q ${round(control.x)} ${round(control.y)} ${round(pathEnd.x)} ${round(pathEnd.y)}`;
  const fromArrow = arrowFrom && (startTangent.x || startTangent.y)
    ? arrowPolygon(start, -startTangent.x, -startTangent.y, arrowLength)
    : null;
  const toArrow = arrowTo && (endTangent.x || endTangent.y)
    ? arrowPolygon(end, endTangent.x, endTangent.y, arrowLength)
    : null;

  const labelPoint = quadraticAt(start, control, end, 0.5);
  const label = typeof data.label === 'string' ? data.label.trim().slice(0, 120) : '';
  const fontSize = clamp(finite(data.fontSize, LINK_DEFAULT_FONT_SIZE), 8, 48);

  // Bornes exactes : extrémités, extremums de la quadratique par axe, flèches,
  // puis marge de trait et emplacement du libellé.
  const xs = [start.x, end.x, labelPoint.x];
  const ys = [start.y, end.y, labelPoint.y];
  const extremumX = quadraticAxisExtremum(start, control, end, 'x');
  const extremumY = quadraticAxisExtremum(start, control, end, 'y');
  if (extremumX !== null) xs.push(extremumX);
  if (extremumY !== null) ys.push(extremumY);
  for (const arrow of [fromArrow, toArrow]) {
    if (!arrow) continue;
    for (const [px, py] of arrow.points) { xs.push(px); ys.push(py); }
  }
  const padding = strokeWidth / 2 + arrowLength + 4;
  let minX = Math.min(...xs) - padding;
  let maxX = Math.max(...xs) + padding;
  let minY = Math.min(...ys) - padding;
  let maxY = Math.max(...ys) + padding;
  if (label) {
    const halfWidth = Math.min(240, label.length * fontSize * 0.62) / 2 + 6;
    minX = Math.min(minX, labelPoint.x - halfWidth);
    maxX = Math.max(maxX, labelPoint.x + halfWidth);
    minY = Math.min(minY, labelPoint.y - fontSize);
    maxY = Math.max(maxY, labelPoint.y + fontSize);
  }

  return {
    start,
    end,
    control,
    path,
    labelPoint,
    fromArrow,
    toArrow,
    bounds: { minX, minY, maxX, maxY },
    color: typeof data.color === 'string' && data.color ? data.color : LINK_DEFAULT_COLOR,
    strokeWidth,
    dashed: data.dashed === true,
    label,
    fontSize,
  };
}

/** Ids des liens dont une extrémité (from ou to) figure dans `ids`. */
export function collectAttachedLinkIds(elements, ids) {
  const targets = new Set(ids);
  if (!targets.size || !Array.isArray(elements)) return [];
  const attached = [];
  for (const element of elements) {
    if (!element || element.type !== 'link') continue;
    const data = element.data || {};
    if (targets.has(data.from) || targets.has(data.to)) attached.push(element.id);
  }
  return attached;
}
