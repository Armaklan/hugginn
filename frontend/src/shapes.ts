/**
 * Logique pure des formes du tableau (éléments de type 'shape') : kinds
 * supportés, préréglages de création et géométrie SVG (rect, ellipse ou
 * polygone) dérivée des dimensions courantes de l'élément. Aucun accès DOM :
 * fonctions pures testables, rendues par BoardElement.tsx.
 *
 * La géométrie est calculée dans un repère local `0 0 width height` (viewBox
 * SVG identité) et retreinte de la demi-épaisseur du contour pour que le
 * trait ne soit jamais coupé aux bords de la boîte englobante.
 */

export type ShapeKind = 'rect' | 'ellipse' | 'triangle' | 'diamond' | 'hexagon' | 'star';

export const SHAPE_KINDS: ShapeKind[] = ['rect', 'ellipse', 'triangle', 'diamond', 'hexagon', 'star'];

export const SHAPE_LABELS: Record<ShapeKind, string> = {
  rect: 'Rectangle',
  ellipse: 'Ovale / rond',
  triangle: 'Triangle',
  diamond: 'Losange',
  hexagon: 'Hexagone',
  star: 'Étoile',
};

/** Données de forme dans element.data (label, color et fill sont partagés). */
export interface ShapeData {
  label?: string;
  /** Couleur du contour. */
  color?: string;
  /** Couleur de fond ('transparent' ou toute couleur CSS). */
  fill?: string;
  shape?: string;
  strokeWidth?: number;
  dashed?: boolean;
}

export const SHAPE_DEFAULT_COLOR = '#b99c62';
export const SHAPE_DEFAULT_FILL = 'rgba(185,156,98,0.08)';
export const SHAPE_DEFAULT_STROKE_WIDTH = 2;
/** Rayon des coins des rectangles, identique au rendu historique (8px). */
export const SHAPE_RECT_RADIUS = 8;

/** Kind normalisé : toute valeur inconnue retombe sur 'rect'. */
export function shapeKind(data: ShapeData | null | undefined): ShapeKind {
  const value = data?.shape;
  return SHAPE_KINDS.includes(value as ShapeKind) ? (value as ShapeKind) : 'rect';
}

/** Épaisseur de contour bornée à un nombre positif (défaut 2). */
export function shapeStrokeWidth(data: ShapeData | null | undefined): number {
  const raw = Number(data?.strokeWidth);
  if (!Number.isFinite(raw) || raw <= 0) return SHAPE_DEFAULT_STROKE_WIDTH;
  return raw;
}

/** Convertit une couleur quelconque en #rrggbb pour les input type="color". */
export function shapeHexColor(value: unknown, fallback: string): string {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim())) return value.trim();
  return fallback;
}

/** Vrai si le fond est transparent (valeur absente, vide ou 'transparent'). */
export function shapeFillTransparent(fill: unknown): boolean {
  return typeof fill !== 'string' || !fill.trim() || fill.trim() === 'transparent';
}

/** Préréglage de création : kind, libellé et dimensions par défaut. */
export interface ShapePreset {
  id: string;
  kind: ShapeKind;
  label: string;
  width: number;
  height: number;
}

/**
 * Formes proposées à la création dans la barre d'outils. « Rond » est une
 * ellipse de dimensions égales : un rond est un ovale aux côtés égaux, le
 * redimensionner libre le transforme en ovale.
 */
export const SHAPE_PRESETS: ShapePreset[] = [
  { id: 'rect', kind: 'rect', label: 'Rectangle', width: 180, height: 140 },
  { id: 'ellipse', kind: 'ellipse', label: 'Ovale', width: 180, height: 120 },
  { id: 'circle', kind: 'ellipse', label: 'Rond', width: 140, height: 140 },
  { id: 'triangle', kind: 'triangle', label: 'Triangle', width: 160, height: 150 },
  { id: 'diamond', kind: 'diamond', label: 'Losange', width: 150, height: 150 },
  { id: 'hexagon', kind: 'hexagon', label: 'Hexagone', width: 170, height: 150 },
  { id: 'star', kind: 'star', label: 'Étoile', width: 160, height: 160 },
];

export const SHAPE_DEFAULT_PRESET = SHAPE_PRESETS[0];

/** Retrouve un préréglage par son id, avec repli sur le rectangle. */
export function shapePreset(id: string | null | undefined): ShapePreset {
  return SHAPE_PRESETS.find((preset) => preset.id === id) ?? SHAPE_DEFAULT_PRESET;
}

export type ShapeGeometry =
  | { type: 'rect'; x: number; y: number; width: number; height: number; rx: number }
  | { type: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { type: 'polygon'; points: [number, number][] };

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Géométrie SVG d'une forme dans sa boîte `width × height`, retreinte de
 * `inset` (demi-épaisseur du contour) pour garder le trait visible. Le
 * triangle remplit sa boîte (sommet haut, base sur les coins bas) ; losange,
 * hexagone et étoile sont inscrits dans l'ellipse de la boîte retreinte.
 */
export function shapeGeometry(kind: ShapeKind, width: number, height: number, strokeWidth: number): ShapeGeometry {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  // Inset borné à la moitié des dimensions : sur une toute petite boîte, le
  // contour ne doit pas repousser la géométrie hors de la boîte.
  const inset = Math.min(Math.max(0, strokeWidth) / 2, w / 2, h / 2);
  const innerWidth = Math.max(0, w - inset * 2);
  const innerHeight = Math.max(0, h - inset * 2);
  const cx = w / 2;
  const cy = h / 2;
  const rx = innerWidth / 2;
  const ry = innerHeight / 2;
  if (kind === 'rect') {
    return { type: 'rect', x: inset, y: inset, width: innerWidth, height: innerHeight, rx: Math.min(SHAPE_RECT_RADIUS, rx, ry) };
  }
  if (kind === 'ellipse') {
    return { type: 'ellipse', cx, cy, rx, ry };
  }
  // Sommet d'angle `angle` (degrés, 0 = est, sens horaire écran) sur l'ellipse inscrite.
  const vertex = (angle: number, scale = 1): [number, number] => {
    const radians = (angle * Math.PI) / 180;
    return [round2(cx + Math.cos(radians) * rx * scale), round2(cy + Math.sin(radians) * ry * scale)];
  };
  if (kind === 'triangle') {
    // Triangle isocèle pointe en haut : sommet au milieu du bord haut, base
    // sur les coins bas, pour remplir toute la boîte englobante.
    return {
      type: 'polygon',
      points: [
        [round2(cx), round2(inset)],
        [round2(w - inset), round2(h - inset)],
        [round2(inset), round2(h - inset)],
      ],
    };
  }
  if (kind === 'diamond') {
    return { type: 'polygon', points: [vertex(-90), vertex(0), vertex(90), vertex(180)] };
  }
  if (kind === 'hexagon') {
    return { type: 'polygon', points: [0, 1, 2, 3, 4, 5].map((index) => vertex(-90 + index * 60)) };
  }
  // Étoile à 5 branches : 10 sommets alternant rayon externe et interne.
  const inner = 0.45;
  const points: [number, number][] = [];
  for (let index = 0; index < 5; index += 1) {
    points.push(vertex(-90 + index * 72));
    points.push(vertex(-90 + index * 72 + 36, inner));
  }
  return { type: 'polygon', points };
}
