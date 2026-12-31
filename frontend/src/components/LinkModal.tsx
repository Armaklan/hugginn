import { useState } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { ModalShell } from './ModalShell';
import type { BoardElement } from '../types';

interface LinkModalProps {
  element: BoardElement;
  onClose: () => void;
  onSave: (patch: Partial<BoardElement>) => void | Promise<void>;
  onDelete: () => void;
}

/** Édition d'un lien : libellé, couleur, courbure, flèches, pointillés, épaisseur. */
export default function LinkModal({ element, onClose, onSave, onDelete }: LinkModalProps) {
  const data = element.data as Record<string, any>;
  const [label, setLabel] = useState(String(data.label || ''));
  const [color, setColor] = useState(String(data.color || '#d7b46a'));
  const [curve, setCurve] = useState(Number.isFinite(data.curve) ? Number(data.curve) : 0.18);
  const [arrowFrom, setArrowFrom] = useState(data.arrowFrom === true);
  const [arrowTo, setArrowTo] = useState(data.arrowTo === true);
  const [dashed, setDashed] = useState(data.dashed === true);
  const [strokeWidth, setStrokeWidth] = useState(Number(data.strokeWidth) || 2.5);
  const [fontSize, setFontSize] = useState(Number(data.fontSize) || 13);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setSaveError('');
    try {
      await onSave({
        data: {
          ...element.data,
          label: label.trim(),
          color,
          curve,
          arrowFrom,
          arrowTo,
          dashed,
          strokeWidth: Math.min(12, Math.max(1, Number(strokeWidth) || 2.5)),
          fontSize: Math.min(48, Math.max(8, Number(fontSize) || 13)),
        },
      });
      onClose();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Enregistrement impossible. Réessayez.');
    } finally {
      setSaving(false);
    }
  };

  return <ModalShell title="Modifier le lien" eyebrow="LIEN" onClose={saving ? () => undefined : onClose}>
    <div className="element-edit-body link-edit-body">
      <label><span className="field-label">LIBELLÉ</span><input value={label} placeholder="Ex. : menace, appartient à…" disabled={saving} onChange={(event) => setLabel(event.target.value)} /></label>
      <label><span className="field-label">COULEUR</span><div className="color-edit"><input type="color" value={color} disabled={saving} onChange={(event) => setColor(event.target.value)} /><input value={color} disabled={saving} onChange={(event) => setColor(event.target.value)} /></div></label>
      <label><span className="field-label">COURBURE · {curve === 0 ? 'droit' : curve.toFixed(2)}</span><input type="range" min={-1} max={1} step={0.05} value={curve} disabled={saving} onChange={(event) => setCurve(Number(event.target.value))} /></label>
      <div className="link-toggle-row">
        <label className="link-toggle"><input type="checkbox" checked={arrowFrom} disabled={saving} onChange={(event) => setArrowFrom(event.target.checked)} /><span>Flèche au départ</span></label>
        <label className="link-toggle"><input type="checkbox" checked={arrowTo} disabled={saving} onChange={(event) => setArrowTo(event.target.checked)} /><span>Flèche à l’arrivée</span></label>
        <label className="link-toggle"><input type="checkbox" checked={dashed} disabled={saving} onChange={(event) => setDashed(event.target.checked)} /><span>Pointillés</span></label>
      </div>
      <div className="element-dimensions link-dimensions">
        <label><span className="field-label">ÉPAISSEUR</span><input type="number" min={1} max={12} step={0.5} value={strokeWidth} disabled={saving} onChange={(event) => setStrokeWidth(Number(event.target.value))} /></label>
        <label><span className="field-label">TAILLE DU LIBELLÉ</span><input type="number" min={8} max={48} value={fontSize} disabled={saving} onChange={(event) => setFontSize(Number(event.target.value))} /></label>
      </div>
      <p className="element-resize-tip">Le lien suit automatiquement ses deux éléments. Double-clic sur le trait ou son libellé pour rouvrir cette fenêtre.</p>
      {saveError && <p className="element-save-error" role="alert">{saveError}</p>}
    </div>
    <footer className="modal-footer">
      <button type="button" className="text-button link-delete-button" disabled={saving} onClick={onDelete}><Trash2 size={14} />Supprimer le lien</button>
      <div className="link-modal-actions">
        <button type="button" className="text-button" disabled={saving} onClick={onClose}>Annuler</button>
        <button type="button" className="primary-button" disabled={saving} onClick={save}><Check size={15} />{saving ? 'Enregistrement…' : 'Enregistrer'}</button>
      </div>
    </footer>
  </ModalShell>;
}
