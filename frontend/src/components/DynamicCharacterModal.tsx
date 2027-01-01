import { Fragment, Suspense, lazy, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Dices, ImagePlus, Plus, Trash2, X } from 'lucide-react';
import {
  evaluateSheet, getResourceColors, listSheetElements, resolveActionRoll, resolveRollExpression, resolveTableRowRoll,
  validateActionParams, validateSheetValues,
} from '../../../shared/characterSheet.js';
import type {
  CharacterSheet, SheetAction, SheetColumnElement, SheetElement, SheetRow,
  SheetScalar, SheetSection, SheetState, SheetValues,
} from '../types';
import { readAvatarFile } from '../avatarImage';
import { groupSectionsByTab } from '../characterSheetTabs';
import { AUTO_SAVE_DEBOUNCE_MS, type CharacterSheetSharedProps } from './characterSheetShared';
import CharacterSheetShell from './CharacterSheetShell';
import CharacterOwnerButton from './CharacterOwnerButton';
import CharacterHeaderActions from './CharacterHeaderActions';

interface DynamicCharacterModalProps extends CharacterSheetSharedProps {
  sheet: CharacterSheet;
  initialValues: SheetValues;
}

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Opération impossible.';
// Crepe/Milkdown est chargé uniquement lorsqu'une fiche contient du texte riche.
const RichTextEditor = lazy(() => import('./RichTextEditor'));

function ScalarInput({ element, value, onChange, id, label, disabled = false }: {
  element: SheetColumnElement;
  value: unknown;
  /** `immediate` vaut true pour les contrôles discrets (select, case) : sauvegardés sans attendre le debounce. */
  onChange: (value: SheetScalar, immediate?: boolean) => void;
  id?: string;
  label: string;
  disabled?: boolean;
}) {
  if (element.type === 'select') {
    const selected = element.options.findIndex((option) => option.value === value);
    return <select id={id} aria-label={label} disabled={disabled} value={Math.max(0, selected)} onChange={(event) => {
      const option = element.options[Number(event.target.value)];
      if (option) onChange(option.value, true);
    }}>{element.options.map((option, index) => <option key={`${typeof option.value}:${String(option.value)}`} value={index}>{option.label}</option>)}</select>;
  }
  if (element.type === 'number') {
    return <input id={id} aria-label={label} disabled={disabled} type="number" value={typeof value === 'number' ? value : 0}
      min={element.min} max={element.max} step={element.integer ? 1 : 'any'}
      onChange={(event) => onChange(event.target.value === '' ? 0 : Number(event.target.value))} />;
  }
  if (element.type === 'boolean') {
    return <input id={id} aria-label={label} disabled={disabled} className="dynamic-boolean" type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked, true)} />;
  }
  const text = typeof value === 'string' ? value : '';
  if (element.type === 'longtext') {
    return <Suspense fallback={<div className="rich-text-loading" role="status">Chargement de l’éditeur…</div>}>
      <RichTextEditor id={id} label={label} value={text} readOnly={disabled}
        maxLength={element.maxLength} placeholder={element.placeholder} onChange={onChange} />
    </Suspense>;
  }
  return <input id={id} aria-label={label} disabled={disabled} type="text" value={text} maxLength={element.maxLength} placeholder={element.placeholder} onChange={(event) => onChange(event.target.value)} />;
}

function TableEditor({ element, value, onChange, disabled = false, onRollRow }: {
  element: Extract<SheetElement, { type: 'table' }>;
  value: unknown;
  onChange: (rows: SheetRow[], immediate?: boolean) => void;
  disabled?: boolean;
  /** Jet de dés par ligne : résout l'expression avec les valeurs de la ligne. */
  onRollRow?: (row: SheetRow, rowIndex: number) => void;
}) {
  const rows = Array.isArray(value) ? value as SheetRow[] : [];
  const mainColumns = element.columns.filter((column) => !column.detail);
  const detailColumns = element.columns.filter((column) => column.detail);
  const hasDetail = detailColumns.length > 0;
  const hasRoll = Boolean(element.roll && onRollRow);
  const [expandedRows, setExpandedRows] = useState<Set<number>>(() => new Set());
  const idPrefix = useId();

  useEffect(() => {
    setExpandedRows((current) => {
      const next = new Set([...current].filter((rowIndex) => rowIndex < rows.length));
      return next.size === current.size ? current : next;
    });
  }, [rows.length]);

  const updateCell = (rowIndex: number, columnId: string, cellValue: SheetScalar, immediate = false) => {
    if (disabled) return;
    const next = copy(rows);
    next[rowIndex] = { ...next[rowIndex], [columnId]: cellValue };
    onChange(next, immediate);
  };
  const toggleRow = (rowIndex: number) => {
    setExpandedRows((current) => {
      const next = new Set(current);
      if (next.has(rowIndex)) next.delete(rowIndex);
      else next.add(rowIndex);
      return next;
    });
  };
  const addRow = () => {
    if (disabled || rows.length >= element.maxRows) return;
    const row = Object.fromEntries(element.columns.map((column) => [column.id, copy(column.default)])) as SheetRow;
    onChange([...copy(rows), row], true);
  };
  const removeRow = (rowIndex: number) => {
    if (disabled || rows.length <= element.minRows) return;
    onChange(rows.filter((_, index) => index !== rowIndex), true);
    setExpandedRows((current) => {
      const next = new Set<number>();
      for (const index of current) {
        if (index < rowIndex) next.add(index);
        else if (index > rowIndex) next.add(index - 1);
      }
      return next;
    });
  };
  const displayValue = (column: SheetColumnElement, cellValue: unknown) => {
    if (column.type === 'boolean') return cellValue === true ? 'Oui' : 'Non';
    if (column.type === 'select') {
      return column.options.find((option) => option.value === cellValue)?.label ?? String(cellValue ?? '');
    }
    return String(cellValue ?? '');
  };
  const columnCount = mainColumns.length + (hasDetail ? 1 : 0) + (hasRoll ? 1 : 0) + (!disabled ? 1 : 0);

  return <div className="dynamic-table-wrap">
    <div className="dynamic-table-scroll"><table className="dynamic-table" aria-label={element.label}>
      <thead><tr>
        {hasDetail && <th className="dynamic-table-detail-heading"><span className="sr-only">Détail</span></th>}
        {mainColumns.map((column) => <th key={column.id}>{column.label}{column.required ? ' *' : ''}</th>)}
        {hasRoll && <th><span className="sr-only">Jet</span></th>}
        {!disabled && <th><span className="sr-only">Actions</span></th>}
      </tr></thead>
      <tbody>{rows.map((row, rowIndex) => {
        const expanded = expandedRows.has(rowIndex);
        const detailRowId = `${idPrefix}-detail-${rowIndex}`;
        const toggleLabel = `${expanded ? 'Replier' : 'Déplier'} le détail, ligne ${rowIndex + 1}`;
        return <Fragment key={rowIndex}>
          <tr className={expanded ? 'dynamic-table-row-expanded' : undefined}>
            {hasDetail && <td className="dynamic-table-detail-toggle"><button type="button" className="icon-button tiny dynamic-table-detail-button"
              title={toggleLabel} aria-label={toggleLabel} aria-expanded={expanded} aria-controls={detailRowId} onClick={() => toggleRow(rowIndex)}>
              <ChevronDown className="dynamic-table-detail-chevron" size={14} />
            </button></td>}
            {mainColumns.map((column) => <td key={column.id}>
              <ScalarInput element={column} disabled={disabled} value={row[column.id]} label={`${column.label}, ligne ${rowIndex + 1}`} onChange={(cellValue, immediate) => updateCell(rowIndex, column.id, cellValue, immediate)} />
            </td>)}
            {hasRoll && <td><button type="button" className="icon-button tiny" title={`${element.roll!.label} : ${element.roll!.expression}`} aria-label={`${element.roll!.label}, ligne ${rowIndex + 1}`} onClick={() => onRollRow!(row, rowIndex)}><Dices size={14} /></button></td>}
            {!disabled && <td><button type="button" className="icon-button tiny danger" title="Supprimer la ligne" aria-label={`Supprimer la ligne ${rowIndex + 1}`} disabled={rows.length <= element.minRows} onClick={() => removeRow(rowIndex)}><Trash2 size={13} /></button></td>}
          </tr>
          {hasDetail && <tr id={detailRowId} className="dynamic-table-detail-row" hidden={!expanded}>
            {expanded && <td colSpan={columnCount}><div className="dynamic-table-detail-grid">{detailColumns.map((column) => <div className={`dynamic-table-detail-field dynamic-table-detail-field-${column.type}`} key={column.id}>
              <span className="dynamic-table-detail-label">{column.label}{column.required ? ' *' : ''}</span>
              {disabled && column.type !== 'longtext' ? <div className="dynamic-table-detail-value">{displayValue(column, row[column.id]) || '—'}</div> : <ScalarInput
                element={column} disabled={disabled} value={row[column.id]} label={`${column.label}, détail ligne ${rowIndex + 1}`}
                onChange={(cellValue, immediate) => updateCell(rowIndex, column.id, cellValue, immediate)} />}
            </div>)}</div></td>}
          </tr>}
        </Fragment>;
      })}</tbody>
    </table></div>
    {rows.length === 0 && <p className="dynamic-table-empty">Aucune ligne.</p>}
    {!disabled && <button type="button" className="secondary-button compact dynamic-table-add" disabled={rows.length >= element.maxRows} onClick={addRow}><Plus size={13} />Ajouter une ligne</button>}
  </div>;
}

export default function DynamicCharacterModal({
  character, sheet, initialValues, onClose, onSave, onRoll,
  canEdit, mode, variant = 'modal', onStartEdit, onExitEdit,
  canAssign, assignableUsers = [], assignableUsersLoading = false, onAssignOwner,
  canDelete, onDelete,
  roomId, onPopoutError,
}: DynamicCharacterModalProps) {
  const [draft, setDraft] = useState<SheetValues>(() => copy(initialValues));
  const [draftAvatar, setDraftAvatar] = useState(character.avatar);
  const [draftStates, setDraftStates] = useState<string[]>(() => (Array.isArray(character.states) ? character.states : []));
  const [resourceSaving, setResourceSaving] = useState<string | null>(null);
  const [avatarSaving, setAvatarSaving] = useState(false);
  const [stateSaving, setStateSaving] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState('');
  // Action paramétrée en attente de saisie dans sa modale de paramètres.
  const [pendingAction, setPendingAction] = useState<SheetAction | null>(null);
  const [paramDraft, setParamDraft] = useState<Record<string, SheetScalar>>({});
  const [paramError, setParamError] = useState('');
  // Modale de choix d'un état à appliquer.
  const [statePickerOpen, setStatePickerOpen] = useState(false);
  // Onglet actif de la fiche (null = premier onglet disponible).
  const [activeTab, setActiveTab] = useState<string | null>(null);
  const dirtyRef = useRef(false);
  const characterIdRef = useRef(character.id);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const busy = resourceSaving !== null || avatarSaving || stateSaving;
  // Sauvegarde automatique en mode édition : les saisies sont regroupées dans
  // un contexte capturé (personnage, callback de sauvegarde, schéma et base de
  // validation) puis envoyées par patchs partiels, sans écraser les autres
  // champs. Le contexte capturé garantit qu'un changement de personnage ou une
  // fermeture ne perd ni ne mal route les valeurs en attente.
  const autoSaveTimerRef = useRef<number | undefined>(undefined);
  const pendingAutoSaveRef = useRef<{
    characterId: string;
    save: CharacterSheetSharedProps['onSave'];
    sheet: CharacterSheet;
    base: SheetValues;
    entries: Map<string, SheetValues[string]>;
  } | null>(null);
  // Les envois sont sérialisés pour préserver l'ordre des saisies.
  const autoSaveChainRef = useRef<Promise<void>>(Promise.resolve());

  const flushAutoSave = useCallback((): Promise<void> => {
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = undefined;
    }
    const pending = pendingAutoSaveRef.current;
    if (!pending || pending.entries.size === 0) return Promise.resolve();
    pendingAutoSaveRef.current = null;
    const run = async () => {
      const entries = [...pending.entries];
      const patch: SheetValues = {};
      let validationError = '';
      try {
        const candidate = { ...pending.base, ...Object.fromEntries(entries) };
        const validated = validateSheetValues(pending.sheet, candidate, { base: pending.base });
        for (const [id] of entries) patch[id] = validated[id];
      } catch {
        // Repli champ par champ : une valeur invalide (champ requis vide, hors
        // bornes…) n'empêche pas les autres modifications d'être enregistrées.
        for (const [id, value] of entries) {
          try { patch[id] = validateSheetValues(pending.sheet, { [id]: value }, { base: pending.base })[id]; }
          catch (cause) { if (!validationError) validationError = errorMessage(cause); }
        }
      }
      if (Object.keys(patch).length > 0) {
        try {
          await pending.save({ values: patch });
          // Reflète les valeurs validées (bornes, ressources plafonnées) sans
          // écraser une saisie plus récente encore en attente.
          setDraft((current) => {
            const pendingEntries = pendingAutoSaveRef.current?.entries;
            const next = { ...current };
            for (const [id, value] of Object.entries(patch)) {
              if (!pendingEntries?.has(id)) next[id] = value;
            }
            return next;
          });
        } catch (cause) {
          // Remet en attente pour une nouvelle tentative (prochaine saisie,
          // « Terminer » ou fermeture), sans écraser une saisie plus récente.
          const latest = pendingAutoSaveRef.current;
          if (!latest) pendingAutoSaveRef.current = { ...pending, entries: new Map(entries) };
          else if (latest.characterId === pending.characterId) {
            for (const [id, value] of entries) if (!latest.entries.has(id)) latest.entries.set(id, value);
          }
          setError(errorMessage(cause));
          return;
        }
      }
      setError(validationError);
      if (!pendingAutoSaveRef.current) dirtyRef.current = false;
    };
    autoSaveChainRef.current = autoSaveChainRef.current.then(run, run);
    return autoSaveChainRef.current;
  }, []);

  const scheduleAutoSave = (id: string, value: SheetValues[string], immediate = false) => {
    if (pendingAutoSaveRef.current && pendingAutoSaveRef.current.characterId !== character.id) void flushAutoSave();
    if (!pendingAutoSaveRef.current) {
      pendingAutoSaveRef.current = { characterId: character.id, save: onSave, sheet, base: copy(initialValues), entries: new Map() };
    }
    pendingAutoSaveRef.current.entries.set(id, value);
    if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
    if (immediate) { void flushAutoSave(); return; }
    autoSaveTimerRef.current = window.setTimeout(() => { void flushAutoSave(); }, AUTO_SAVE_DEBOUNCE_MS);
  };

  // Les valeurs en attente partent aussi à la fermeture ou au démontage.
  useEffect(() => () => { void flushAutoSave(); }, [flushAutoSave]);

  useEffect(() => {
    if (characterIdRef.current !== character.id) {
      characterIdRef.current = character.id;
      void flushAutoSave();
      dirtyRef.current = false;
      setDraft(copy(initialValues));
      setDraftAvatar(character.avatar);
      setDraftStates(Array.isArray(character.states) ? character.states : []);
      setPendingAction(null);
      setStatePickerOpen(false);
      setActiveTab(null);
      setError('');
    } else if (!dirtyRef.current) {
      setDraft(copy(initialValues));
      setDraftAvatar(character.avatar);
      setDraftStates(Array.isArray(character.states) ? character.states : []);
    }
  }, [character, initialValues]);

  useEffect(() => {
    if (!canEdit && mode === 'read') {
      dirtyRef.current = false;
      setDraft(copy(initialValues));
      setDraftAvatar(character.avatar);
      setDraftStates(Array.isArray(character.states) ? character.states : []);
    }
  }, [canEdit, mode, initialValues]);

  // Échap ferme la modale superposée (paramètres d'action ou choix d'état)
  // sans fermer la fiche, en panel comme dans la vue détachée.
  useEffect(() => {
    if (!pendingAction && !statePickerOpen) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setPendingAction(null);
        setStatePickerOpen(false);
      }
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [pendingAction, statePickerOpen]);

  const evaluation = useMemo(() => {
    try { return { result: evaluateSheet(sheet, draft, draftStates), error: '' }; }
    catch (cause) { return { result: null, error: errorMessage(cause) }; }
  }, [sheet, draft, draftStates]);

  const update = (id: string, value: SheetValues[string], immediate = false) => {
    if (mode !== 'edit' || !canEdit) return;
    dirtyRef.current = true;
    setDraft((current) => ({ ...current, [id]: value }));
    scheduleAutoSave(id, value, immediate);
  };

  const runRoll = (expression: string) => {
    try {
      onRoll(resolveRollExpression(expression, sheet, draft, draftStates));
      setError('');
    } catch (cause) { setError(errorMessage(cause)); }
  };

  /** Clic sur une action : jet immédiat, ou modale de paramètres si l'action en déclare. */
  const openAction = (action: SheetAction) => {
    setStatePickerOpen(false);
    if (action.params && action.params.length > 0) {
      setParamDraft(Object.fromEntries(action.params.map((param) => [param.id, copy(param.default)])));
      setParamError('');
      setPendingAction(action);
      return;
    }
    runRoll(action.expression);
  };

  const launchAction = () => {
    if (!pendingAction) return;
    try {
      const paramValues = validateActionParams(pendingAction, paramDraft);
      onRoll(resolveActionRoll(pendingAction, paramValues, sheet, draft, draftStates));
      setPendingAction(null);
      setError('');
    } catch (cause) { setParamError(errorMessage(cause)); }
  };

  /** Applique / retire un état : la bascule est enregistrée aussitôt, en lecture comme en édition. */
  const toggleState = async (stateId: string) => {
    if (!canEdit || busy) return;
    const current = draftStates;
    const next = current.includes(stateId) ? current.filter((id) => id !== stateId) : [...current, stateId];
    dirtyRef.current = true;
    setStateSaving(true);
    setError('');
    setDraftStates(next);
    try {
      await onSave({ states: next });
    } catch (cause) {
      setDraftStates(current);
      setError(errorMessage(cause));
    } finally {
      dirtyRef.current = false;
      setStateSaving(false);
    }
  };

  /** Quitte le mode édition : les saisies en attente partent immédiatement. */
  const finishEdit = () => {
    void flushAutoSave();
    dirtyRef.current = false;
    onExitEdit();
  };

  const requestClose = () => {
    void flushAutoSave();
    onClose();
  };

  /** Avatar : sauvegardé aussitôt, en lecture comme en édition. */
  const changeAvatar = async (file: File | undefined) => {
    if (!file || !canEdit || busy) return;
    setDragActive(false);
    let dataUrl: string;
    try {
      dataUrl = await readAvatarFile(file);
    } catch (cause) {
      setError(errorMessage(cause));
      return;
    }
    const previous = draftAvatar;
    setAvatarSaving(true);
    setError('');
    setDraftAvatar(dataUrl);
    try {
      await onSave({ avatar: dataUrl });
    } catch (cause) {
      setDraftAvatar(previous);
      setError(errorMessage(cause));
    } finally { setAvatarSaving(false); }
  };

  const stepResource = async (element: Extract<SheetElement, { type: 'resource' }>, delta: number) => {
    if (mode !== 'read' || !canEdit || resourceSaving) return;
    const resource = evaluation.result?.resources[element.id];
    if (!resource) return;
    const raw = draft[element.id];
    const current = typeof raw === 'object' && raw && 'current' in raw ? Number(raw.current) : resource.current;
    // Sans maximum (max null), seul le minimum borne le score.
    const next = resource.max === null
      ? Math.max(resource.min, current + delta)
      : Math.min(resource.max, Math.max(resource.min, current + delta));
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

  // Le nom se modifie dans le header de la fiche ; les ressources du résumé
  // s'affichent dans la barre d'en-tête. Ces éléments sont retirés des grilles.
  const nameElement = useMemo(() => (nameId
    ? listSheetElements(sheet).find(({ element }) => element.id === nameId)?.element
    : undefined), [sheet, nameId]);
  const summaryResources = useMemo(() => (sheet.summary?.resources || [])
    .map((id) => listSheetElements(sheet).find(({ element }) => element.id === id)?.element)
    .filter((element): element is Extract<SheetElement, { type: 'resource' }> => element?.type === 'resource'), [sheet]);
  const hiddenElementIds = useMemo(() => new Set(
    [nameId, ...(sheet.summary?.resources || [])].filter((id): id is string => Boolean(id)),
  ), [nameId, sheet]);
  // Sections réellement affichées (éléments du header et du résumé retirés),
  // puis regroupement en onglets lorsqu'au moins une section déclare `tab`.
  const visibleSections = useMemo(() => sheet.sections
    .map((section) => ({ tab: section.tab, section, elements: section.elements.filter((element) => !hiddenElementIds.has(element.id)) }))
    .filter((entry) => entry.elements.length > 0), [sheet, hiddenElementIds]);
  const tabs = useMemo(() => groupSectionsByTab(visibleSections), [visibleSections]);
  // Repli sur le premier onglet si l'onglet actif a disparu (projection, migration).
  const activeTabLabel = tabs.length === 0 ? null : (tabs.some((tab) => tab.label === activeTab) ? activeTab : tabs[0].label);
  const activeTabItems = tabs.find((tab) => tab.label === activeTabLabel)?.items ?? visibleSections;
  // Couleur de chaque jauge : template ou affectation automatique.
  const resourceColors = useMemo(() => getResourceColors(sheet), [sheet]);
  // États déclarés par le template, visibles et modifiables par tout éditeur de la fiche.
  const sheetStates = useMemo(() => (Array.isArray(sheet.states) ? sheet.states : []), [sheet]);
  const activeStateObjects = useMemo(() => sheetStates.filter((state) => draftStates.includes(state.id)), [sheetStates, draftStates]);
  const availableStates = useMemo(() => sheetStates.filter((state) => !draftStates.includes(state.id)), [sheetStates, draftStates]);
  const elementLabels = useMemo(() => new Map(listSheetElements(sheet).map(({ element }) => [element.id, element.label])), [sheet]);
  const modifierSummary = (state: SheetState) => state.modifiers
    .map((modifier) => `${elementLabels.get(modifier.target) || modifier.target} ${modifier.delta > 0 ? '+' : ''}${modifier.delta}`)
    .join(' · ');
  const stateTitle = (state: SheetState) => [state.description, modifierSummary(state)].filter(Boolean).join(' — ');

  // Nom éditable directement dans le header de la fiche (mode édition).
  const headerNameEditor = mode === 'edit' && canEdit && nameElement ? (
    nameElement.type === 'select' ? <select className="modal-title-input" aria-label="Nom du personnage"
      value={Math.max(0, nameElement.options.findIndex((option) => option.value === draft[nameId!]))}
      onChange={(event) => { const option = nameElement.options[Number(event.target.value)]; if (option) update(nameId!, option.value, true); }}>
      {nameElement.options.map((option, index) => <option key={`${typeof option.value}:${String(option.value)}`} value={index}>{option.label}</option>)}
    </select> : <input className="modal-title-input" aria-label="Nom du personnage" type="text"
      value={typeof draftName === 'string' ? draftName : ''}
      maxLength={nameElement.type === 'text' || nameElement.type === 'longtext' ? nameElement.maxLength : 200}
      onChange={(event) => update(nameId!, event.target.value)} />
  ) : undefined;

  const renderResourceControl = (element: Extract<SheetElement, { type: 'resource' }>, inputId: string) => {
    const value = draft[element.id];
    const resource = evaluation.result?.resources[element.id];
    const current = resource && typeof value === 'object' && value && 'current' in value ? Number(value.current) : resource?.current ?? 0;
    // max null = ressource sans maximum : score seul, sans jauge ni « / max ».
    const max = resource ? resource.max : null;
    const atMax = max !== null && current >= max;
    return <div className="dynamic-resource">
      <div className="dynamic-resource-inputs">
        {mode === 'read' ? <>
          {canEdit && <button type="button" className="resource-step-button resource-step-5" aria-label={`${element.label} moins 5`} disabled={resourceSaving !== null || current <= (resource?.min ?? 0)} onClick={() => void stepResource(element, -5)}>−5</button>}
          {canEdit && <button type="button" className="resource-step-button" aria-label={`${element.label} moins 1`} disabled={resourceSaving !== null || current <= (resource?.min ?? 0)} onClick={() => void stepResource(element, -1)}>−</button>}
          <output id={inputId} className="dynamic-resource-value" aria-label={`${element.label} actuels`}>{current}{max !== null && <span> / {max}</span>}</output>
          {canEdit && <button type="button" className="resource-step-button" aria-label={`${element.label} plus 1`} disabled={resourceSaving !== null || atMax} onClick={() => void stepResource(element, 1)}>+</button>}
          {canEdit && <button type="button" className="resource-step-button resource-step-5" aria-label={`${element.label} plus 5`} disabled={resourceSaving !== null || atMax} onClick={() => void stepResource(element, 5)}>+5</button>}
        </> : <>
          <input id={inputId} aria-label={`${element.label} actuels`} type="number" min={element.min} max={max ?? undefined} value={current}
            onChange={(event) => update(element.id, { current: event.target.value === '' ? 0 : Number(event.target.value) })} />
          {max !== null && <span>/ {max}</span>}
        </>}
      </div>
      {resource && max !== null && <div className="dynamic-resource-track"><span style={{ width: `${Math.max(0, Math.min(100, resource.current / Math.max(1, max) * 100))}%`, background: resourceColors[element.id] }} /></div>}
    </div>;
  };

  const renderElement = (element: SheetElement, section: SheetSection) => {
    const value = draft[element.id];
    const wide = element.wide || element.type === 'table' || element.type === 'longtext';
    const inputId = `sheet-${character.id}-${element.id}`;
    return <div key={element.id} className={`dynamic-field dynamic-field-${element.type}${wide ? ' dynamic-field-wide' : ''}`}>
      <div className="dynamic-field-label">
        <label htmlFor={inputId}>{element.label}{element.required ? ' *' : ''}</label>
        {element.gmOnly && <span className="dynamic-gm-badge">MJ</span>}
        {typeof element.roll === 'string' && <button type="button" className="icon-button tiny" title={`Lancer : ${element.roll}`} aria-label={`Lancer ${element.label}`} onClick={() => runRoll(element.roll as string)}><Dices size={14} /></button>}
      </div>
      {element.type === 'computed' ? <output className="dynamic-computed" aria-label={element.label}>{evaluation.result?.computed[element.id] ?? '—'}</output>
        : element.type === 'resource' ? renderResourceControl(element, inputId)
        : element.type === 'table' ? <TableEditor key={`${character.id}-${element.id}`} element={element} disabled={mode === 'read'} value={value} onChange={(rows, immediate) => update(element.id, rows, immediate)}
          onRollRow={element.roll ? (row) => {
            try {
              onRoll(resolveTableRowRoll(element.roll!.expression, element, row, sheet, draft, draftStates));
              setError('');
            } catch (cause) { setError(errorMessage(cause)); }
          } : undefined}
        />
        : <ScalarInput id={inputId} element={element} disabled={mode === 'read'} value={value} label={element.label} onChange={(next, immediate) => update(element.id, next, immediate)} />}
      {element.description && <small className="dynamic-field-description">{element.description}</small>}
    </div>;
  };

  const renderSections = (entries: typeof visibleSections) => <div className="dynamic-sections">{entries.map(({ section, elements }) => <section key={section.id} className="dynamic-sheet-section">
    <h3>{section.title}{section.gmOnly && <span className="dynamic-gm-badge">MJ</span>}</h3>
    <div className="dynamic-section-grid" style={{ gridTemplateColumns: `repeat(${section.columns}, minmax(0, 1fr))` }}>{elements.map((element) => renderElement(element, section))}</div>
  </section>)}</div>;

  return <CharacterSheetShell title={displayName} titleContent={headerNameEditor} eyebrow={character.templateName || sheet.name} onClose={busy ? () => undefined : requestClose} wide variant={variant}
    headerActions={<><CharacterHeaderActions characterId={character.id} roomId={roomId} mode={mode} canEdit={canEdit} busy={busy} onStartEdit={onStartEdit} onPopoutError={onPopoutError} canDelete={canDelete} onDelete={onDelete} />
      {canAssign && onAssignOwner && <CharacterOwnerButton character={character} users={assignableUsers} loading={assignableUsersLoading} onAssign={onAssignOwner} />}
      {canEdit && sheetStates.length > 0 && <button type="button" className="secondary-button compact character-state-apply-button"
        disabled={busy || availableStates.length === 0}
        title={availableStates.length === 0 ? 'Tous les états sont déjà actifs' : 'Choisir un état à ajouter'}
        onClick={() => { setPendingAction(null); setStatePickerOpen(true); }}>
        <Plus size={14} />Ajouter un état
      </button>}</>}>
    <div className="character-sheet dynamic-character-sheet">
      <div className="sheet-hero dynamic-sheet-hero">
        <div className={`dynamic-avatar${canEdit && !busy ? ' dynamic-avatar-editable' : ''}${dragActive ? ' dynamic-avatar-drag' : ''}`}
          title={canEdit ? 'Cliquer ou déposer une image pour changer l’avatar' : undefined}
          role={canEdit ? 'button' : undefined}
          aria-label={canEdit ? 'Changer l’image du personnage' : undefined}
          onClick={() => { if (canEdit && !busy) avatarInputRef.current?.click(); }}
          onDragOver={(event) => { if (!canEdit || busy) return; event.preventDefault(); setDragActive(true); }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(event) => { if (!canEdit || busy) return; event.preventDefault(); void changeAvatar(event.dataTransfer.files?.[0]); }}>
          <img src={draftAvatar} alt={displayName} />
          {canEdit && <span className="dynamic-avatar-overlay"><ImagePlus size={20} /><span>Déposer une image</span></span>}
        </div>
        <input ref={avatarInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden
          onChange={(event) => { void changeAvatar(event.target.files?.[0]); event.target.value = ''; }} />
        <div><p>{character.class} · Joué par {character.player}</p>{sheet.summary?.level && <div className="sheet-tags"><span>Niveau {level}</span></div>}</div>
        {sheet.actions.length > 0 && <div className="dynamic-actions">{sheet.actions.map((action) => <button type="button" key={action.id} className="secondary-button compact" title={`${action.description || action.expression}${action.params?.length ? ' — paramètres demandés' : ''}`} onClick={() => openAction(action)}><Dices size={14} />{action.label}{action.gmOnly && <span className="dynamic-gm-badge">MJ</span>}</button>)}</div>}
      </div>
      {activeStateObjects.length > 0 && <div className="dynamic-active-states" role="group" aria-label="États">
        {activeStateObjects.map((state) => <span key={state.id} className="dynamic-state-tag" title={stateTitle(state)}>
          {state.label}
          <span className="dynamic-state-modifiers">{modifierSummary(state)}</span>
          {canEdit && <button type="button" className="dynamic-state-tag-remove" aria-label={`Retirer l’état ${state.label}`}
            title={`Retirer ${state.label}`} disabled={busy} onClick={() => void toggleState(state.id)}><X size={11} /></button>}
        </span>)}
      </div>}
      {summaryResources.length > 0 && <div className="dynamic-summary-resources">{summaryResources.map((element) => <div key={element.id} className="dynamic-summary-resource">
        <span className="dynamic-summary-resource-label">{element.label}</span>
        {renderResourceControl(element, `sheet-${character.id}-summary-${element.id}`)}
      </div>)}</div>}
      {evaluation.error && <p className="dynamic-sheet-error" role="alert">{evaluation.error}</p>}
      {tabs.length > 0 ? <>
        <div className="dynamic-tabs" role="tablist" aria-label="Onglets de la fiche">{tabs.map((tab) => <button key={tab.label} type="button" role="tab" aria-selected={tab.label === activeTabLabel}
          className={`dynamic-tab${tab.label === activeTabLabel ? ' active' : ''}`} onClick={() => setActiveTab(tab.label)}>{tab.label}</button>)}</div>
        <div role="tabpanel" aria-label={activeTabLabel ?? undefined}>{renderSections(activeTabItems)}</div>
      </> : renderSections(visibleSections)}
      {error && <p className="dynamic-sheet-error" role="alert">{error}</p>}
      {!canEdit && mode === 'read' && <div className="sheet-note"><p>Vous n’êtes pas associé à ce personnage : aucune modification n’est autorisée.</p></div>}
    </div>
    {pendingAction && <div className="action-params-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPendingAction(null); }}>
      <section className="action-params-modal" role="dialog" aria-modal="true" aria-label={pendingAction.label}>
        <h3>{pendingAction.label}</h3>
        {pendingAction.description && <p className="action-params-description">{pendingAction.description}</p>}
        <div className="action-params-grid">
          {(pendingAction.params || []).map((param) => {
            const inputId = `action-param-${pendingAction.id}-${param.id}`;
            return <div key={param.id} className="dynamic-field">
              <div className="dynamic-field-label"><label htmlFor={inputId}>{param.label}</label></div>
              <ScalarInput id={inputId} element={param} value={paramDraft[param.id]} label={param.label}
                onChange={(value) => setParamDraft((current) => ({ ...current, [param.id]: value }))} />
            </div>;
          })}
        </div>
        {paramError && <p className="dynamic-sheet-error" role="alert">{paramError}</p>}
        <div className="action-params-footer">
          <button type="button" className="text-button" onClick={() => setPendingAction(null)}>Annuler</button>
          <button type="button" className="primary-button" onClick={launchAction}><Dices size={15} />Lancer le jet</button>
        </div>
      </section>
    </div>}
    {statePickerOpen && <div className="state-picker-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setStatePickerOpen(false); }}>
      <section className="state-picker-modal" role="dialog" aria-modal="true" aria-label="Ajouter un état">
        <h3>Ajouter un état</h3>
        <div className="state-picker-list">
          {availableStates.map((state) => <button key={state.id} type="button" className="state-picker-option"
            onClick={() => { setStatePickerOpen(false); void toggleState(state.id); }}>
            <span className="state-picker-option-label">{state.label}</span>
            <span className="dynamic-state-modifiers">{modifierSummary(state)}</span>
            {state.description && <span className="state-picker-option-description">{state.description}</span>}
          </button>)}
        </div>
        {availableStates.length === 0 && <p className="state-picker-empty">Tous les états sont déjà actifs.</p>}
        <div className="action-params-footer">
          <button type="button" className="text-button" onClick={() => setStatePickerOpen(false)}>Annuler</button>
        </div>
      </section>
    </div>}
    <footer className="modal-footer">
      {mode === 'edit' ? <>
        <span>Modifications enregistrées automatiquement</span>
        <button type="button" className="primary-button" onClick={finishEdit}><Check size={15} />Terminer</button>
      </> : <>
        <span />
        <button type="button" className="text-button" onClick={requestClose}>Fermer</button>
      </>}
    </footer>
  </CharacterSheetShell>;
}
