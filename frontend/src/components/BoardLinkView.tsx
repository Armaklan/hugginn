import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { BoardElement as BoardElementModel } from '../types';
import { computeLinkGeometry, type LinkEndpointResolver } from '../../../shared/linkGeometry.js';
import type { Origin } from './BoardElement';

interface BoardLinkViewProps {
  element: BoardElementModel;
  origin: Origin;
  selected: boolean;
  resolveEndpoint: LinkEndpointResolver;
  onPointerDown: (event: ReactPointerEvent, element: BoardElementModel) => void;
  onDoubleClick: (id: string) => void;
}

/**
 * Rendu d'un lien : courbe de Bézier quadratique entre les bordures des deux
 * éléments, flèches optionnelles à chaque bout et libellé à mi-courbe. La
 * géométrie est recalculée à chaque rendu depuis les positions courantes :
 * déplacer une extrémité fait suivre le lien sans rien persister.
 */
export default function BoardLinkView({ element, origin, selected, resolveEndpoint, onPointerDown, onDoubleClick }: BoardLinkViewProps) {
  const geometry = computeLinkGeometry(element, resolveEndpoint);
  if (!geometry) return null;
  const { bounds } = geometry;
  const width = Math.max(1, bounds.maxX - bounds.minX);
  const height = Math.max(1, bounds.maxY - bounds.minY);
  const viewBox = [bounds.minX, bounds.minY, width, height].join(' ');
  // Seul le clic gauche est absorbé (sélection du lien) : les autres boutons
  // (molette, clic droit) remontent au viewport pour déplacer la vue.
  const handlePointerDown = (event: ReactPointerEvent) => { if (event.button === 0) event.stopPropagation(); onPointerDown(event, element); };
  const handleDoubleClick = (event: ReactMouseEvent) => { event.stopPropagation(); onDoubleClick(element.id); };
  const arrowPoints = (arrow: { points: [number, number][] }) => arrow.points.map((point) => point.join(',')).join(' ');

  return <div
    className={'board-element element-link' + (selected ? ' selected' : '')}
    style={{ left: bounds.minX - origin.x, top: bounds.minY - origin.y, width, height, zIndex: element.z, pointerEvents: 'none' }}
  >
    <svg width="100%" height="100%" viewBox={viewBox} preserveAspectRatio="none" style={{ overflow: 'visible', pointerEvents: 'none' }}>
      {selected && <path className="link-halo" d={geometry.path} fill="none" style={{ stroke: 'var(--accent-bright)' }} strokeWidth={geometry.strokeWidth + 7} strokeLinecap="round" opacity={0.4} />}
      {/* Zone de clic élargie, invisible, au-dessus du trait visible. */}
      <path
        className="link-hit"
        d={geometry.path}
        fill="none"
        stroke="transparent"
        strokeWidth={Math.max(16, geometry.strokeWidth + 12)}
        strokeLinecap="round"
        style={{ pointerEvents: 'stroke' }}
        onPointerDown={handlePointerDown}
        onDoubleClick={handleDoubleClick}
      />
      <path
        className="link-line"
        d={geometry.path}
        fill="none"
        stroke={geometry.color}
        strokeWidth={geometry.strokeWidth}
        strokeLinecap="round"
        strokeDasharray={geometry.dashed ? '9 7' : undefined}
        style={{ pointerEvents: 'none' }}
      />
      {geometry.fromArrow && <polygon className="link-arrow" points={arrowPoints(geometry.fromArrow)} fill={geometry.color} style={{ pointerEvents: 'all' }} onPointerDown={handlePointerDown} onDoubleClick={handleDoubleClick} />}
      {geometry.toArrow && <polygon className="link-arrow" points={arrowPoints(geometry.toArrow)} fill={geometry.color} style={{ pointerEvents: 'all' }} onPointerDown={handlePointerDown} onDoubleClick={handleDoubleClick} />}
    </svg>
    {geometry.label && <span
      className="link-label"
      style={{ left: geometry.labelPoint.x - bounds.minX, top: geometry.labelPoint.y - bounds.minY, color: geometry.color, fontSize: geometry.fontSize, borderColor: geometry.color + '66' }}
      onPointerDown={handlePointerDown}
      onDoubleClick={handleDoubleClick}
    >{geometry.label}</span>}
  </div>;
}
