import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Dices, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  evaluateSheet, resolveRollExpression, validateSheetValues,
} from '../../../shared/characterSheet.js';
import type {
  CharacterSheet, SheetColumnElement, SheetElement, SheetRow,
  SheetScalar, SheetSection, SheetValues,
} from '../types';
import type { CharacterSheetSharedProps } from './characterSheetShared';
import { ModalShell } from './ModalShell';
import CharacterOwnerSelect from './CharacterOwnerSelect';
import CharacterPopoutLink from './CharacterPopoutLink';

interface DynamicCharacterModalProps extends CharacterSheetSharedProps {
  sheet: CharacterSheet;
  initialValues: SheetValues;
}

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Opération impossible.';

function ScalarInput({ element, value, onChange, id, label, disabled = false }: {
  element: SheetColumnElement;
  value: unknown;
  onChange: (value: SheetScalar) => void;
  id?: string;
  label: string;
  disabled?: boolean;
}) {
  if (element.type === 'select') {
    const selected = element.options.findIndex((option) => option.value === value);
    return <select id={id} aria-label={label} disabled={disabled} value={Math.max(0, selected)} onChange={(event) => {
      const option = element.options[Number(event.target.value)];
      if (option) onChange(option.value);
    }}>{element.options.map((option, index) => <option key={`${typeof option.value}:${String(option.value)}`} value={index}>{option.label}</option>)}</select>;
  }
  if (element.type === 'number') {
    return <input id={id} aria-label={label} disabled={disabled} type="number" value={typeof value === 'number' ? value : 0}
      min={element.min} max={element.max} step={element.integer ? 1 : 'any'}
      onChange={(event) => onChange(event.target.value === '' ? 0 : Number(event.target.value))} />;
  }
  if (element.type === 'boolean') {
    return <input id={id} aria-label={label} disabled={disabled} className="dynamic-boolean" type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked)} />;
  }
  const text = typeof value === 'string' ? value : '';
  if (element.type === 'longtext') {
    return <textarea id={id} aria-label={label} disabled={disabled} value={text} rows={3} maxLength={element.maxLength} placeholder={element.placeholder} onChange={(event) => onChange(event.target.value)} />;
  }
  return <input id={id} aria-label={label} disabled={disabled} type="text" value={text} maxLength={element.maxLength} placeholder={element.placeholder} onChange={(event) => onChange(event.target.value)} />;
}

function TableEditor({ element, value, onChange, disabled = false }: {
  element: Extract<SheetElement, { type: 'table' }>;
  value: unknown;
  onChange: (rows: SheetRow[]) => void;
  disabled?: boolean;
}) {
  const rows = Array.isArray(value) ? value as SheetRow[] : [];
  const updateCell = (rowIndex: number, columnId: string, cellValue: SheetScalar) => {
    if (disabled) return;
    const next = copy(rows);
    next[rowIndex] = { ...next[rowIndex], [columnId]: cellValue };
    onChange(next);
  };
  const addRow = () => {
    if (disabled || rows.length >= element.maxRows) return;
    const row = Object.fromEntries(element.columns.map((column) => [column.id, copy(column.default)])) as SheetRow;
    onChange([...copy(rows), row]);
  };
  const removeRow = (rowIndex: number) => {
    if (disabled || rows.length <= element.minRows) return;
    onChange(rows.filter((_, index) => index !== rowIndex));
  };
  return <div className="dynamic-table-wrap">
    <div className="dynamic-table-scroll"><table className="dynamic-table">
      <thead><tr>{element.columns.map((column) => <th key={column.id}>{column.label}{column.required ? ' *' : ''}</th>)}{!disabled && <th><span className="sr-only">Actions</span></th>}</tr></thead>
      <tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{element.columns.map((column) => <td key={column.id}>
        <ScalarInput element={column} disabled={disabled} value={row[column.id]} label={`${column.label}, ligne ${rowIndex + 1}`} onChange={(cellValue) => updateCell(rowIndex, column.id, cellValue)} />
      </td>)}{!disabled && <td><button type="button" className="icon-button tiny danger" title="Supprimer la ligne" aria-label={`Supprimer la ligne ${rowIndex + 1}`} disabled={rows.length <= element.minRows} onClick={() => removeRow(rowIndex)}><Trash2 size={13} /></button></td>}</tr>)}</tbody>
    </table></div>
    {rows.length === 0 && <p className="dynamic-table-empty">Aucune ligne.</p>}
    {!disabled && <button type="button" className="secondary-button compact dynamic-table-add" disabled={rows.length >= element.maxRows} onClick={addRow}><Plus size={13} />Ajouter une ligne</button>}
  </div>;
}

export default function DynamicCharacterModal({
  character, sheet, initialValues, onClose, onSave, onRoll,
  canEdit, mode, onStartEdit, onExitEdit,
  canAssign, assignableUsers = [], assignableUsersLoading = false, onAssignOwner,
  roomId, onPopoutError,
}: DynamicCharacterModalProps) {
  const [draft, setDraft] = useState<SheetValues>(() => copy(initialValues));
  const [saving, setSaving] = useState(false);
  const [resourceSaving, setResourceSaving] = useState<string | null>(null);
  const [error, setError] = useState('');
  const dirtyRef = useRef(false);
  const characterIdRef = useRef(character.id);
  const busy = saving || resourceSaving !== null;

  useEffect(() => {
    if (characterIdRef.current !== character.id) {
      characterIdRef.current = character.id;
      dirtyRef.current = false;
      setDraft(copy(initialValues));
      setError('');
    } else if (!dirtyRef.current) {
      setDraft(copy(initialValues));
    }
  }, [character, initialValues]);

  useEffect(() => {
    if (!canEdit && mode === 'read') {
      dirtyRef.current = false;
      setDraft(copy(initialValues));
    }
  }, [canEdit, mode, initialValues]);

  const evaluation = useMemo(() => {
    try { return { result: evaluateSheet(sheet, draft), error: '' }; }
    catch (cause) { return { result: null, error: errorMessage(cause) }; }
  }, [sheet, draft]);

  const update = (id: string, value: SheetValues[string]) => {
    if (mode !== 'edit' || !canEdit) return;
    dirtyRef.current = true;
    setDraft((current) => ({ ...current, [id]: value }));
  };

  const runRoll = (expression: string) => {
    try {
      onRoll(resolveRollExpression(expression, sheet, draft));
      setError('');
    } catch (cause) { setError(errorMessage(cause)); }
  };

  const cancelEdit = () => {
    dirtyRef.current = false;
    setDraft(copy(initialValues));
    setError('');
    onExitEdit();
  };

  const save = async () => {
    if (saving || mode !== 'edit' || !canEdit) return;
    setSaving(true);
    setError('');
    try {
      const values = validateSheetValues(sheet, draft, { base: initialValues });
      await onSave({ values });
      dirtyRef.current = false;
      setDraft(values);
      onExitEdit();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally { setSaving(false); }
  };

  const stepResource = async (element: Extract<SheetElement, { type: 'resource' }>, delta: number) => {
    if (mode !== 'read' || !canEdit || resourceSaving) return;
    const resource = evaluation.result?.resources[element.id];
    if (!resource) return;
    const raw = draft[element.id];
    const current = typeof raw === 'object' && raw && 'current' in raw ? Number(raw.current) : resource.current;
    const next = Math.min(resource.max, Math.max(resource.min, current + delta));
    if (next === current) return;
    const previousValue = copy(raw);
    const candidate = { ...draft, [element.id]: { current: next } };
    setResourceSaving(element.id);
    setError('');
    dirtyRef.current = true;
    setDraft(candidate);
    try {
      const validated = validateSheetValues(sheet, candidate, { base: initialValues });
      // N'envoie que la ressource modifiée : les autres champs ne sont pas écrasés.
      await onSave({ values: { [element.id]: validated[element.id] } });
      dirtyRef.current = false;
      setDraft((currentDraft) => ({ ...currentDraft, [element.id]: validated[element.id] }));
    } catch (cause) {
      dirtyRef.current = false;
      setDraft((currentDraft) => ({ ...currentDraft, [element.id]: previousValue }));
      setError(errorMessage(cause));
    } finally { setResourceSaving(null); }
  };

  const nameId = sheet.summary?.name;
  const draftName = nameId ? draft[nameId] : undefined;
  const displayName = typeof draftName === 'string' && draftName.trim() ? draftName : character.name;
  const level = sheet.summary?.level && evaluation.result ? evaluation.result.resolve(sheet.summary.level) : character.level;

  const renderElement = (element: SheetElement, section: SheetSection) => {
    const value = draft[element.id];
    const wide = element.wide || element.type === 'table' || element.type === 'longtext';
    const inputId = `sheet-${character.id}-${element.id}`;
    const resource = element.type === 'resource' ? evaluation.result?.resources[element.id] : null;
    const current = resource && typeof value === 'object' && value && 'current' in value ? Number(value.current) : resource?.current ?? 0;
    return <div key={element.id} className={`dynamic-field dynamic-field-${element.type}${wide ? ' dynamic-field-wide' : ''}`}>
      <div className="dynamic-field-label">
        <label htmlFor={inputId}>{element.label}{element.required ? ' *' : ''}</label>
        {element.gmOnly && <span className="dynamic-gm-badge">MJ</span>}
        {element.roll && <button type="button" className="icon-button tiny" title={`Lancer : ${element.roll}`} aria-label={`Lancer ${element.label}`} onClick={() => runRoll(element.roll!)}><Dices size={14} /></button>}
      </div>
      {element.type === 'computed' ? <output className="dynamic-computed" aria-label={element.label}>{evaluation.result?.computed[element.id] ?? '—'}</output>
        : element.type === 'resource' ? <div className="dynamic-resource">
          <div className="dynamic-resource-inputs">
            {mode === 'read' ? <>
              {canEdit && <button type="button" className="resource-step-button" aria-label={`${element.label} moins 1`} disabled={resourceSaving !== null || current <= (resource?.min ?? 0)} onClick={() => void stepResource(element, -1)}>−</button>}
              <output id={inputId} className="dynamic-resource-value" aria-label={`${element.label} actuels`}>{current} <span>/ {resource?.max ?? '—'}</span></output>
              {canEdit && <button type="button" className="resource-step-button" aria-label={`${element.label} plus 1`} disabled={resourceSaving !== null || current >= (resource?.max ?? 0)} onClick={() => void stepResource(element, 1)}>+</button>}
            </> : <>
              <input id={inputId} aria-label={`${element.label} actuels`} type="number" min={element.min} max={resource?.max} disabled={saving} value={current}
                onChange={(event) => update(element.id, { current: event.target.value === '' ? 0 : Number(event.target.value) })} />
              <span>/ {resource?.max ?? '—'}</span>
            </>}
          </div>
          {resource && <div className="dynamic-resource-track"><span style={{ width: `${Math.max(0, Math.min(100, resource.current / Math.max(1, resource.max) * 100))}%` }} /></div>}
        </div>
        : element.type === 'table' ? <TableEditor element={element} disabled={mode === 'read'} value={value} onChange={(rows) => update(element.id, rows)} />
        : <ScalarInput id={inputId} element={element} disabled={mode === 'read' || saving} value={value} label={element.label} onChange={(next) => update(element.id, next)} />}
      {element.description && <small className="dynamic-field-description">{element.description}</small>}
    </div>;
  };

  return <ModalShell title={displayName} eyebrow={character.templateName || sheet.name} onClose={busy ? () => undefined : onClose} wide
    headerActions={roomId && mode === 'read' && !busy ? <CharacterPopoutLink roomId={roomId} characterId={character.id} onOpenError={onPopoutError} /> : undefined}>
    <div className="character-sheet dynamic-character-sheet">
      <div className="sheet-hero dynamic-sheet-hero">
        <img src={character.avatar} alt={displayName} />
        <div><span className="eyebrow">FEUILLE DE PERSONNAGE DYNAMIQUE</span><h3>{displayName}</h3><p>{character.class} · Joué par {character.player}</p><div className="sheet-tags">{sheet.summary?.level && <span>Niveau {level}</span>}<span>{character.status}</span><span className="character-mode-badge">{mode === 'edit' ? 'Édition' : canEdit ? 'Lecture' : 'Lecture seule'}</span></div></div>
      </div>
      {canAssign && onAssignOwner && <CharacterOwnerSelect character={character} users={assignableUsers} loading={assignableUsersLoading} onAssign={onAssignOwner} />}
      {sheet.actions.length > 0 && <div className="dynamic-actions">{sheet.actions.map((action) => <button type="button" key={action.id} className="secondary-button compact" title={action.description || action.expression} onClick={() => runRoll(action.expression)}><Dices size={14} />{action.label}{action.gmOnly && <span className="dynamic-gm-badge">MJ</span>}</button>)}</div>}
      {evaluation.error && <p className="dynamic-sheet-error" role="alert">{evaluation.error}</p>}
      <div className="dynamic-sections">{sheet.sections.map((section) => <section key={section.id} className="dynamic-sheet-section">
        <h3>{section.title}{section.gmOnly && <span className="dynamic-gm-badge">MJ</span>}</h3>
        <div className="dynamic-section-grid" style={{ gridTemplateColumns: `repeat(${section.columns}, minmax(0, 1fr))` }}>{section.elements.map((element) => renderElement(element, section))}</div>
      </section>)}</div>
      {error && <p className="dynamic-sheet-error" role="alert">{error}</p>}
      <div className="sheet-note"><span>{mode === 'edit' ? 'MODE ÉDITION' : 'MODE LECTURE'}</span><p>{mode === 'edit' ? 'Enregistrez pour confirmer les modifications, ou annulez pour restaurer les valeurs affichées.' : canEdit ? 'Les ressources peuvent être modifiées avec les boutons − / +, sauvegardés immédiatement. Les autres champs se modifient en mode édition.' : 'Vous n’êtes pas associé à ce personnage : aucune modification n’est autorisée.'}</p></div>
    </div>
    <footer className="modal-footer">
      {mode === 'edit' ? <>
        <button type="button" className="text-button" disabled={saving} onClick={cancelEdit}>Annuler</button>
        <button type="button" className="primary-button" disabled={saving || Boolean(evaluation.error)} onClick={save}><Check size={15} />{saving ? 'Enregistrement…' : 'Enregistrer les modifications'}</button>
      </> : <>
        <span className="character-mode-hint">{canEdit ? 'Ressources : − / +' : 'Lecture seule'}</span>
        <button type="button" className="text-button" onClick={onClose}>Fermer</button>
        {canEdit && <button type="button" className="primary-button" disabled={busy} onClick={onStartEdit}><Pencil size={14} />Modifier la fiche</button>}
      </>}
    </footer>
  </ModalShell>;
}
