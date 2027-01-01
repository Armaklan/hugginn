import { useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { BoardElement, CropRect } from '../types';
import type { Origin } from './BoardElement';
import type { Point, ResizeHandle } from '../elementInteractions';
import { dragCropRect, normalizeCrop, type CropDragMode } from '../elementCrop';

interface CropOverlayProps {
  element: BoardElement;
  origin: Origin;
  /** Rectangle courant, en coordonnées relatives (0..1) de la boîte de l'élément. */
  rect: CropRect;
  /** Convertit un événement pointeur en coordonnées locales de l'élément
   *  (0..width, 0..height), rotation inverse comprise — fourni par le Board. */
  toLocal: (event: { clientX: number; clientY: number }) => Point;
  onRectChange: (rect: CropRect) => void;
}

const HANDLES: ResizeHandle[] = ['tl', 'tc', 'tr', 'rc', 'br', 'bc', 'bl', 'lc'];

interface DragState {
  mode: CropDragMode;
  startLocal: Point;
  startRect: CropRect;
  pointerId: number;
}

/**
 * Surcouche de rognage interactive, rendue dans le monde du board par-dessus
 * l'élément : zones assombries hors du rectangle, rectangle déplaçable et
 * poignées de redimensionnement. Le rectangle reste en coordonnées relatives ;
 * l'application du rognage (géométrie + data.crop) est gérée par le Board.
 * L'overlay capture le pointeur pendant le glisser et bloque les interactions
 * habituelles de l'élément (déplacement, sélection).
 */
export default function CropOverlay({ element, origin, rect, toLocal, onRectChange }: CropOverlayProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const width = Math.max(1, element.width);
  const height = Math.max(1, element.height);
  const normalized = normalizeCrop(rect);
  // Rectangle en pixels locaux, dans le repère non tourné de l'élément.
  const box = {
    left: normalized.x * width,
    top: normalized.y * height,
    width: normalized.w * width,
    height: normalized.h * height,
  };

  const startDrag = (event: ReactPointerEvent, mode: CropDragMode) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    dragRef.current = { mode, startLocal: toLocal(event), startRect: normalized, pointerId: event.pointerId };
    // Capture optionnelle : jsdom (tests) ne l'implémente pas.
    rootRef.current?.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.stopPropagation();
    const local = toLocal(event);
    const dx = (local.x - drag.startLocal.x) / width;
    const dy = (local.y - drag.startLocal.y) / height;
    onRectChange(dragCropRect(drag.startRect, drag.mode, dx, dy));
  };

  const endDrag = (event: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    if (rootRef.current?.hasPointerCapture?.(event.pointerId)) rootRef.current.releasePointerCapture(event.pointerId);
  };

  // Zones assombries autour du rectangle, dans le repère local de l'élément.
  const shades = [
    { left: 0, top: 0, width, height: box.top },
    { left: 0, top: box.top + box.height, width, height: Math.max(0, height - box.top - box.height) },
    { left: 0, top: box.top, width: box.left, height: box.height },
    { left: box.left + box.width, top: box.top, width: Math.max(0, width - box.left - box.width), height: box.height },
  ];

  return <div
    ref={rootRef}
    className="crop-overlay"
    style={{
      left: element.x - origin.x,
      top: element.y - origin.y,
      width,
      height,
      transform: `rotate(${element.rotation || 0}deg)`,
    }}
    onPointerDown={(event) => event.stopPropagation()}
    onPointerMove={handlePointerMove}
    onPointerUp={endDrag}
    onPointerCancel={endDrag}
  >
    {shades.map((shade, index) => <div key={index} className="crop-shade" style={shade} />)}
    <div
      className="crop-rect"
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
      onPointerDown={(event) => startDrag(event, 'move')}
    >
      {HANDLES.map((handle) => <button
        key={handle}
        type="button"
        className={`crop-handle crop-handle-${handle}`}
        aria-label={`Redimensionner le rectangle de rognage · ${handle}`}
        onPointerDown={(event) => startDrag(event, handle)}
      />)}
    </div>
  </div>;
}
