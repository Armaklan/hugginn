import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent, type DragEvent as ReactDragEvent } from 'react';
import { Navigation, Upload, X } from 'lucide-react';
import { authenticatedFileUrl } from '../api';
import BoardElementView from './BoardElement';
import BoardLinkView from './BoardLinkView';
import SelectionToolbar from './SelectionToolbar';
import CropOverlay from './CropOverlay';
import { getDragPatch, getResizePatch, type ResizeHandle } from '../elementInteractions';
import { boundsSize, centerCameraOnElement, focusCameraOnElement, getBoardBounds, getElementBounds, makeEndpointResolver, unionBounds, MIN_CAMERA_SCALE, MAX_CAMERA_SCALE } from '../boardGeometry';
import { expandIdsToGroups, groupMembers } from '../elementGroups';
import { createLinkElement } from '../elementLinks';
import { cloneElement } from '../elementClipboard';
import { SHAPE_DEFAULT_STROKE_WIDTH, shapePreset } from '../shapes';
import { boardColorDefaults, normalizeBoardColors, type BoardColors } from '../boardColors';
import { isBoardFocused } from '../boardShortcuts';
import { gaugeFilledCount, gaugeSegmentCount, nextGaugeFilled } from '../gauge';
import { notePreview } from '../journalPreview';
import { FULL_CROP, applyCropRect, isCropable, shapeCropPatch } from '../elementCrop';
import { externalLinkTargetGroups, formatLinkTarget, parseLinkTarget, type LinkTarget, type LinkTargetKind } from '../linkTarget';
import type { ZOrderMode } from '../elementOrders';
import type { BoardBounds, BoardCenterRequest, BoardElement, Camera, CropRect, CropShape, ElementPatch, Presence, RoomState, Tool } from '../types';

interface Point { x: number; y: number }
interface DragItem { id: string; element: BoardElement }
interface DragState { pressedId: string; start: Point; startClient: Point; pointerId: number; moved: boolean; items: DragItem[]; lastPatches: Map<string, Partial<BoardElement>> }
interface ResizeState { id: string; element: BoardElement; handle: ResizeHandle; start: Point; lastPatch: Partial<BoardElement> }
interface PanState { startX: number; startY: number; camera: Camera }
interface RectState { start: Point; startClient: Point; current: Point; pointerId: number; additive: boolean }

interface BoardProps {
  room: RoomState;
  tool: Tool;
  onToolChange: (tool: Tool) => void;
  /** Préréglage de forme à créer avec l'outil Forme (voir shapes.ts). */
  shapePresetId: string;
  /** Couleurs par défaut de la barre d'outils (voir boardColors.ts). */
  boardColors?: BoardColors;
  selectedIds: string[];
  onSelect: (ids: string[]) => void;
  camera: Camera;
  onCameraChange: (camera: Camera) => void;
  fitSignal: number;
  centerRequest?: BoardCenterRequest | null;
  presence: Presence[];
  self: Presence | null;
  onAddElement: (element: BoardElement) => void;
  onUpdateElement: (id: string, patch: Partial<BoardElement>, sync?: boolean) => void;
  onPatchElements: (patches: ElementPatch[], sync?: boolean) => void;
  onEditElement: (id: string) => void;
  onOpenCard: (id: string) => void;
  onDropFiles: (files: File[], point: Point) => void;
  onCursor: (point: Point | null) => void;
  /** Actions de la barre de sélection flottante (câblées par HugginnApp). */
  onToggleLockSelection: () => void;
  onArrangeSelection: (mode: ZOrderMode) => void;
  onGroupSelection: () => void;
  onUngroupSelection: () => void;
  onCreateLinkBetween: (from: string, to: string) => void;
  onDeleteSelection: () => void;
  /** Suit un lien « Lien vers » EXTERNE (personnage, note, scène) : câblé par
   *  HugginnApp qui réutilise les actions de la palette de recherche. */
  onOpenLinkTarget: (target: LinkTarget) => void;
}

const uid = () => typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'element-' + Date.now() + '-' + Math.random().toString(16).slice(2);
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const MIN_SCALE = MIN_CAMERA_SCALE;
const MAX_SCALE = MAX_CAMERA_SCALE;
/** En deçà de ce déplacement (pixels écran), un appui est traité comme un clic. */
const CLICK_TOLERANCE_PX = 4;

export default function Board({ room, tool, onToolChange, shapePresetId, boardColors, selectedIds, onSelect, camera, onCameraChange, fitSignal, centerRequest, presence, self, onAddElement, onUpdateElement, onPatchElements, onEditElement, onOpenCard, onDropFiles, onCursor, onToggleLockSelection, onArrangeSelection, onGroupSelection, onUngroupSelection, onCreateLinkBetween, onDeleteSelection, onOpenLinkTarget }: BoardProps) {
  // Couleurs par défaut de création (repli sur les défauts si absentes).
  const colors = normalizeBoardColors(boardColors);
  const viewportRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef(camera);
  const dragRef = useRef<DragState | null>(null);
  const resizeRef = useRef<ResizeState | null>(null);
  const panRef = useRef<PanState | null>(null);
  const drawRef = useRef<BoardElement | null>(null);
  const rectRef = useRef<RectState | null>(null);
  const spaceRef = useRef(false);
  const [draft, setDraft] = useState<BoardElement | null>(null);
  const [rectDraft, setRectDraft] = useState<{ start: Point; current: Point } | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [hintVisible, setHintVisible] = useState(true);
  /** Élément source en attente lors de la création d'un lien (outil Lien). */
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const linkFromRef = useRef<string | null>(null);
  linkFromRef.current = linkFrom;
  /** Tronçon de cadran pressé lors de l'appui courant (consommé au relâchement). */
  const gaugePressRef = useRef<{ id: string; index: number } | null>(null);
  /** Mode rognage : id de l'élément rogné et rectangle courant (relatif 0..1).
   *  Le rectangle n'est qu'un brouillon tant que l'utilisateur n'applique pas. */
  const [cropId, setCropId] = useState<string | null>(null);
  const [cropRect, setCropRect] = useState<CropRect>(FULL_CROP);
  const cropIdRef = useRef<string | null>(null);
  cropIdRef.current = cropId;
  const cropElement = cropId ? room.elements.find((element) => element.id === cropId) ?? null : null;
  /** Mode « Lien vers » : id de l'élément source en attente de sa cible.
   *  Le prochain clic sur un élément désigne la cible du lien de navigation. */
  const [linkToPick, setLinkToPick] = useState<string | null>(null);
  const linkToPickRef = useRef<string | null>(null);
  linkToPickRef.current = linkToPick;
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
    if (!centerRequest || centerRequest.sceneId !== room.sceneId) return;
    const element = room.elements.find((entry) => entry.id === centerRequest.elementId);
    const viewport = viewportRef.current;
    if (!element || !viewport) return;
    const rect = viewport.getBoundingClientRect();
    onCameraChange(centerCameraOnElement(element, rect.width, rect.height, cameraRef.current.scale));
  }, [centerRequest, room.sceneId]);
  // Quitter l'outil Lien annule la source en attente.
  useEffect(() => { if (tool !== 'link') setLinkFrom(null); }, [tool]);
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      // Espace et Échap sont des raccourcis du board, pas des raccourcis globaux.
      if (!isBoardFocused()) return;
      const target = event.target as HTMLElement;
      // Ne pas voler l'Espace aux zones de saisie, y compris les éditeurs
      // rich text en contenteditable (journal Crepe) : même garde-fou que
      // les raccourcis de HugginnApp.
      if (['INPUT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable) return;
      if (event.code === 'Space') { spaceRef.current = true; setSpacePressed(true); event.preventDefault(); }
      if (event.key === 'Escape' && linkFromRef.current) setLinkFrom(null);
      if (event.key === 'Escape' && cropIdRef.current) { setCropId(null); setCropRect(FULL_CROP); }
      if (event.key === 'Escape' && linkToPickRef.current) setLinkToPick(null);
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

  /** Convertit un événement pointeur en coordonnées LOCALES de l'élément
   *  (0..width, 0..height), rotation inverse comprise — pour le rognage. */
  const pointToElementLocal = (event: { clientX: number; clientY: number }, element: BoardElement): Point => {
    const world = pointFromEvent(event);
    const angle = (-(element.rotation || 0) * Math.PI) / 180;
    const centerX = element.x + element.width / 2;
    const centerY = element.y + element.height / 2;
    const dx = world.x - centerX;
    const dy = world.y - centerY;
    return {
      x: centerX + dx * Math.cos(angle) - dy * Math.sin(angle) - element.x,
      y: centerY + dx * Math.sin(angle) + dy * Math.cos(angle) - element.y,
    };
  };

  // --- Rognage interactif (images et jetons) ---------------------------------

  /** Le rognage s'annule si l'élément sort de la sélection ou disparaît. */
  useEffect(() => {
    if (cropId && (!cropElement || !selectedIds.includes(cropId))) { setCropId(null); setCropRect(FULL_CROP); }
  }, [cropId, cropElement, selectedIds]);

  const startCrop = () => {
    const target = selectedIds.length === 1 ? room.elements.find((element) => element.id === selectedIds[0]) : null;
    if (!isCropable(target) || target.locked) return;
    setCropRect(FULL_CROP);
    setCropId(target.id);
    onToolChange('select');
  };

  const cancelCrop = () => { setCropId(null); setCropRect(FULL_CROP); };

  /** Applique le rectangle brouillon : la boîte rétrécit, le contenu reste en
   *  place (data.crop cumulé). Synchronisé comme une édition discrète. */
  const applyCrop = () => {
    if (!cropElement) { cancelCrop(); return; }
    const patch = applyCropRect(cropElement, cropRect);
    cancelCrop();
    onUpdateElement(cropElement.id, patch, true);
  };

  /** Applique (ou retire avec null) une forme de rognage géométrique. */
  const applyShapeCrop = (shape: CropShape | null) => {
    const target = selectedIds.length === 1 ? room.elements.find((element) => element.id === selectedIds[0]) : null;
    if (!isCropable(target) || target.locked) return;
    onUpdateElement(target.id, shapeCropPatch(shape), true);
  };

  // --- Lien « Lien vers » (navigation par clic sur la source) -----------------

  /** La prise de cible s'annule si la source quitte la sélection ou disparaît. */
  useEffect(() => {
    if (linkToPick && (!selectedIds.includes(linkToPick) || !room.elements.some((element) => element.id === linkToPick))) setLinkToPick(null);
  }, [linkToPick, selectedIds, room.elements]);
  // Changer d'outil annule la prise de cible, comme la source de l'outil Lien.
  useEffect(() => { if (tool !== 'select') setLinkToPick(null); }, [tool]);

  /** Bouton « Lien vers » de la barre flottante : en prise de cible → annule ;
   *  lien existant → le supprime ; sinon → entre en prise de cible. */
  const handleLinkToButton = () => {
    const source = selectedIds.length === 1 ? room.elements.find((element) => element.id === selectedIds[0]) : null;
    if (!source || source.type === 'link') return;
    if (linkToPick) { setLinkToPick(null); return; }
    if (typeof source.data.linkTo === 'string' && source.data.linkTo) {
      onUpdateElement(source.id, { data: { linkTo: null } }, true);
      return;
    }
    setLinkToPick(source.id);
    onToolChange('select');
  };

  /** Cible EXTERNE choisie dans le menu « Lien vers » (personnage, note, scène). */
  const pickExternalLinkTarget = (kind: LinkTargetKind, id: string) => {
    if (!linkToPick || kind === 'element') return;
    onUpdateElement(linkToPick, { data: { linkTo: formatLinkTarget(kind, id) } }, true);
    setLinkToPick(null);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    // Pan à la molette centrale (bouton 1), au clic droit (bouton 2), à l'outil
    // Main ou à la barre Espace : même geste de déplacement de la vue.
    if (event.button === 1 || event.button === 2 || tool === 'pan' || spaceRef.current) {
      panRef.current = { startX: event.clientX, startY: event.clientY, camera: cameraRef.current };
      viewportRef.current?.setPointerCapture?.(event.pointerId);
      event.preventDefault(); return;
    }
    if (event.button !== 0) return;
    // Mode « Lien vers » : un clic sur le fond annule la prise de cible.
    if (linkToPick) { setLinkToPick(null); return; }
    // Outil Lien : un clic sur le fond annule la source en attente.
    if (tool === 'link') { setLinkFrom(null); return; }
    const point = pointFromEvent(event);
    if (tool === 'select') {
      // Glisser sur le fond dessine un rectangle de sélection ; un simple clic
      // (détecté au relâchement) vide la sélection.
      rectRef.current = { start: point, startClient: { x: event.clientX, y: event.clientY }, current: point, pointerId: event.pointerId, additive: event.shiftKey };
      dragRef.current = null;
      viewportRef.current?.setPointerCapture?.(event.pointerId);
      return;
    }
    if (tool === 'draw') {
      const element: BoardElement = { id: uid(), type: 'draw', x: point.x, y: point.y, width: 1, height: 1, rotation: 0, z: room.elements.length + 1, data: { strokeWidth: 4, points: [[point.x, point.y]], ...boardColorDefaults('draw', colors) } };
      drawRef.current = element; setDraft(element); viewportRef.current?.setPointerCapture?.(event.pointerId); return;
    }
    const base = { id: uid(), x: point.x - 70, y: point.y - 45, rotation: 0, z: room.elements.length + 1 };
    let element: BoardElement;
    if (tool === 'note') element = { ...base, type: 'note', width: 230, height: 150, data: { text: 'Nouvelle note\nCliquez deux fois pour modifier.', author: 'Note du MJ', ...boardColorDefaults('note', colors) } };
    else if (tool === 'text') element = { ...base, type: 'text', width: 260, height: 48, data: { text: 'Nouveau texte', fontSize: 20, ...boardColorDefaults('text', colors) } };
    else if (tool === 'card') element = { ...base, type: 'card', width: 280, height: 170, data: { label: 'Nouvelle carte', tags: [], noteId: uid(), ...boardColorDefaults('card', colors) } };
    else if (tool === 'gauge') element = { ...base, type: 'gauge', width: 170, height: 170, data: { label: 'Cadran', gaugeShape: 'round', segments: 6, filled: 0, ...boardColorDefaults('gauge', colors) } };
    else {
      const preset = shapePreset(shapePresetId);
      element = { ...base, type: 'shape', x: point.x - preset.width / 2, y: point.y - preset.height / 2, width: preset.width, height: preset.height, data: { shape: preset.kind, strokeWidth: SHAPE_DEFAULT_STROKE_WIDTH, ...boardColorDefaults('shape', colors) } };
    }
    onAddElement(element); onSelect([element.id]); onToolChange('select');
  };

  const handleElementPointerDown = (event: ReactPointerEvent, element: BoardElement) => {
    if (event.button !== 0) return;
    // Mode rognage : les interactions habituelles de l'élément sont suspendues
    // le temps d'ajuster le rectangle (appliquer ou annuler via la barre).
    if (cropId) return;
    // Mode « Lien vers » : le clic désigne la cible du lien de la source.
    // Ni un lien ni la source elle-même ne peuvent être cible.
    if (linkToPick) {
      event.stopPropagation();
      if (element.type === 'link' || element.id === linkToPick) return;
      onUpdateElement(linkToPick, { data: { linkTo: formatLinkTarget('element', element.id) } }, true);
      setLinkToPick(null);
      return;
    }
    // Outil Lien : un clic sur la source puis un clic sur la cible crée le lien.
    if (tool === 'link') {
      event.stopPropagation();
      rectRef.current = null;
      if (element.type === 'link') return; // un lien ne peut pas être une extrémité
      if (!linkFrom) { setLinkFrom(element.id); return; }
      if (linkFrom === element.id) { setLinkFrom(null); return; }
      const id = uid();
      onAddElement(createLinkElement(linkFrom, element.id, room.elements.length + 1, id, colors.primary));
      onSelect([id]);
      setLinkFrom(null);
      onToolChange('select');
      return;
    }
    if (tool !== 'select') return;
    event.stopPropagation();
    rectRef.current = null;
    // Un appui hors tronçon oublie tout tronçon de cadran pressé précédemment
    // (l'appui sur un tronçon bubble jusqu'ici après avoir été enregistré).
    if (!(event.target as HTMLElement).classList?.contains('gauge-segment')) gaugePressRef.current = null;
    const unit = groupMembers(room.elements, element.id);
    if (event.shiftKey) {
      // Maj+clic : bascule l'unité (l'élément ou son groupe) dans la sélection.
      const allSelected = unit.every((id) => selectedIds.includes(id));
      onSelect(allSelected ? selectedIds.filter((id) => !unit.includes(id)) : [...new Set([...selectedIds, ...unit])]);
      return;
    }
    // Un lien se sélectionne mais ne se déplace pas : sa géométrie est dérivée
    // de ses extrémités, le déplacer n'aurait aucun effet visuel.
    if (element.type === 'link') {
      if (!selectedIds.includes(element.id)) onSelect(unit);
      return;
    }
    // Clic sur un élément déjà sélectionné : on conserve la sélection pour
    // permettre le glisser groupé ; sinon on sélectionne son unité.
    const nextSelection = selectedIds.includes(element.id) ? selectedIds : unit;
    if (nextSelection !== selectedIds) onSelect(nextSelection);
    const items = room.elements
      .filter((entry) => nextSelection.includes(entry.id) && !entry.locked && entry.type !== 'link')
      .map((entry) => ({ id: entry.id, element: cloneElement(entry) }));
    dragRef.current = {
      pressedId: element.id,
      start: pointFromEvent(event),
      startClient: { x: event.clientX, y: event.clientY },
      pointerId: event.pointerId,
      moved: false,
      items,
      lastPatches: new Map(items.map((item) => [item.id, { x: item.element.x, y: item.element.y }])),
    };
    resizeRef.current = null;
    // Ne capturer qu’au début du glisser : un simple clic doit pouvoir devenir un dblclick.
  };

  const handleResizeStart = (event: ReactPointerEvent, element: BoardElement, handle: ResizeHandle) => {
    if (tool !== 'select' || event.button !== 0 || element.locked || cropId) return;
    event.preventDefault(); event.stopPropagation(); onSelect([element.id]);
    resizeRef.current = { id: element.id, element: cloneElement(element), handle, start: pointFromEvent(event), lastPatch: { x: element.x, y: element.y, width: element.width, height: element.height } };
    dragRef.current = null;
    viewportRef.current?.setPointerCapture?.(event.pointerId);
  };

  /** Relâchement d'un glisser : une seule synchronisation, avec la position
   *  finale. Pendant le geste, seuls des patchs locaux (sync=false) sont
   *  appliqués — les autres joueurs ne voient le déplacement qu'au relâchement. */
  const commitDrag = (drag: DragState) => {
    if (!drag.moved || !drag.items.length) return;
    const patches: ElementPatch[] = drag.items.map((item) => ({ id: item.id, patch: drag.lastPatches.get(item.id) || { x: item.element.x, y: item.element.y } }));
    onPatchElements(patches, true);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const point = pointFromEvent(event); onCursor(point);
    if (panRef.current) {
      const pan = panRef.current;
      onCameraChange({ ...pan.camera, x: pan.camera.x + event.clientX - pan.startX, y: pan.camera.y + event.clientY - pan.startY }); return;
    }
    if (rectRef.current) {
      const rect = rectRef.current;
      if (event.pointerId !== rect.pointerId) return;
      rect.current = point;
      setRectDraft({ start: rect.start, current: point });
      return;
    }
    if (dragRef.current) {
      const drag = dragRef.current;
      // Bouton relâché hors de la fenêtre (pointerup manqué) : le dernier
      // mouvement connu devient le relâchement, sinon la position locale
      // resterait jamais synchronisée.
      if (event.buttons === 0) { commitDrag(drag); dragRef.current = null; return; }
      const distance = Math.hypot(event.clientX - drag.startClient.x, event.clientY - drag.startClient.y);
      if (!drag.moved && distance < CLICK_TOLERANCE_PX) return;
      if (!drag.moved) {
        drag.moved = true;
        viewportRef.current?.setPointerCapture?.(drag.pointerId);
      }
      if (!drag.items.length) return;
      const patches: ElementPatch[] = drag.items.map((item) => ({ id: item.id, patch: getDragPatch(item.element, drag.start, point) }));
      drag.lastPatches = new Map(patches.map((entry) => [entry.id, entry.patch]));
      // Local uniquement : aucune synchronisation pendant le glisser.
      onPatchElements(patches, false);
      return;
    }
    if (resizeRef.current) {
      const resize = resizeRef.current;
      const patch = getResizePatch(resize.element, resize.handle, resize.start, point);
      // Local uniquement : la synchronisation part au relâchement (pointerup).
      resize.lastPatch = patch; onUpdateElement(resize.id, patch, false);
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
    if (rectRef.current) {
      const rect = rectRef.current;
      rectRef.current = null;
      setRectDraft(null);
      const distance = Math.hypot(event.clientX - rect.startClient.x, event.clientY - rect.startClient.y);
      if (distance < CLICK_TOLERANCE_PX) {
        if (!rect.additive) onSelect([]);
      } else {
        const minX = Math.min(rect.start.x, rect.current.x);
        const maxX = Math.max(rect.start.x, rect.current.x);
        const minY = Math.min(rect.start.y, rect.current.y);
        const maxY = Math.max(rect.start.y, rect.current.y);
        const hit = room.elements
          .filter((element) => {
            // Les liens se sélectionnent au clic sur le trait, pas au rectangle.
            if (element.type === 'link') return false;
            const bounds = getElementBounds(element);
            return bounds.minX <= maxX && bounds.maxX >= minX && bounds.minY <= maxY && bounds.maxY >= minY;
          })
          .map((element) => element.id);
        const ids = expandIdsToGroups(room.elements, hit);
        onSelect(rect.additive ? [...new Set([...selectedIds, ...ids])] : ids);
      }
    }
    if (dragRef.current) {
      const drag = dragRef.current;
      dragRef.current = null;
      if (drag.moved) {
        commitDrag(drag);
      } else {
        // Simple clic : réduire la sélection à l'unité pressée et ouvrir les cartes.
        const pressed = room.elements.find((element) => element.id === drag.pressedId);
        if (pressed) {
          onSelect(groupMembers(room.elements, pressed.id));
          // « Lien vers » : un clic simple (sans glisser) sur la source suit le
          // lien. Cible élément du tableau → la vue se déplace et zoome dessus ;
          // cible externe (personnage, note, scène) → ouverte par HugginnApp.
          // Maj+clic et rectangle ne suivent pas le lien (ils ne passent pas par
          // cette branche de clic simple).
          const linkTarget = parseLinkTarget(pressed.data.linkTo);
          if (linkTarget && linkTarget.kind === 'element') {
            const target = room.elements.find((element) => element.id === linkTarget.id);
            if (target && target.id !== pressed.id) {
              const viewport = viewportRef.current;
              if (viewport) {
                const rect = viewport.getBoundingClientRect();
                onCameraChange(focusCameraOnElement(target, rect.width, rect.height));
              }
            }
          } else if (linkTarget) {
            onOpenLinkTarget(linkTarget);
          }
          if (pressed.type === 'card') onOpenCard(pressed.id);
          // Cadran : un clic sur un tronçon le remplit (ou le vide s'il était
          // le dernier rempli) ; le glisser-déposer, lui, déplace l'élément.
          const gaugePress = gaugePressRef.current;
          if (pressed.type === 'gauge' && gaugePress?.id === pressed.id) {
            const current = gaugeFilledCount(pressed.data);
            const next = nextGaugeFilled(current, gaugePress.index, gaugeSegmentCount(pressed.data));
            if (next !== current) onUpdateElement(pressed.id, { data: { ...pressed.data, filled: next } }, true);
          }
        }
      }
    }
    if (resizeRef.current) { const resize = resizeRef.current; onUpdateElement(resize.id, resize.lastPatch, true); resizeRef.current = null; }
    if (drawRef.current) {
      const element = drawRef.current;
      if ((element.data.points || []).length > 1) { onAddElement(element); onSelect([element.id]); }
      drawRef.current = null; setDraft(null); onToolChange('select');
    }
    panRef.current = null;
    gaugePressRef.current = null;
    if (viewportRef.current?.hasPointerCapture?.(event.pointerId)) viewportRef.current.releasePointerCapture?.(event.pointerId);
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
    const files = Array.from(event.dataTransfer.files).filter((file) => file.type.startsWith('image/'));
    if (files.length) onDropFiles(files, pointFromEvent(event));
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
  const selectedElements = room.elements.filter((element) => selectedIds.includes(element.id));
  // Résolveur unique partagé par tous les liens affichés (géométrie dérivée
  // des positions courantes des extrémités).
  const endpointResolver = makeEndpointResolver(room.elements);
  const remoteCursors = presence.filter((player) => player.id !== self?.id && player.cursor);
  const notesById = new Map((room.notes || []).map((note) => [note.id, note]));
  const cardPreviewFor = (element: BoardElement): string => {
    const noteId = typeof element.data.noteId === 'string' ? element.data.noteId : null;
    const note = noteId ? notesById.get(noteId) : undefined;
    return note ? notePreview(note.content, 140) : '';
  };
  const rectStyle = rectDraft ? {
    left: Math.min(rectDraft.start.x, rectDraft.current.x) - origin.x,
    top: Math.min(rectDraft.start.y, rectDraft.current.y) - origin.y,
    width: Math.abs(rectDraft.current.x - rectDraft.start.x),
    height: Math.abs(rectDraft.current.y - rectDraft.start.y),
  } : null;

  return <div ref={viewportRef} tabIndex={0} aria-label="Tableau blanc" className={'board-viewport tool-' + tool + (spacePressed ? ' space-pressed' : '') + (dropActive ? ' is-dragging-file' : '')} onPointerDownCapture={(event) => event.currentTarget.focus()} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp} onPointerLeave={() => onCursor(null)} onWheel={handleWheel} onContextMenu={(event) => event.preventDefault()} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDropActive(true); }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropActive(false); }} onDrop={handleDrop}>
    <div className="board-world" style={{ width: size.width, height: size.height, background: room.board.backgroundColor || 'var(--bg-board)', transform: worldTransform }}>
      {room.board.background && <img className="board-background" src={authenticatedFileUrl(room.board.background)} alt={`Carte de ${room.scene}`} draggable={false} style={{ left: -origin.x, top: -origin.y, width: room.board.width, height: room.board.height }} />}
      {room.board.gridVisible && <div className="board-grid" style={{ backgroundSize: room.board.gridSize + 'px ' + room.board.gridSize + 'px', backgroundPosition: (-origin.x) + 'px ' + (-origin.y) + 'px' }} />}
      {sortedElements.map((element) => element.type === 'link'
        ? <BoardLinkView key={element.id} element={element} origin={origin} selected={selectedIds.includes(element.id)} resolveEndpoint={endpointResolver} onPointerDown={handleElementPointerDown} onDoubleClick={onEditElement} />
        : <BoardElementView key={element.id} element={element} origin={origin} selected={selectedIds.includes(element.id) && cropId !== element.id} tool={tool} cardPreview={element.type === 'card' ? cardPreviewFor(element) : undefined} linkSource={tool === 'link' && linkFrom === element.id} onGaugeSegmentPress={(id, index) => { gaugePressRef.current = { id, index }; }} onPointerDown={handleElementPointerDown} onDoubleClick={onEditElement} onResizeStart={handleResizeStart} />)}
      {draft && <BoardElementView element={draft} origin={origin} selected={false} tool={tool} onPointerDown={() => undefined} onDoubleClick={() => undefined} onResizeStart={() => undefined} />}
      {cropElement && <CropOverlay element={cropElement} origin={origin} rect={cropRect} toLocal={(event) => pointToElementLocal(event, cropElement)} onRectChange={setCropRect} />}
      {rectStyle && <div className="selection-rectangle" style={rectStyle} />}
      {remoteCursors.map((player) => <div key={player.id} className="remote-cursor" style={{ left: player.cursor!.x - origin.x, top: player.cursor!.y - origin.y, color: player.color }}><Navigation size={17} fill="currentColor" /><span style={{ background: player.color }}>{player.name}</span></div>)}
    </div>
    {hintVisible && <div className="board-drop-hint"><div className="drop-hint-icon"><Upload size={17} /></div><div><strong>Ajoutez un élément à la table</strong><span>Glissez une image ici</span></div><button className="hint-close" onClick={() => setHintVisible(false)} aria-label="Masquer l’astuce"><X size={13} /></button></div>}
    {selectedElements.length > 0 && <SelectionToolbar
      elements={selectedElements}
      camera={camera}
      viewportRef={viewportRef}
      cropActive={cropId !== null}
      onCropStart={startCrop}
      onCropApply={applyCrop}
      onCropCancel={cancelCrop}
      onShapeCrop={applyShapeCrop}
      linkToActive={selectedElements.length === 1 && typeof selectedElements[0].data.linkTo === 'string' && Boolean(selectedElements[0].data.linkTo)}
      linkToPicking={linkToPick !== null}
      onLinkTo={handleLinkToButton}
      linkPickerGroups={externalLinkTargetGroups(room)}
      onLinkToPickExternal={pickExternalLinkTarget}
      onToggleLock={onToggleLockSelection}
      onArrange={onArrangeSelection}
      onGroup={onGroupSelection}
      onUngroup={onUngroupSelection}
      onCreateLink={() => {
        const pair = selectedElements.filter((element) => element.type !== 'link');
        if (pair.length === 2) onCreateLinkBetween(pair[0].id, pair[1].id);
      }}
      onDelete={onDeleteSelection}
      onDeselect={() => onSelect([])}
    />}
    {tool === 'link' && <div className="link-tool-hint">{linkFrom ? 'Cliquez sur l’élément cible — Échap pour annuler' : 'Cliquez sur l’élément source du lien'}</div>}
    {linkToPick && <div className="link-tool-hint">Lien vers : cliquez sur un élément du tableau ou choisissez une cible dans le menu — Échap pour annuler</div>}
    {dropActive && <div className="file-drop-overlay"><div><Upload size={32} /><strong>Déposez votre image sur la table</strong></div></div>}
  </div>;
}
