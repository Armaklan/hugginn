import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { Lock } from 'lucide-react';
import { authenticatedFileUrl } from '../api';
import type { BoardElement as BoardElementModel, Tool } from '../types';
import { gaugeBarSegmentRects, gaugeFilledCount, gaugeRoundSegmentPaths, gaugeSegmentColor, gaugeSegmentCount, gaugeShape } from '../gauge';
import { SHAPE_DEFAULT_COLOR, shapeGeometry, shapeKind, shapeStrokeWidth, type ShapeData } from '../shapes';
import { cropClipPath, cropInnerStyle, hasCrop, normalizeCrop } from '../elementCrop';

import type { ResizeHandle } from '../elementInteractions';
export type { ResizeHandle } from '../elementInteractions';
export interface Origin { x: number; y: number }

interface BoardElementProps {
  element: BoardElementModel;
  origin: Origin;
  selected: boolean;
  tool: Tool;
  /** Aperçu texte du contenu d'une carte (issu de sa note liée). */
  cardPreview?: string;
  /** Source en attente d'un lien en cours de création (outil Lien). */
  linkSource?: boolean;
  /** Appui sur un tronçon de cadran (le remplissage est appliqué au clic). */
  onGaugeSegmentPress?: (elementId: string, index: number) => void;
  onPointerDown: (event: ReactPointerEvent, element: BoardElementModel) => void;
  onDoubleClick: (id: string) => void;
  onResizeStart: (event: ReactPointerEvent, element: BoardElementModel, handle: ResizeHandle) => void;
}

const handles: { id: ResizeHandle; label: string }[] = [
  { id: 'tl', label: 'coin haut gauche' },
  { id: 'tc', label: 'bord haut' },
  { id: 'tr', label: 'coin haut droit' },
  { id: 'rc', label: 'bord droit' },
  { id: 'br', label: 'coin bas droit' },
  { id: 'bc', label: 'bord bas' },
  { id: 'bl', label: 'coin bas gauche' },
  { id: 'lc', label: 'bord gauche' },
];

/** Cadran : anneau ou barre divisé en tronçons, libellé affiché en dessous.
 *  Un appui sur un tronçon est signalé via onSegmentPress ; l'événement
 *  continue de bubbler pour permettre sélection et glisser-déposer. */
function GaugeView({ element, width, height, onSegmentPress }: { element: BoardElementModel; width: number; height: number; onSegmentPress?: (elementId: string, index: number) => void }) {
  const data = element.data;
  const count = gaugeSegmentCount(data);
  const filledCount = gaugeFilledCount(data);
  const press = (index: number) => () => onSegmentPress?.(element.id, index);
  return <>
    <svg className="gauge-svg" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      {gaugeShape(data) === 'round'
        ? gaugeRoundSegmentPaths(width, height, count).map((d, index) => (
          <path key={index} d={d} className="gauge-segment" fill={gaugeSegmentColor(data, index < filledCount)} onPointerDown={press(index)} />
        ))
        : gaugeBarSegmentRects(width, height, count).map((rect, index) => (
          <rect key={index} {...rect} className="gauge-segment" fill={gaugeSegmentColor(data, index < filledCount)} onPointerDown={press(index)} />
        ))}
    </svg>
    {data.label ? <span className="gauge-label">{data.label}</span> : null}
  </>;
}

/** Forme (rectangle, ovale, triangle, losange, hexagone, étoile) : rendu SVG
 *  dans un viewBox identité `0 0 width height`, contour et fond pilotés par
 *  data.color / data.fill. La géométrie est calculée par shapes.ts. */
function ShapeView({ element, width, height }: { element: BoardElementModel; width: number; height: number }) {
  const data = element.data as ShapeData & Record<string, any>;
  const strokeWidth = shapeStrokeWidth(data);
  const stroke = typeof data.color === 'string' && data.color ? data.color : SHAPE_DEFAULT_COLOR;
  const fill = typeof data.fill === 'string' && data.fill ? data.fill : 'transparent';
  const geometry = shapeGeometry(shapeKind(data), width, height, strokeWidth);
  const common = {
    fill,
    stroke,
    strokeWidth,
    strokeDasharray: data.dashed ? '10 9' : undefined,
    strokeLinejoin: 'round' as const,
  };
  return <>
    <svg className="shape-svg" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      {geometry.type === 'rect' && <rect x={geometry.x} y={geometry.y} width={geometry.width} height={geometry.height} rx={geometry.rx} {...common} />}
      {geometry.type === 'ellipse' && <ellipse cx={geometry.cx} cy={geometry.cy} rx={geometry.rx} ry={geometry.ry} {...common} />}
      {geometry.type === 'polygon' && <polygon points={geometry.points.map((point) => point.join(',')).join(' ')} {...common} />}
    </svg>
    {data.label ? <span className="shape-label" style={{ color: stroke }}>{data.label}</span> : null}
  </>;
}

/** Image rognée (image ou jeton) : quand data.crop est actif, le contenu est
 *  ramené à la taille du cadre complet puis décalé dans un cadre overflow
 *  hidden qui ne montre que la fenêtre de rognage ; data.cropShape applique en
 *  plus un clip CSS géométrique sur ce cadre. Sans rognage, l'image est rendue
 *  directement, strictement comme avant. */
function CroppedImage({ element, className, src, alt, clipPath }: { element: BoardElementModel; className?: string; src: string; alt: string; clipPath?: string }) {
  const crop = normalizeCrop(element.data?.crop);
  const img = <img className={className} src={src} alt={alt} draggable={false} />;
  if (!hasCrop(crop) && !clipPath) return img;
  return <div className="element-crop-frame" style={clipPath ? { clipPath } : undefined}>
    <div className="element-crop-inner" style={cropInnerStyle(crop)}>{img}</div>
  </div>;
}

export default function BoardElementView({ element, origin, selected, tool, cardPreview, linkSource, onGaugeSegmentPress, onPointerDown, onDoubleClick, onResizeStart }: BoardElementProps) {
  const data = element.data as Record<string, any>;
  const width = Math.max(1, element.width);
  const height = Math.max(1, element.height);
  const style: CSSProperties = {
    left: element.x - origin.x,
    top: element.y - origin.y,
    width,
    height,
    zIndex: element.z,
    transform: `rotate(${element.rotation || 0}deg)`,
  };
  const common = {
    className: `board-element element-${element.type} ${selected ? 'selected' : ''} ${tool === 'select' && !element.locked ? 'movable' : ''} ${element.locked ? 'locked' : ''} ${linkSource ? 'link-source' : ''}`,
    style,
    onPointerDown: (event: ReactPointerEvent) => onPointerDown(event, element),
    onDoubleClick: (event: ReactMouseEvent) => { event.stopPropagation(); onDoubleClick(element.id); },
  };
  const lockBadge = element.locked
    ? <span className="element-lock-badge" title="Position verrouillée"><Lock size={10} strokeWidth={2.5} /></span>
    : null;
  // Rognage en forme géométrique : clip CSS porté par le visuel de l'élément
  // (anneau compris pour un jeton), jamais par les poignées ni les libellés.
  const clipPath = cropClipPath(data.cropShape);
  const renderHandles = () => selected && tool === 'select' && !element.locked ? <>
    {handles.map((handle) => <button
      key={handle.id}
      type="button"
      className={`selection-handle handle-${handle.id}`}
      data-resize-handle={handle.id}
      aria-label={`Redimensionner ${String(data.label || data.text || element.type)} · ${handle.label}`}
      title={`Redimensionner · ${handle.label}`}
      onPointerDown={(event) => { if (event.button === 0) { event.preventDefault(); event.stopPropagation(); } onResizeStart(event, element, handle.id); }}
    />)}
    <span className="selection-label">Glisser pour déplacer · poignées pour redimensionner</span>
  </> : null;

  if (element.type === 'draw') {
    const points = (data.points || []).map((point: [number, number]) => point.join(',')).join(' ');
    const viewBox = [element.x, element.y, width, height].join(' ');
    return <div {...common} style={{ ...style, pointerEvents: 'none' }}>
      <svg width="100%" height="100%" viewBox={viewBox} preserveAspectRatio="none" style={{ overflow: 'visible', pointerEvents: 'none' }}>
        <polyline
          points={points}
          fill="none"
          stroke={data.color || '#d7b46a'}
          strokeWidth={data.strokeWidth || 4}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={data.dashed ? '10 9' : undefined}
          style={{ pointerEvents: 'stroke' }}
          onPointerDown={(event) => { event.stopPropagation(); onPointerDown(event, element); }}
        />
      </svg>
      {lockBadge}
      {renderHandles()}
    </div>;
  }

  return <div {...common}>
    {element.type === 'token' && <><div className="token-circle" style={{ borderColor: data.ring || data.color || '#d7b46a', boxShadow: `0 0 0 4px ${data.color || '#d7b46a'}22, 0 8px 18px #0008`, clipPath }}><CroppedImage element={element} src={authenticatedFileUrl(data.image || '/avatars/lyra.svg')} alt={data.label || 'Jeton'} /></div><span className="token-label" style={{ background: data.color || '#d7b46a' }}>{data.label}</span>{data.status === 'enemy' && <span className="enemy-marker">!</span>}</>}
    {element.type === 'image' && <><CroppedImage element={element} className="board-image" src={authenticatedFileUrl(data.image)} alt={data.label || 'Image'} clipPath={clipPath} />{data.label && <span className="image-label">{data.label}</span>}</>}
    {element.type === 'note' && <>
      <div className="note-surface" style={{ background: data.color || '#e7c76d' }} />
      <button type="button" className="note-edit-button" aria-label="Modifier la note" title="Modifier la note" onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onDoubleClick(element.id); }}>✎</button>
      <div className="note-fold" style={{ background: data.color || '#e7c76d' }} /><div className="note-pin" /><p>{data.text}</p><span className="note-author">{data.author || 'Note de table'}</span>
    </>}
    {element.type === 'shape' && <ShapeView element={element} width={width} height={height} />}
    {element.type === 'text' && <div className="board-text" style={{ color: data.color || '#e8e0cd', fontSize: data.fontSize || 18, textAlign: data.align || 'left' }}>{data.text}</div>}
    {element.type === 'card' && <div className="card-surface" style={{ borderLeftColor: data.color || '#d7b46a' }}>
      <strong className="card-title">{data.label || 'Carte'}</strong>
      {cardPreview ? <p className="card-preview">{cardPreview}</p> : null}
      {Array.isArray(data.tags) && data.tags.length > 0 && <div className="card-tags">{data.tags.map((tag: string) => <span key={tag} className="card-tag">{tag}</span>)}</div>}
    </div>}
    {element.type === 'gauge' && <GaugeView element={element} width={width} height={height} onSegmentPress={onGaugeSegmentPress} />}
    {lockBadge}
    {renderHandles()}
  </div>;
}
