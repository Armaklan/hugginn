/**
 * Logique pure du rognage des éléments du tableau (images et jetons) :
 * rectangle de rognage en coordonnées relatives, application à la géométrie
 * de l'élément et clips CSS des formes géométriques (ovale, cercle, losange…).
 * Aucun accès DOM : fonctions pures testables, rendues par BoardElement.tsx
 * et pilotées par Board.tsx / SelectionToolbar.tsx.
 *
 * Le rognage rectangle ne déforme pas le contenu : la boîte de l'élément
 * rétrécit au rectangle choisi et le contenu est décalé d'autant pour rester
 * visuellement en place (comme un rognage classique dans un éditeur d'image).
 * `data.crop` cumule les rognages successifs en coordonnées relatives du
 * contenu source (0..1), ce qui permet de rogner plusieurs fois de suite.
 */

import type { BoardElement, CropRect, CropShape } from './types';
import type { ResizeHandle } from './elementInteractions';
import { SHAPE_KINDS, type ShapeKind } from './shapes';

/** Taille minimale d'un rognage, en fraction du contenu (2 %). */
export const MIN_CROP_SIZE = 0.02;
/** Cadre complet : aucun rognage. */
export const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };

const finite = (value: unknown, fallback: number): number => {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
};
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** Normalise un rectangle de rognage quelconque : dimensions bornées à
 *  [MIN_CROP_SIZE, 1] et origine bornée pour rester dans le cadre. */
export function normalizeCrop(value: unknown): CropRect {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const w = clamp(finite(raw.w, 1), MIN_CROP_SIZE, 1);
  const h = clamp(finite(raw.h, 1), MIN_CROP_SIZE, 1);
  const x = clamp(finite(raw.x, 0), 0, 1 - w);
  const y = clamp(finite(raw.y, 0), 0, 1 - h);
  return { x, y, w, h };
}

/** Vrai si le rognage retire réellement quelque chose au cadre complet. */
export function hasCrop(crop: CropRect): boolean {
  return crop.x > 0 || crop.y > 0 || crop.w < 1 || crop.h < 1;
}

/** Types d'éléments qui peuvent être rognés (contenu image). Prédicat de type :
 *  narrow aussi la valeur null/undefined. */
export function isCropable(element: BoardElement | null | undefined): element is BoardElement {
  return !!element && (element.type === 'image' || element.type === 'token');
}

/**
 * Applique un rognage interactif à un élément : `rect` est le sous-rectangle
 * conservé, en coordonnées relatives (0..1) de la boîte COURANTE de l'élément.
 * Retourne le patch (géométrie + data.crop cumulé) à envoyer ; le contenu
 * reste visuellement en place, seule la boîte rétrécit.
 *
 * Pour un élément tourné, le centre de rotation (centre de la boîte) change
 * avec le rognage : la nouvelle origine compense cette rotation pour que le
 * contenu reste strictement au même endroit dans le repère monde. Quand
 * rotation = 0, la formule se réduit à origin + rect * taille.
 */
export function applyCropRect(element: BoardElement, rect: CropRect): Partial<BoardElement> {
  const current = normalizeCrop(element.data?.crop);
  const target = normalizeCrop(rect);
  const crop = normalizeCrop({
    x: current.x + target.x * current.w,
    y: current.y + target.y * current.h,
    w: target.w * current.w,
    h: target.h * current.h,
  });
  const width = Math.max(1, target.w * element.width);
  const height = Math.max(1, target.h * element.height);
  // Moitié de la réduction de chaque dimension, et origine du rectangle dans
  // le repère local de l'ancienne boîte, recentrée sur cette réduction.
  const halfDiffX = (element.width - width) / 2;
  const halfDiffY = (element.height - height) / 2;
  const localX = target.x * element.width - halfDiffX;
  const localY = target.y * element.height - halfDiffY;
  // Même matrice de rotation que boardGeometry.getElementBounds (CSS rotate).
  const angle = ((element.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: element.x + halfDiffX + localX * cos - localY * sin,
    y: element.y + halfDiffY + localX * sin + localY * cos,
    width,
    height,
    data: { crop },
  };
}

/**
 * Style du contenu rogné à l'intérieur du cadre de l'élément : le contenu est
 * ramené à la taille du cadre complet puis décalé, le cadre (overflow hidden)
 * ne montrant que la fenêtre de rognage. Pourcentages relatifs au cadre ;
 * identique au rendu d'origine quand crop = FULL_CROP.
 */
export function cropInnerStyle(crop: CropRect): { width: string; height: string; left: string; top: string } {
  const normalized = normalizeCrop(crop);
  return {
    width: `${100 / normalized.w}%`,
    height: `${100 / normalized.h}%`,
    left: `${(-normalized.x / normalized.w) * 100}%`,
    top: `${(-normalized.y / normalized.h) * 100}%`,
  };
}

// --- Formes de rognage (clip CSS) -------------------------------------------

/** Formes proposées dans le menu « Forme » de la barre de sélection. 'rect'
 *  signifie « aucun rognage en forme » (rendu rectangle d'origine). */
export const CROP_SHAPES: { id: CropShape; label: string }[] = [
  { id: 'rect', label: 'Aucune' },
  { id: 'ellipse', label: 'Ovale' },
  { id: 'circle', label: 'Cercle' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'diamond', label: 'Losange' },
  { id: 'hexagon', label: 'Hexagone' },
  { id: 'star', label: 'Étoile' },
];

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Polygone d'une étoile à `points` branches, inscrite dans la boîte (pourcentages). */
function starPolygon(points = 5, innerRatio = 0.382): string {
  const coords: string[] = [];
  for (let index = 0; index < points * 2; index += 1) {
    const radius = index % 2 === 0 ? 50 : 50 * innerRatio;
    const angle = ((-90 + index * (180 / points)) * Math.PI) / 180;
    coords.push(`${round2(50 + Math.cos(angle) * radius)}% ${round2(50 + Math.sin(angle) * radius)}%`);
  }
  return `polygon(${coords.join(', ')})`;
}

const CROP_CLIP_PATHS: Record<CropShape, string> = {
  rect: '',
  ellipse: 'ellipse(50% 50% at 50% 50%)',
  circle: 'circle(closest-side at 50% 50%)',
  triangle: 'polygon(50% 0%, 100% 100%, 0% 100%)',
  diamond: 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)',
  hexagon: 'polygon(25% 0%, 75% 0%, 100% 50%, 75% 100%, 25% 100%, 0% 50%)',
  star: starPolygon(),
};

/** Clip CSS d'une forme de rognage, ou undefined pour un rendu rectangle
 *  (forme absente, null, 'rect' ou inconnue). */
export function cropClipPath(shape: unknown): string | undefined {
  if (typeof shape !== 'string') return undefined;
  return CROP_CLIP_PATHS[shape as CropShape] || undefined;
}

/** Patch qui applique une forme de rognage ('rect' ou null la retire). Seule
 *  la clé modifiée est envoyée : le serveur fusionne data clé par clé. */
export function shapeCropPatch(shape: CropShape | null): Partial<BoardElement> {
  return { data: { cropShape: shape && shape !== 'rect' ? shape : null } };
}

/** Vrai si la forme est une forme de rognage connue (pour les libellés). */
export function isCropShape(value: unknown): value is CropShape {
  return value === 'circle' || SHAPE_KINDS.includes(value as ShapeKind);
}

// --- Glisser du rectangle de rognage ----------------------------------------

/** Mode de glisser du rectangle de rognage : déplacement ('move') ou
 *  redimensionnement par une poignée (mêmes identifiants que le
 *  redimensionnement d'élément, voir elementInteractions.ts). */
export type CropDragMode = 'move' | ResizeHandle;

/**
 * Rectangle de rognage résultant d'un glisser. `mode` = 'move' translate le
 * rectangle sans le déformer ; une poignée déplace le ou les bords
 * correspondants. `dx`/`dy` sont des fractions de la boîte de l'élément. Le
 * résultat reste borné dans le cadre [0..1], avec une taille minimale
 * MIN_CROP_SIZE.
 */
export function dragCropRect(start: CropRect, mode: CropDragMode, dx: number, dy: number): CropRect {
  const initial = normalizeCrop(start);
  if (mode === 'move') {
    // normalizeCrop borne l'origine à [0, 1 - taille] : le rectangle reste
    // entièrement dans le cadre.
    return normalizeCrop({ x: initial.x + dx, y: initial.y + dy, w: initial.w, h: initial.h });
  }
  let left = initial.x;
  let top = initial.y;
  let right = initial.x + initial.w;
  let bottom = initial.y + initial.h;
  if (mode === 'tl' || mode === 'lc' || mode === 'bl') left = clamp(left + dx, 0, right - MIN_CROP_SIZE);
  if (mode === 'tr' || mode === 'rc' || mode === 'br') right = clamp(right + dx, left + MIN_CROP_SIZE, 1);
  if (mode === 'tl' || mode === 'tc' || mode === 'tr') top = clamp(top + dy, 0, bottom - MIN_CROP_SIZE);
  if (mode === 'bl' || mode === 'bc' || mode === 'br') bottom = clamp(bottom + dy, top + MIN_CROP_SIZE, 1);
  return normalizeCrop({ x: left, y: top, w: right - left, h: bottom - top });
}
