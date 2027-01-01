import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, Check, Crop, Group, Link, Lock, LockOpen, Shapes, Spline, Trash2, Ungroup, X } from 'lucide-react';
import type { BoardElement, Camera, CropShape } from '../types';
import type { ZOrderMode } from '../elementOrders';
import { getElementBounds, unionBounds } from '../boardGeometry';
import { CROP_SHAPES, cropClipPath, isCropable, isCropShape } from '../elementCrop';
import type { LinkTargetGroup, LinkTargetKind } from '../linkTarget';

interface SelectionToolbarProps {
  /** Éléments actuellement sélectionnés (au moins un). */
  elements: BoardElement[];
  camera: Camera;
  /** Ref du viewport du board : la barre est bornée à la zone visible. */
  viewportRef: RefObject<HTMLDivElement | null>;
  /** Mode rognage interactif en cours : la barre devient Appliquer / Annuler. */
  cropActive: boolean;
  onCropStart: () => void;
  onCropApply: () => void;
  onCropCancel: () => void;
  onShapeCrop: (shape: CropShape | null) => void;
  /** Lien « Lien vers » de l'élément seul sélectionné : lien existant, prise de
   *  cible en cours, et clic sur le bouton (créer / annuler / supprimer). */
  linkToActive: boolean;
  linkToPicking: boolean;
  onLinkTo: () => void;
  /** Cibles externes proposées dans le menu pendant la prise de cible. */
  linkPickerGroups: LinkTargetGroup[];
  onLinkToPickExternal: (kind: LinkTargetKind, id: string) => void;
  onToggleLock: () => void;
  onArrange: (mode: ZOrderMode) => void;
  onGroup: () => void;
  onUngroup: () => void;
  onCreateLink: () => void;
  onDelete: () => void;
  onDeselect: () => void;
}

/** Écart en pixels entre la barre et la boîte de la sélection. */
const TOOLBAR_GAP = 14;
/** Marge minimale entre la barre et les bords du viewport. */
const TOOLBAR_MARGIN = 8;

/**
 * Barre d'actions de la sélection, flottante À CÔTÉ de l'élément sélectionné
 * (au-dessus par défaut, en dessous si la place manque), bornée au viewport.
 * Rendue dans le viewport du Board pour suivre la caméra ; elle ne montre ni
 * nom ni taille ni bouton d'édition — l'édition reste au double-clic.
 */
export default function SelectionToolbar({ elements, camera, viewportRef, cropActive, onCropStart, onCropApply, onCropCancel, onShapeCrop, linkToActive, linkToPicking, onLinkTo, linkPickerGroups, onLinkToPickExternal, onToggleLock, onArrange, onGroup, onUngroup, onCreateLink, onDelete, onDeselect }: SelectionToolbarProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [shapeMenuOpen, setShapeMenuOpen] = useState(false);
  /** Côté d'ouverture du menu de formes : vers la moitié la plus spacieuse. */
  const [menuDirection, setMenuDirection] = useState<'up' | 'down'>('up');

  const single = elements.length === 1 ? elements[0] : null;
  const allSelectedLocked = elements.every((element) => element.locked === true);
  const hasGroupedSelection = elements.some((element) => Boolean(element.groupId));
  const linkableSelection = elements.length === 2 && elements.every((element) => element.type !== 'link');
  const cropable = isCropable(single) && single?.locked !== true;
  const currentShape: CropShape = single && isCropShape(single.data.cropShape) ? single.data.cropShape : 'rect';

  /** Replace la barre à côté de la boîte englobante de la sélection. */
  const computePosition = useCallback(() => {
    const root = rootRef.current;
    const viewport = viewportRef.current;
    if (!root || !viewport || !elements.length) return;
    const bounds = elements.map((element) => getElementBounds(element)).reduce(unionBounds);
    const scale = camera.scale;
    const box = {
      left: bounds.minX * scale + camera.x,
      top: bounds.minY * scale + camera.y,
      right: bounds.maxX * scale + camera.x,
      bottom: bounds.maxY * scale + camera.y,
    };
    const width = root.offsetWidth;
    const height = root.offsetHeight;
    // Au-dessus de la sélection par défaut, en dessous si la place manque.
    let top = box.top - height - TOOLBAR_GAP;
    if (top < TOOLBAR_MARGIN) top = box.bottom + TOOLBAR_GAP;
    top = Math.max(TOOLBAR_MARGIN, Math.min(top, viewport.clientHeight - height - TOOLBAR_MARGIN));
    // Centrée horizontalement sur la sélection, bornée au viewport.
    const left = Math.max(TOOLBAR_MARGIN, Math.min((box.left + box.right) / 2 - width / 2, viewport.clientWidth - width - TOOLBAR_MARGIN));
    setPosition((current) => (current && current.left === left && current.top === top ? current : { left, top }));
    // Menu de formes : vers le bas si la barre est dans la moitié haute du
    // viewport (plus d'espace en dessous), vers le haut sinon.
    const direction = top + height / 2 < viewport.clientHeight / 2 ? 'down' : 'up';
    setMenuDirection((current) => (current === direction ? current : direction));
  }, [elements, camera, viewportRef]);

  useLayoutEffect(() => {
    computePosition();
    const viewport = viewportRef.current;
    if (!viewport || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => computePosition());
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [computePosition, viewportRef]);

  // Le menu de formes se referme sur un clic ailleurs ou sur Échap.
  useEffect(() => {
    if (!shapeMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setShapeMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setShapeMenuOpen(false); };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [shapeMenuOpen]);

  // La sélection change : le menu de formes ne survit pas à son élément.
  useEffect(() => { setShapeMenuOpen(false); }, [single?.id, cropActive, linkToPicking]);

  // Les clics sur la barre ne doivent jamais atteindre le board (sélection,
  // rectangle de sélection, désélection) : la barre est au-dessus du monde.
  const stopPointer = (event: { stopPropagation: () => void }) => event.stopPropagation();

  return <div
    ref={rootRef}
    className={'selection-float selection-toolbar' + (cropActive ? ' crop-active' : '')}
    style={{ left: position?.left ?? 0, top: position?.top ?? 0, bottom: 'auto', right: 'auto', visibility: position ? 'visible' : 'hidden' }}
    role="toolbar"
    aria-label="Actions de la sélection"
    onPointerDown={stopPointer}
    onDoubleClick={stopPointer}
  >
    {cropActive ? <>
      <div className="selection-float-copy"><strong>Rognage</strong><span>Ajustez le rectangle puis appliquez</span></div>
      <span className="toolbar-divider" />
      <button type="button" className="icon-button tiny crop-apply" title="Appliquer le rognage" aria-label="Appliquer le rognage" onClick={onCropApply}><Check size={14} /></button>
      <button type="button" className="icon-button tiny" title="Annuler le rognage (Échap)" aria-label="Annuler le rognage" onClick={onCropCancel}><X size={14} /></button>
    </> : <>
      {elements.length > 1 && <div className="selection-float-copy"><strong>{elements.length} éléments</strong></div>}
      {cropable && single && <>
        <button type="button" className="icon-button tiny" title="Rogner l’élément" aria-label="Rogner l’élément" onClick={onCropStart}><Crop size={14} /></button>
        <div className="crop-shape-anchor">
          <button type="button" className={'icon-button tiny' + (shapeMenuOpen ? ' active' : '')} title="Rogner dans une forme" aria-label="Rogner dans une forme" aria-expanded={shapeMenuOpen} onClick={() => setShapeMenuOpen((open) => !open)}><Shapes size={14} /></button>
          {shapeMenuOpen && <div className={`crop-shape-menu menu-${menuDirection}`} role="menu" aria-label="Forme de rognage">
            {CROP_SHAPES.map((entry) => {
              const clip = cropClipPath(entry.id);
              return <button
                key={entry.id}
                type="button"
                role="menuitemradio"
                aria-checked={currentShape === entry.id}
                className={'crop-shape-item' + (currentShape === entry.id ? ' active' : '')}
                onClick={() => { onShapeCrop(entry.id === 'rect' ? null : entry.id); setShapeMenuOpen(false); }}
              >
                <span className="crop-shape-swatch" style={clip ? { clipPath: clip } : undefined} aria-hidden="true" />
                <span>{entry.label}</span>
              </button>;
            })}
          </div>}
        </div>
        <span className="toolbar-divider" />
      </>}
      {single && single.type !== 'link' && <>
        <div className="crop-shape-anchor">
          <button
            type="button"
            className={'icon-button tiny' + (linkToActive || linkToPicking ? ' active' : '')}
            title={linkToPicking ? 'Annuler la prise de cible (Échap)' : linkToActive ? 'Supprimer le lien vers la cible' : 'Créer un lien vers un autre élément'}
            aria-label="Lien vers un élément"
            aria-pressed={linkToActive || linkToPicking}
            aria-expanded={linkToPicking}
            onClick={onLinkTo}
          ><Link size={14} /></button>
          {linkToPicking && <div className={`link-target-menu menu-${menuDirection}`} role="menu" aria-label="Cible du lien">
            <p className="link-target-hint">Cliquez sur un élément du tableau, ou choisissez une cible externe :</p>
            {linkPickerGroups.map((group) => <div key={group.kind} className="link-target-group" role="group" aria-label={group.label}>
              <span className="link-target-group-label">{group.label}</span>
              {group.items.map((item) => <button
                key={item.id}
                type="button"
                role="menuitem"
                className="link-target-item"
                onClick={() => onLinkToPickExternal(group.kind, item.id)}
              >{item.label}</button>)}
            </div>)}
            {linkPickerGroups.length === 0 && <p className="link-target-hint">Aucune cible externe disponible.</p>}
          </div>}
        </div>
        <span className="toolbar-divider" />
      </>}
      <button type="button" className="icon-button tiny" title={allSelectedLocked ? 'Déverrouiller la position (Ctrl+Maj+L)' : 'Verrouiller la position (Ctrl+Maj+L)'} aria-label={allSelectedLocked ? 'Déverrouiller la position' : 'Verrouiller la position'} aria-pressed={allSelectedLocked} onClick={onToggleLock}>{allSelectedLocked ? <LockOpen size={14} /> : <Lock size={14} />}</button>
      <div className="selection-float-group" role="group" aria-label="Ordre d’affichage">
        <button type="button" title="Premier plan (Ctrl+Maj+])" aria-label="Premier plan" onClick={() => onArrange('front')}><ArrowUpToLine size={14} /></button>
        <button type="button" title="Avancer d’un plan (Ctrl+])" aria-label="Avancer d’un plan" onClick={() => onArrange('forward')}><ArrowUp size={14} /></button>
        <button type="button" title="Reculer d’un plan (Ctrl+[)" aria-label="Reculer d’un plan" onClick={() => onArrange('backward')}><ArrowDown size={14} /></button>
        <button type="button" title="Dernier plan (Ctrl+Maj+[)" aria-label="Dernier plan" onClick={() => onArrange('back')}><ArrowDownToLine size={14} /></button>
      </div>
      <button type="button" className="icon-button tiny" title="Grouper (Ctrl+G)" aria-label="Grouper" disabled={elements.length < 2} onClick={onGroup}><Group size={14} /></button>
      <button type="button" className="icon-button tiny" title="Dégrouper (Ctrl+G)" aria-label="Dégrouper" disabled={!hasGroupedSelection} onClick={onUngroup}><Ungroup size={14} /></button>
      {linkableSelection && <button type="button" className="icon-button tiny" title="Créer un lien entre ces deux éléments" aria-label="Créer un lien entre ces deux éléments" onClick={onCreateLink}><Spline size={14} /></button>}
      <button type="button" className="icon-button tiny" title="Supprimer la sélection" aria-label="Supprimer la sélection" onClick={onDelete}><Trash2 size={14} /></button>
      <button type="button" className="icon-button tiny" title="Désélectionner" aria-label="Désélectionner" onClick={onDeselect}><X size={14} /></button>
    </>}
  </div>;
}
