import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Dices, ExternalLink, Link, RefreshCw, Trash2, UserPlus, X } from 'lucide-react';
import type { BoardElement, Character, RoomState, User } from '../types';
import { generateRoomInvite, getCharacterTemplates, getRoomInvite, revokeRoomInvite, type CampaignInvite } from '../api';
import { getMinimumElementSize } from '../elementInteractions';
import { GAUGE_MAX_SEGMENTS, gaugeFilledCount, gaugeHexColor, gaugeSegmentCount, gaugeShape, type GaugeShape } from '../gauge';
import { SHAPE_DEFAULT_COLOR, SHAPE_KINDS, SHAPE_LABELS, shapeFillTransparent, shapeHexColor, shapeKind, type ShapeKind } from '../shapes';
import { ModalShell } from './ModalShell';
import CharacterSheetShell from './CharacterSheetShell';
import DynamicCharacterModal from './DynamicCharacterModal';
import CharacterOwnerButton from './CharacterOwnerButton';
import CharacterHeaderActions from './CharacterHeaderActions';
import { AUTO_SAVE_DEBOUNCE_MS, type CharacterSheetMode, type CharacterSheetSharedProps, type CharacterSheetVariant } from './characterSheetShared';

export { ModalShell } from './ModalShell';

// ModalShell est partagé dans ./ModalShell pour éviter les imports circulaires.

export function InviteModal({ room, onClose, onNotify }: { room: RoomState; onClose: () => void; onNotify: (text: string) => void }) {
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}/campaign/${encodeURIComponent(room.id)}`;
  const copy = async (text: string, message: string) => {
    try { await navigator.clipboard.writeText(text); } catch { const input = document.createElement('textarea'); input.value = text; document.body.appendChild(input); input.select(); document.execCommand('copy'); input.remove(); }
    setCopied(true); onNotify(message); window.setTimeout(() => setCopied(false), 1800);
  };
  return <ModalShell title="Réunir la compagnie" eyebrow="INVITER À LA TABLE" onClose={onClose}><div className="invite-modal-body"><div className="invite-illustration"><UserPlus size={30} /><span className="invite-spark spark-one">✦</span><span className="invite-spark spark-two">✧</span></div>
    {room.isGm && <InviteLinkSection room={room} onNotify={onNotify} copy={copy} copied={copied} />}
    <p>Partagez ce lien avec vos joueurs. Après connexion avec le compte qui leur a été associé à cette campagne, ils rejoindront <strong>{room.scene}</strong> et verront chaque modification en temps réel.</p><label className="field-label">LIEN FIXE DE LA CAMPAGNE</label><div className="copy-field"><Link size={16} /><input readOnly value={link} onFocus={(event) => event.target.select()} /><button onClick={() => void copy(link, 'Lien d’invitation copié.')}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Copié' : 'Copier'}</button></div><div className="room-code-row"><span>Code de la salle</span><code>{room.id}</code></div><div className="api-invite-note"><span>UNE API POUR VOS PROPRES OUTILS</span><p>Les éléments et les jets sont aussi accessibles via l’API REST.</p><a href="/api/docs" target="_blank" rel="noreferrer">Voir la documentation <ExternalLink size={13} /></a></div></div><footer className="modal-footer"><span><i className="status-dot online" /> Salle active et sauvegardée</span><button className="primary-button" onClick={onClose}>Retour à la table</button></footer></ModalShell>;
}

/**
 * Section réservée au MJ : génération d'un lien d'invitation secret.
 * Le nouvel arrivant crée un compte ou se connecte depuis le lien, puis est
 * associé automatiquement à la campagne. Le MJ peut optionnellement provoquer
 * la création automatique d'un personnage basé sur un template choisi.
 * Régénérer le lien invalide l'ancien jeton.
 */
function InviteLinkSection({ room, onNotify, copy, copied }: { room: RoomState; onNotify: (text: string) => void; copy: (text: string, message: string) => Promise<void>; copied: boolean }) {
  const [invite, setInvite] = useState<CampaignInvite | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [createCharacter, setCreateCharacter] = useState(false);
  const [templateId, setTemplateId] = useState<string>('');

  useEffect(() => {
    let disposed = false;
    getRoomInvite(room.id)
      .then((current) => {
        if (disposed) return;
        setInvite(current);
        if (current) {
          setCreateCharacter(current.config.createCharacter);
          setTemplateId(current.config.templateId ?? '');
        }
      })
      .catch(() => undefined)
      .finally(() => { if (!disposed) setLoading(false); });
    return () => { disposed = true; };
  }, [room.id]);

  const generate = async () => {
    setBusy(true);
    try {
      const next = await generateRoomInvite(room.id, {
        createCharacter,
        templateId: createCharacter && templateId ? templateId : null,
      });
      setInvite(next);
      onNotify(invite ? 'Nouveau lien généré : l’ancien est invalidé.' : 'Lien d’invitation généré.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Génération impossible.');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    setBusy(true);
    try {
      await revokeRoomInvite(room.id);
      setInvite(null);
      onNotify('Lien d’invitation révoqué.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Révocation impossible.');
    } finally {
      setBusy(false);
    }
  };

  const fullUrl = invite ? `${window.location.origin}${invite.url}` : '';

  return <section className="invite-link-section">
    <label className="field-label">LIEN D’INVITATION AUTOMATIQUE (MJ)</label>
    <p className="admin-form-hint">Le nouvel arrivant crée un compte ou se connecte depuis ce lien, puis rejoint automatiquement la campagne. Régénérer le lien invalide l’ancien.</p>
    <label className="admin-member-row invite-create-character">
      <input type="checkbox" checked={createCharacter} onChange={(e) => setCreateCharacter(e.target.checked)} />
      <span>Créer automatiquement un personnage à l’arrivée <em>(uniquement s’il n’en a pas déjà un)</em></span>
    </label>
    {createCharacter && <InviteTemplatePicker roomId={room.id} value={templateId} onChange={setTemplateId} />}
    <div className="invite-link-actions">
      <button className="secondary-button compact" onClick={() => void generate()} disabled={busy || loading}>
        <RefreshCw size={14} />{invite ? 'Régénérer le lien' : 'Générer le lien'}
      </button>
      {invite && <button className="icon-button danger" title="Révoquer le lien" onClick={() => void revoke()} disabled={busy}><Trash2 size={14} /></button>}
    </div>
    {loading ? <p className="admin-form-hint">Chargement…</p> : invite ? <div className="copy-field">
      <Link size={16} />
      <input readOnly value={fullUrl} onFocus={(event) => event.target.select()} />
      <button onClick={() => void copy(fullUrl, 'Lien d’invitation copié.')}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Copié' : 'Copier'}</button>
    </div> : <p className="admin-form-hint">Aucun lien actif. Générez-en un pour inviter de nouveaux joueurs.</p>}
  </section>;
}

/** Sélecteur de template pour la création automatique de personnage. */
function InviteTemplatePicker({ roomId, value, onChange }: { roomId: string; value: string; onChange: (id: string) => void }) {
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    let disposed = false;
    getCharacterTemplates(roomId)
      .then((list) => { if (!disposed) setTemplates(list.map((t) => ({ id: t.id, name: t.name }))); })
      .catch(() => undefined);
    return () => { disposed = true; };
  }, [roomId]);
  return <label className="invite-template-picker">
    <span>Template du personnage</span>
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">— Choisir un template —</option>
      {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select>
  </label>;
}

interface CharacterModalProps {
  character: Character;
  onClose: () => void;
  onSave: (patch: Partial<Character>) => void | Promise<void>;
  onRoll: (formula: string) => void;
  canEdit?: boolean;
  canAssign?: boolean;
  canDelete?: boolean;
  onDelete?: () => void;
  assignableUsers?: User[];
  assignableUsersLoading?: boolean;
  onAssignOwner?: (ownerId: string | null) => Promise<void>;
  roomId?: string;
  onPopoutError?: () => void;
  /** `panel` est utilisé dans la table ; le défaut conserve la vue détachée. */
  variant?: CharacterSheetVariant;
}

export function CharacterModal(props: CharacterModalProps) {
  const { character } = props;
  const [mode, setMode] = useState<CharacterSheetMode>('read');
  const canEdit = props.canEdit === true;
  useEffect(() => setMode('read'), [character.id]);
  useEffect(() => { if (!canEdit) setMode('read'); }, [canEdit]);
  const shared: CharacterSheetSharedProps = {
    ...props,
    canEdit,
    mode,
    onStartEdit: () => setMode('edit'),
    onExitEdit: () => setMode('read'),
  };
  if (character.sheet && character.values) {
    return <DynamicCharacterModal {...shared} sheet={character.sheet} initialValues={character.values} />;
  }
  return <LegacyCharacterModal {...shared} />;
}

function LegacyCharacterModal({
  character, onClose, onSave, onRoll, canEdit, mode, variant = 'modal', onStartEdit, onExitEdit,
  canAssign, assignableUsers = [], assignableUsersLoading = false, onAssignOwner,
  canDelete, onDelete,
  roomId, onPopoutError,
}: CharacterSheetSharedProps) {
  const [draft, setDraft] = useState(character);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const readOnly = mode === 'read';
  // Sauvegarde automatique en mode édition, comme sur la fiche dynamique :
  // les saisies sont regroupées (debounce) puis envoyées par patchs partiels
  // ne contenant que les champs modifiés. Le contexte capturé (personnage et
  // callback) garantit le bon routage lors d'un changement de personnage.
  const dirtyRef = useRef(false);
  const characterIdRef = useRef(character.id);
  const draftRef = useRef(character);
  draftRef.current = draft;
  const autoSaveTimerRef = useRef<number | undefined>(undefined);
  const pendingAutoSaveRef = useRef<{
    characterId: string;
    save: CharacterSheetSharedProps['onSave'];
    entries: Map<string, number | string>;
  } | null>(null);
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
      const patch: Partial<Character> = {};
      const stats: Record<string, number> = {};
      for (const [key, value] of pending.entries) {
        if (key.startsWith('stats.')) stats[key.slice('stats.'.length)] = Number(value);
        else if (key === 'hp' || key === 'maxHp') patch[key] = Number(value);
        else if (key === 'status') patch.status = String(value);
      }
      if (Object.keys(stats).length > 0) patch.stats = stats;
      if (Object.keys(patch).length === 0) return;
      try {
        await pending.save(patch);
      } catch (cause) {
        // Remet en attente pour une nouvelle tentative, sans écraser une saisie plus récente.
        const latest = pendingAutoSaveRef.current;
        if (!latest) pendingAutoSaveRef.current = { ...pending, entries: new Map(pending.entries) };
        else if (latest.characterId === pending.characterId) {
          for (const [key, value] of pending.entries) if (!latest.entries.has(key)) latest.entries.set(key, value);
        }
        setError(cause instanceof Error ? cause.message : 'Enregistrement impossible.');
        return;
      }
      setError('');
      if (!pendingAutoSaveRef.current) dirtyRef.current = false;
    };
    autoSaveChainRef.current = autoSaveChainRef.current.then(run, run);
    return autoSaveChainRef.current;
  }, []);

  const scheduleAutoSave = (key: string, value: number | string) => {
    if (pendingAutoSaveRef.current && pendingAutoSaveRef.current.characterId !== character.id) void flushAutoSave();
    if (!pendingAutoSaveRef.current) {
      pendingAutoSaveRef.current = { characterId: character.id, save: onSave, entries: new Map() };
    }
    pendingAutoSaveRef.current.entries.set(key, value);
    if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = window.setTimeout(() => { void flushAutoSave(); }, AUTO_SAVE_DEBOUNCE_MS);
  };

  const updateField = (key: string, value: number | string) => {
    if (mode !== 'edit' || !canEdit) return;
    dirtyRef.current = true;
    const current = draftRef.current;
    const next = { ...current };
    if (key.startsWith('stats.')) next.stats = { ...current.stats, [key.slice('stats.'.length)]: Number(value) };
    else if (key === 'hp' || key === 'maxHp') next[key] = Number(value);
    else if (key === 'status') next.status = String(value);
    draftRef.current = next;
    setDraft(next);
    scheduleAutoSave(key, value);
  };

  // Les valeurs en attente partent aussi à la fermeture ou au démontage.
  useEffect(() => () => { void flushAutoSave(); }, [flushAutoSave]);

  useEffect(() => {
    if (characterIdRef.current !== character.id) {
      characterIdRef.current = character.id;
      void flushAutoSave();
      dirtyRef.current = false;
    }
    // Ne pas écraser la saisie en cours avec une diffusion entrante.
    if (!dirtyRef.current) {
      draftRef.current = character;
      setDraft(character);
    }
  }, [character]);

  const stepHp = async (delta: number) => {
    if (mode !== 'read' || !canEdit || saving) return;
    const next = Math.min(draft.maxHp, Math.max(0, draft.hp + delta));
    if (next === draft.hp) return;
    const previous = draft.hp;
    dirtyRef.current = true;
    setSaving(true);
    setError('');
    setDraft((current) => ({ ...current, hp: next }));
    try { await onSave({ hp: next }); }
    catch (cause) {
      setDraft((current) => ({ ...current, hp: previous }));
      setError(cause instanceof Error ? cause.message : 'Modification impossible.');
    } finally { dirtyRef.current = false; setSaving(false); }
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

  return <CharacterSheetShell title={draft.name} eyebrow={`NIVEAU ${draft.level} · ${draft.class.toUpperCase()}`} onClose={saving ? () => undefined : requestClose} wide variant={variant}
    headerActions={<><CharacterHeaderActions characterId={character.id} roomId={roomId} mode={mode} canEdit={canEdit} busy={saving} onStartEdit={onStartEdit} onPopoutError={onPopoutError} canDelete={canDelete} onDelete={onDelete} />
      {canAssign && onAssignOwner && <CharacterOwnerButton character={character} users={assignableUsers} loading={assignableUsersLoading} onAssign={onAssignOwner} />}</>}>
    <div className="character-sheet">
      <div className="sheet-hero">
        <img src={draft.avatar} alt={draft.name} />
        <div><span className="eyebrow">FEUILLE DE PERSONNAGE</span><h3>{draft.name}</h3><p>{draft.class} · Joué par {draft.player}</p><div className="sheet-tags"><span>Niveau {draft.level}</span></div></div>
        <button className="secondary-button" onClick={() => onRoll('1d20 + 5')}><Dices size={15} />Jet de sauvegarde</button>
      </div>
      <div className="sheet-content">
        <div className="sheet-vitals">
          <div><label className="field-label">POINTS DE VIE</label>
            {readOnly ? <div className="hp-edit">
              {canEdit && <button type="button" className="resource-step-button" aria-label="Points de vie moins 1" disabled={saving || draft.hp <= 0} onClick={() => void stepHp(-1)}>−</button>}
              <output className="dynamic-resource-value" aria-label="Points de vie actuels">{draft.hp} <span>/ {draft.maxHp}</span></output>
              {canEdit && <button type="button" className="resource-step-button" aria-label="Points de vie plus 1" disabled={saving || draft.hp >= draft.maxHp} onClick={() => void stepHp(1)}>+</button>}
            </div> : <div className="hp-edit"><input type="number" min="0" value={draft.hp} onChange={(event) => updateField('hp', event.target.value)} /><span>/</span><input type="number" min="1" value={draft.maxHp} onChange={(event) => updateField('maxHp', event.target.value)} /></div>}
            <div className="sheet-hp-track"><span style={{ width: `${Math.max(0, Math.min(100, draft.hp / Math.max(1, draft.maxHp) * 100))}%`, background: draft.color }} /></div>
          </div>
          <label className="sheet-status-field"><span className="field-label">ÉTAT</span><input disabled={readOnly} value={draft.status} onChange={(event) => updateField('status', event.target.value)} /></label>
        </div>
        <div className="stats-grid">{Object.entries(draft.stats).map(([stat, value]) => <label key={stat}><span>{stat}</span><input type="number" disabled={readOnly} value={value} onChange={(event) => updateField(`stats.${stat}`, event.target.value)} /><small>{Math.floor((value - 10) / 2) >= 0 ? '+' : ''}{Math.floor((value - 10) / 2)}</small></label>)}</div>
        {error && <p className="dynamic-sheet-error" role="alert">{error}</p>}
        {!canEdit && mode === 'read' && <div className="sheet-note"><p>Vous n’êtes pas associé à ce personnage : aucune modification n’est autorisée.</p></div>}
      </div>
    </div>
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

export function ElementModal({ element, onClose, onSave }: { element: BoardElement; onClose: () => void; onSave: (patch: Partial<BoardElement>) => void | Promise<void> }) {
  const data = element.data as Record<string, any>;
  const locked = element.locked === true;
  const isGauge = element.type === 'gauge';
  const isShape = element.type === 'shape';
  const [text, setText] = useState(String(data.text || data.label || ''));
  const [label, setLabel] = useState(String(data.label || ''));
  const [color, setColor] = useState(String(data.color || '#d7b46a'));
  const [image, setImage] = useState(String(data.image || ''));
  const [shape, setShape] = useState<GaugeShape>(gaugeShape(data));
  const [kind, setKind] = useState<ShapeKind>(shapeKind(data));
  const [fill, setFill] = useState<string>(() => (shapeFillTransparent(data.fill) ? 'transparent' : String(data.fill)));
  const lastOpaqueFillRef = useRef<string>(shapeFillTransparent(data.fill) ? SHAPE_DEFAULT_COLOR : String(data.fill));
  const fillTransparent = shapeFillTransparent(fill);
  const updateFill = (value: string) => {
    setFill(value);
    if (!shapeFillTransparent(value)) lastOpaqueFillRef.current = value;
  };
  const [segments, setSegments] = useState(gaugeSegmentCount(data));
  const [filled, setFilled] = useState(gaugeFilledCount(data));
  const [fillColor, setFillColor] = useState(gaugeHexColor(data.fill, '#2a2f3a'));
  const [x, setX] = useState(element.x);
  const [y, setY] = useState(element.y);
  const [width, setWidth] = useState(element.width);
  const [height, setHeight] = useState(element.height);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const minimum = getMinimumElementSize(element);
  const save = async () => {
    if (saving) return;
    setSaving(true);
    setSaveError('');
    const nextX = Number(x) || 0;
    const nextY = Number(y) || 0;
    const nextWidth = Math.max(minimum.width, Number(width) || minimum.width);
    const nextHeight = Math.max(minimum.height, Number(height) || minimum.height);
    const nextData: BoardElement['data'] = { ...element.data, ...(element.type === 'note' || element.type === 'text' ? { text } : { label }), color, ...(element.type === 'image' || element.type === 'token' ? { image } : {}) };
    if (isGauge) {
      const count = gaugeSegmentCount({ segments });
      nextData.gaugeShape = shape;
      nextData.segments = count;
      nextData.filled = Math.max(0, Math.min(count, Math.round(Number(filled)) || 0));
      nextData.fill = gaugeHexColor(fillColor, '#2a2f3a');
    }
    if (isShape) {
      nextData.shape = kind;
      nextData.fill = fillTransparent ? 'transparent' : fill.trim() || 'transparent';
    }
    if (element.type === 'draw' && element.data.points) {
      const scaleX = nextWidth / Math.max(1, element.width);
      const scaleY = nextHeight / Math.max(1, element.height);
      nextData.points = element.data.points.map(([px, py]) => [nextX + (px - element.x) * scaleX, nextY + (py - element.y) * scaleY] as [number, number]);
    }
    try {
      await onSave({ x: nextX, y: nextY, width: nextWidth, height: nextHeight, data: nextData });
      onClose();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Enregistrement impossible. Réessayez.');
    } finally {
      setSaving(false);
    }
  };
  return <ModalShell title={element.type === 'note' ? 'Modifier le post-it' : isGauge ? 'Modifier le cadran' : 'Modifier l’élément'} eyebrow={isGauge ? 'CADRAN' : element.type.toUpperCase()} onClose={saving ? () => undefined : onClose}>
    <div className="element-edit-body">
      {(element.type === 'note' || element.type === 'text') ? <label><span className="field-label">CONTENU</span><textarea aria-label={element.type === 'note' ? 'Contenu du post-it' : 'Contenu de l’élément'} rows={5} value={text} disabled={saving} onChange={(event) => setText(event.target.value)} /></label> : <label><span className="field-label">LIBELLÉ</span><input value={label} disabled={saving} onChange={(event) => setLabel(event.target.value)} /></label>}
      {(element.type === 'image' || element.type === 'token') && <label><span className="field-label">IMAGE / URL</span><input value={image} disabled={saving} onChange={(event) => setImage(event.target.value)} /></label>}
      {isGauge && <>
        <label><span className="field-label">FORME</span><select value={shape} disabled={saving} onChange={(event) => setShape(event.target.value === 'bar' ? 'bar' : 'round')}><option value="round">Rond</option><option value="bar">Barre</option></select></label>
        <div className="element-dimensions gauge-dimensions">
          <label><span className="field-label">TRONÇONS</span><input type="number" min={1} max={GAUGE_MAX_SEGMENTS} value={segments} disabled={saving} onChange={(event) => { const next = Math.max(1, Math.min(GAUGE_MAX_SEGMENTS, Math.round(Number(event.target.value)) || 1)); setSegments(next); setFilled((current) => Math.min(current, next)); }} /></label>
          <label><span className="field-label">TRONÇONS REMPLIS</span><input type="number" min={0} max={segments} value={filled} disabled={saving} onChange={(event) => setFilled(Math.max(0, Math.min(segments, Math.round(Number(event.target.value)) || 0)))} /></label>
        </div>
        <p className="element-resize-tip">Sur le board, cliquez sur les tronçons pour les remplir les uns après les autres ; cliquez sur le dernier tronçon rempli pour le vider.</p>
      </>}
      {isShape && <>
        <label><span className="field-label">FORME</span><select value={kind} disabled={saving} onChange={(event) => setKind(shapeKind({ shape: event.target.value }))}>{SHAPE_KINDS.map((entry) => <option key={entry} value={entry}>{SHAPE_LABELS[entry]}</option>)}</select></label>
        <label><span className="field-label">COULEUR DE FOND</span><div className="color-edit"><input type="color" value={shapeHexColor(fill, SHAPE_DEFAULT_COLOR)} disabled={saving || fillTransparent} onChange={(event) => updateFill(event.target.value)} /><input value={fillTransparent ? '' : fill} placeholder="transparent" aria-label="Couleur de fond de la forme" disabled={saving} onChange={(event) => updateFill(event.target.value)} /></div></label>
        <label className="link-toggle"><input type="checkbox" checked={fillTransparent} disabled={saving} onChange={(event) => setFill(event.target.checked ? 'transparent' : lastOpaqueFillRef.current)} /><span>Fond transparent</span></label>
      </>}
      <label><span className="field-label">{isGauge ? 'COULEUR DES TRONÇONS REMPLIS' : isShape ? 'COULEUR DU CONTOUR' : 'COULEUR'}</span><div className="color-edit"><input type="color" value={color} disabled={saving} onChange={(event) => setColor(event.target.value)} /><input value={color} disabled={saving} onChange={(event) => setColor(event.target.value)} /></div></label>
      {isGauge && <label><span className="field-label">COULEUR DE FOND</span><div className="color-edit"><input type="color" value={fillColor} disabled={saving} onChange={(event) => setFillColor(event.target.value)} /><input value={fillColor} disabled={saving} onChange={(event) => setFillColor(event.target.value)} /></div></label>}
      <div className="element-dimensions">
        <label><span className="field-label">POSITION X</span><input type="number" value={x} disabled={saving || locked} onChange={(event) => setX(Number(event.target.value))} /></label>
        <label><span className="field-label">POSITION Y</span><input type="number" value={y} disabled={saving || locked} onChange={(event) => setY(Number(event.target.value))} /></label>
        <label><span className="field-label">LARGEUR</span><input type="number" min={minimum.width} value={width} disabled={saving || locked} onChange={(event) => setWidth(Number(event.target.value))} /></label>
        <label><span className="field-label">HAUTEUR</span><input type="number" min={minimum.height} value={height} disabled={saving || locked} onChange={(event) => setHeight(Number(event.target.value))} /></label>
      </div>
      <p className="element-resize-tip">{locked ? 'La position de cet élément est verrouillée : déverrouillez-le depuis la barre de sélection pour modifier sa géométrie.' : 'Vous pouvez aussi utiliser les huit poignées directement sur l’élément sélectionné.'}</p>
      {saveError && <p className="element-save-error" role="alert">{saveError}</p>}
    </div>
    <footer className="modal-footer"><button type="button" className="text-button" disabled={saving} onClick={onClose}>Annuler</button><button type="button" className="primary-button" disabled={saving} onClick={save}><Check size={15} />{saving ? 'Enregistrement…' : 'Enregistrer'}</button></footer>
  </ModalShell>;
}
