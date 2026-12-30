import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent, type DragEvent as ReactDragEvent } from 'react';
import { Cloud, MapPin, Navigation, Upload, X } from 'lucide-react';
import BoardElementView from './BoardElement';
import { getDragPatch, getResizePatch, type ResizeHandle } from '../elementInteractions';
import { boundsSize, getBoardBounds, unionBounds } from '../boardGeometry';
import type { BoardBounds, BoardElement, Camera, Presence, RoomState, Tool } from '../types';

interface Point { x: number; y: number }
interface DragState { id: string; element: BoardElement; start: Point; startClient: Point; pointerId: number; moved: boolean; lastPatch: Partial<BoardElement> }
interface ResizeState { id: string; element: BoardElement; handle: ResizeHandle; start: Point; lastPatch: Partial<BoardElement> }
interface PanState { startX: number; startY: number; camera: Camera }
interface AssetDrop { src: string; label?: string; type?: string; kind?: string; color?: string }

interface BoardProps {
  room: RoomState;
  tool: Tool;
  onToolChange: (tool: Tool) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  camera: Camera;
  onCameraChange: (camera: Camera) => void;
  fitSignal: number;
  presence: Presence[];
  self: Presence | null;
  onAddElement: (element: BoardElement) => void;
  onUpdateElement: (id: string, patch: Partial<BoardElement>, sync?: boolean) => void;
  onEditElement: (id: string) => void;
  onOpenLibrary: () => void;
  onDropFiles: (files: File[], point: Point) => void;
  onDropAsset: (asset: AssetDrop, point: Point) => void;
  onCursor: (point: Point | null) => void;
  onNotify: (text: string) => void;
}

const uid = () => typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'element-' + Date.now() + '-' + Math.random().toString(16).slice(2);
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const MIN_SCALE = 0.05;
const MAX_SCALE = 4;

function copyElement(element: BoardElement): BoardElement {
  return { ...element, data: { ...element.data, points: element.data.points?.map((point) => [point[0], point[1]] as [number, number]) } };
}

export default function Board({ room, tool, onToolChange, selectedId, onSelect, camera, onCameraChange, fitSignal, presence, self, onAddElement, onUpdateElement, onEditElement, onOpenLibrary, onDropFiles, onDropAsset, onCursor, onNotify }: BoardProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef(camera);
  const dragRef = useRef<DragState | null>(null);
  const resizeRef = useRef<ResizeState | null>(null);
  const panRef = useRef<PanState | null>(null);
  const drawRef = useRef<BoardElement | null>(null);
  const spaceRef = useRef(false);
  const lastSyncRef = useRef(0);
  const [draft, setDraft] = useState<BoardElement | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [hintVisible, setHintVisible] = useState(true);
  cameraRef.current = camera;

  const fit = () => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    const bounds = getBoardBounds(room.board, room.elements);
    const size = boundsSize(bounds);
    const scale = clamp(Math.min((rect.width - 42) / size.width, (rect.height - 42) / size.height), MIN_SCALE, 1.15);
    onCameraChange({ scale, x: (rect.width - size.width * scale) / 2 - bounds.minX * scale, y: (rect.height - size.height * scale) / 2 - bounds.minY * scale });
  };

  useEffect(() => { const timer = window.setTimeout(fit, 60); return () => window.clearTimeout(timer); }, [room.id, room.sceneId, fitSignal]);
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      // Ne pas voler l'Espace aux zones de saisie, y compris les éditeurs
      // rich text en contenteditable (journal Crepe) : même garde-fou que
      // les raccourcis de HugginnApp.
      if (['INPUT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable) return;
      if (event.code === 'Space') { spaceRef.current = true; setSpacePressed(true); event.preventDefault(); }
    };
    const up = (event: KeyboardEvent) => { if (event.code === 'Space') { spaceRef.current = false; setSpacePressed(false); } };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []);

  const pointFromEvent = (event: { clientX: number; clientY: number }): Point => {
    const rect = viewportRef.current!.getBoundingClientRect();
    const current = cameraRef.current;
    return { x: (event.clientX - rect.left - current.x) / current.scale, y: (event.clientY - rect.top - current.y) / current.scale };
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button === 1 || tool === 'pan' || spaceRef.current) {
      panRef.current = { startX: event.clientX, startY: event.clientY, camera: cameraRef.current };
      viewportRef.current?.setPointerCapture(event.pointerId);
      event.preventDefault(); return;
    }
    if (event.button !== 0) return;
    const point = pointFromEvent(event);
    if (tool === 'select') { onSelect(null); return; }
    if (tool === 'image') { onOpenLibrary(); return; }
    if (tool === 'draw') {
      const element: BoardElement = { id: uid(), type: 'draw', x: point.x, y: point.y, width: 1, height: 1, rotation: 0, z: room.elements.length + 1, data: { color: '#d7b46a', strokeWidth: 4, points: [[point.x, point.y]] } };
      drawRef.current = element; setDraft(element); viewportRef.current?.setPointerCapture(event.pointerId); return;
    }
    const base = { id: uid(), x: point.x - 70, y: point.y - 45, rotation: 0, z: room.elements.length + 1 };
    let element: BoardElement;
    if (tool === 'note') element = { ...base, type: 'note', width: 230, height: 150, data: { text: 'Nouvelle note\nCliquez deux fois pour modifier.', color: '#e7c76d', author: 'Note du MJ' } };
    else if (tool === 'text') element = { ...base, type: 'text', width: 260, height: 48, data: { text: 'Nouveau texte', color: '#e8e0cd', fontSize: 20 } };
    else element = { ...base, type: 'shape', width: 180, height: 140, data: { shape: 'rect', color: '#b99c62', fill: 'rgba(185,156,98,0.08)', strokeWidth: 2 } };
    onAddElement(element); onSelect(element.id); onToolChange('select');
  };

  const handleElementPointerDown = (event: ReactPointerEvent, element: BoardElement) => {
    if (tool !== 'select' || event.button !== 0) return;
    event.stopPropagation(); onSelect(element.id);
    dragRef.current = {
      id: element.id,
      element: copyElement(element),
      start: pointFromEvent(event),
      startClient: { x: event.clientX, y: event.clientY },
      pointerId: event.pointerId,
      moved: false,
      lastPatch: { x: element.x, y: element.y },
    };
    resizeRef.current = null;
    // Ne capturer qu’au début du glisser : un simple clic doit pouvoir devenir un dblclick.

  };

  const handleResizeStart = (event: ReactPointerEvent, element: BoardElement, handle: ResizeHandle) => {
    if (tool !== 'select' || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation(); onSelect(element.id);
    resizeRef.current = { id: element.id, element: copyElement(element), handle, start: pointFromEvent(event), lastPatch: { x: element.x, y: element.y, width: element.width, height: element.height } };
    dragRef.current = null;
    viewportRef.current?.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const point = pointFromEvent(event); onCursor(point);
    if (panRef.current) {
      const pan = panRef.current;
      onCameraChange({ ...pan.camera, x: pan.camera.x + event.clientX - pan.startX, y: pan.camera.y + event.clientY - pan.startY }); return;
    }
    if (dragRef.current) {
      const drag = dragRef.current;
      if (event.buttons === 0) { dragRef.current = null; return; }
      const distance = Math.hypot(event.clientX - drag.startClient.x, event.clientY - drag.startClient.y);
      if (!drag.moved && distance < 4) return;
      if (!drag.moved) {
        drag.moved = true;
        viewportRef.current?.setPointerCapture(drag.pointerId);
      }
      const patch = getDragPatch(drag.element, drag.start, point);
      drag.lastPatch = patch; onUpdateElement(drag.id, patch, false);
      if (Date.now() - lastSyncRef.current > 45) { lastSyncRef.current = Date.now(); onUpdateElement(drag.id, patch, true); }
      return;
    }
    if (resizeRef.current) {
      const resize = resizeRef.current;
      const patch = getResizePatch(resize.element, resize.handle, resize.start, point);
      resize.lastPatch = patch; onUpdateElement(resize.id, patch, false);
      if (Date.now() - lastSyncRef.current > 45) { lastSyncRef.current = Date.now(); onUpdateElement(resize.id, patch, true); }
      return;
    }
    if (drawRef.current) {
      const current = drawRef.current;
      const points = current.data.points || [];
      const previous = points[points.length - 1];
      if (!previous || Math.hypot(point.x - previous[0], point.y - previous[1]) > 4) {
        const nextPoints = [...points, [point.x, point.y] as [number, number]];
        const xs = nextPoints.map((item) => item[0]);
        const ys = nextPoints.map((item) => item[1]);
        const minX = Math.min(...xs); const maxX = Math.max(...xs);
        const minY = Math.min(...ys); const maxY = Math.max(...ys);
        const next = { ...current, x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY), data: { ...current.data, points: nextPoints } };
        drawRef.current = next; setDraft(next);
      }
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current) {
      const drag = dragRef.current;
      if (drag.moved) onUpdateElement(drag.id, drag.lastPatch, true);
      dragRef.current = null;
    }
    if (resizeRef.current) { const resize = resizeRef.current; onUpdateElement(resize.id, resize.lastPatch, true); resizeRef.current = null; }
    if (drawRef.current) {
      const element = drawRef.current;
      if ((element.data.points || []).length > 1) { onAddElement(element); onSelect(element.id); }
      drawRef.current = null; setDraft(null); onToolChange('select');
    }
    panRef.current = null;
    if (viewportRef.current?.hasPointerCapture(event.pointerId)) viewportRef.current.releasePointerCapture(event.pointerId);
  };

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    const rect = viewportRef.current!.getBoundingClientRect();
    const current = cameraRef.current;
    const screen = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const world = { x: (screen.x - current.x) / current.scale, y: (screen.y - current.y) / current.scale };
    const scale = clamp(current.scale * (event.deltaY > 0 ? 0.92 : 1.08), MIN_SCALE, MAX_SCALE);
    onCameraChange({ scale, x: screen.x - world.x * scale, y: screen.y - world.y * scale });
  };

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault(); setDropActive(false);
    const point = pointFromEvent(event);
    const files = Array.from(event.dataTransfer.files).filter((file) => file.type.startsWith('image/'));
    if (files.length) { onDropFiles(files, point); return; }
    const raw = event.dataTransfer.getData('application/x-hugginn-asset');
    if (raw) { try { onDropAsset(JSON.parse(raw), point); } catch { onNotify('Cet élément ne peut pas être ajouté.'); } }
  };

  const contentBounds = getBoardBounds(room.board, draft ? [...room.elements, draft] : room.elements);
  let renderBounds: BoardBounds = contentBounds;
  const viewport = viewportRef.current;
  if (viewport) {
    const rect = viewport.getBoundingClientRect();
    renderBounds = unionBounds(contentBounds, {
      minX: -camera.x / camera.scale,
      minY: -camera.y / camera.scale,
      maxX: (rect.width - camera.x) / camera.scale,
      maxY: (rect.height - camera.y) / camera.scale,
    });
  }
  const origin = { x: renderBounds.minX, y: renderBounds.minY };
  const size = boundsSize(renderBounds);
  const worldTransform = 'translate(' + (camera.x + renderBounds.minX * camera.scale) + 'px, ' + (camera.y + renderBounds.minY * camera.scale) + 'px) scale(' + camera.scale + ')';
  const sortedElements = [...room.elements].sort((a, b) => a.z - b.z);
  const remoteCursors = presence.filter((player) => player.id !== self?.id && player.cursor);
  const contentSize = boundsSize(contentBounds);

  return <div ref={viewportRef} className={'board-viewport tool-' + tool + (spacePressed ? ' space-pressed' : '') + (dropActive ? ' is-dragging-file' : '')} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp} onPointerLeave={() => onCursor(null)} onWheel={handleWheel} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDropActive(true); }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropActive(false); }} onDrop={handleDrop}>
    <div className="board-world" style={{ width: size.width, height: size.height, background: room.board.backgroundColor, transform: worldTransform }}>
      {room.board.background && <img className="board-background" src={room.board.background} alt={`Carte de ${room.scene}`} draggable={false} style={{ left: -origin.x, top: -origin.y, width: room.board.width, height: room.board.height }} />}
      {room.board.gridVisible && <div className="board-grid" style={{ backgroundSize: room.board.gridSize + 'px ' + room.board.gridSize + 'px', backgroundPosition: (-origin.x) + 'px ' + (-origin.y) + 'px' }} />}
      {sortedElements.map((element) => <BoardElementView key={element.id} element={element} origin={origin} selected={selectedId === element.id} tool={tool} onPointerDown={handleElementPointerDown} onDoubleClick={onEditElement} onResizeStart={handleResizeStart} />)}
      {draft && <BoardElementView element={draft} origin={origin} selected={false} tool={tool} onPointerDown={() => undefined} onDoubleClick={() => undefined} onResizeStart={() => undefined} />}
      {remoteCursors.map((player) => <div key={player.id} className="remote-cursor" style={{ left: player.cursor!.x - origin.x, top: player.cursor!.y - origin.y, color: player.color }}><Navigation size={17} fill="currentColor" /><span style={{ background: player.color }}>{player.name}</span></div>)}
    </div>
    <div className="board-scene-chip" title={'Board extensible · ' + Math.round(contentSize.width) + ' × ' + Math.round(contentSize.height)}><MapPin size={13} /><span>Board extensible</span><i /><span>{Math.round(camera.scale * 100)}%</span></div>
    <div className="board-save-chip"><Cloud size={13} /><span>État partagé</span></div>
    {hintVisible && <div className="board-drop-hint"><div className="drop-hint-icon"><Upload size={17} /></div><div><strong>Ajoutez un élément à la table</strong><span>Glissez une image ici · le board s’étend sans limite</span></div><button onClick={onOpenLibrary}>Parcourir</button><button className="hint-close" onClick={() => setHintVisible(false)} aria-label="Masquer l’astuce"><X size={13} /></button></div>}
    <div className="board-gesture-hint">Espace + glisser pour déplacer la vue <span>·</span> Molette pour zoomer <span>·</span> Poignées pour redimensionner</div>
    {dropActive && <div className="file-drop-overlay"><div><Upload size={32} /><strong>Déposez votre image sur la table</strong><span>Elle sera ajoutée et partagée avec les joueurs</span></div></div>}
  </div>;
}
