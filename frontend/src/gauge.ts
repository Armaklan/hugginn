/**
 * Logique pure des cadrans (éléments de type 'gauge') : normalisation des
 * données, remplissage progressif des tronçons et géométrie SVG des segments
 * (anneau pour un cadran rond, rectangles pour une barre).
 */

export type GaugeShape = 'round' | 'bar';

/** Données d'un cadran dans element.data (label, color et fill sont partagés). */
export interface GaugeData {
  label?: string;
  /** Couleur des tronçons remplis. */
  color?: string;
  /** Couleur de fond (tronçons vides). */
  fill?: string;
  gaugeShape?: GaugeShape;
  segments?: number;
  filled?: number;
}

export const GAUGE_DEFAULT_SEGMENTS = 6;
export const GAUGE_MAX_SEGMENTS = 24;
export const GAUGE_DEFAULT_FILLED_COLOR = '#d7b46a';
export const GAUGE_DEFAULT_EMPTY_COLOR = '#2a2f3a';

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** Nombre de tronçons : entier borné à [1, GAUGE_MAX_SEGMENTS]. */
export function gaugeSegmentCount(data: GaugeData | null | undefined): number {
  const raw = Number(data?.segments);
  if (!Number.isFinite(raw)) return GAUGE_DEFAULT_SEGMENTS;
  return clamp(Math.round(raw), 1, GAUGE_MAX_SEGMENTS);
}

/** Nombre de tronçons remplis : entier borné à [0, segments]. */
export function gaugeFilledCount(data: GaugeData | null | undefined): number {
  const segments = gaugeSegmentCount(data);
  const raw = Number(data?.filled);
  if (!Number.isFinite(raw)) return 0;
  return clamp(Math.round(raw), 0, segments);
}

/** Forme du cadran ('round' par défaut). */
export function gaugeShape(data: GaugeData | null | undefined): GaugeShape {
  return data?.gaugeShape === 'bar' ? 'bar' : 'round';
}

/** Couleur d'un tronçon selon son état, avec repli sur les défauts. */
export function gaugeSegmentColor(data: GaugeData | null | undefined, filled: boolean): string {
  const value = filled ? data?.color : data?.fill;
  if (typeof value === 'string' && value.trim()) return value;
  return filled ? GAUGE_DEFAULT_FILLED_COLOR : GAUGE_DEFAULT_EMPTY_COLOR;
}

/** Convertit une couleur quelconque en #rrggbb pour les input type="color". */
export function gaugeHexColor(value: unknown, fallback: string): string {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim())) return value.trim();
  return fallback;
}

/**
 * Remplissage au clic sur un tronçon (comportement « note ») :
 * - clic sur un tronçon après les remplis : remplit jusqu'à lui inclus ;
 * - clic sur le dernier tronçon rempli : le vide (décrément d'un cran) ;
 * - clic sur un tronçon déjà rempli plus ancien : vide ceux après lui.
 * `index` est borné à [0, segments - 1].
 */
export function nextGaugeFilled(filled: number, index: number, segments: number): number {
  const count = clamp(Math.round(segments), 1, GAUGE_MAX_SEGMENTS);
  const current = clamp(Math.round(filled), 0, count);
  const target = clamp(Math.round(index), 0, count - 1) + 1;
  return current === target ? target - 1 : target;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Chemins SVG des tronçons d'un cadran rond (anneau divisé en `segments`
 * secteurs, départ en haut, sens horaire, léger espace entre les tronçons).
 * Le disque est inscrit dans la boîte width × height.
 */
export function gaugeRoundSegmentPaths(width: number, height: number, segments: number): string[] {
  const count = clamp(Math.round(segments), 1, GAUGE_MAX_SEGMENTS);
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const cx = w / 2;
  const cy = h / 2;
  const outer = Math.max(1, Math.min(w, h) / 2 - 2);
  const inner = outer * 0.55;
  const step = (Math.PI * 2) / count;
  // Espace angulaire entre tronçons : il rend leur nombre visible.
  const gap = Math.min(0.09, step * 0.22);
  const point = (radius: number, angle: number): [number, number] => [
    round2(cx + radius * Math.cos(angle)),
    round2(cy + radius * Math.sin(angle)),
  ];
  const paths: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const start = -Math.PI / 2 + index * step + gap / 2;
    const end = -Math.PI / 2 + (index + 1) * step - gap / 2;
    const largeArc = end - start > Math.PI ? 1 : 0;
    const [ox0, oy0] = point(outer, start);
    const [ox1, oy1] = point(outer, end);
    const [ix1, iy1] = point(inner, end);
    const [ix0, iy0] = point(inner, start);
    paths.push(
      `M ${ox0} ${oy0} A ${round2(outer)} ${round2(outer)} 0 ${largeArc} 1 ${ox1} ${oy1} ` +
      `L ${ix1} ${iy1} A ${round2(inner)} ${round2(inner)} 0 ${largeArc} 0 ${ix0} ${iy0} Z`,
    );
  }
  return paths;
}

export interface GaugeBarRect {
  x: number;
  y: number;
  width: number;
  height: number;
  rx: number;
}

/**
 * Rectangles SVG des tronçons d'un cadran en barre : la boîte width × height
 * est divisée en `segments` colonnes séparées par un fin espace.
 */
export function gaugeBarSegmentRects(width: number, height: number, segments: number): GaugeBarRect[] {
  const count = clamp(Math.round(segments), 1, GAUGE_MAX_SEGMENTS);
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  let gap = Math.min(4, w * 0.03);
  let segmentWidth = (w - gap * (count - 1)) / count;
  if (segmentWidth <= 0.5) { gap = 0; segmentWidth = w / count; }
  const rx = round2(Math.min(3, segmentWidth / 2, h / 2));
  const rects: GaugeBarRect[] = [];
  // Curseur cumulé : chaque tronçon part de la fin du précédent (plus gap),
  // et le dernier atteint exactement le bord droit malgré les arrondis.
  let cursor = 0;
  for (let index = 0; index < count; index += 1) {
    const x = round2(cursor);
    const remaining = Math.max(0, w - x);
    const width = index === count - 1 ? round2(remaining) : round2(Math.min(segmentWidth, remaining));
    rects.push({ x, y: 0, width, height: round2(h), rx });
    cursor = x + width + gap;
  }
  return rects;
}
