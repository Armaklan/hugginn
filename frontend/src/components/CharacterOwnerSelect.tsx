import { useState } from 'react';
import type { Character, User } from '../types';

export default function CharacterOwnerSelect({ character, users, loading = false, onAssign }: {
  character: Character;
  users: User[];
  loading?: boolean;
  onAssign: (ownerId: string | null) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const ownerId = character.ownerId || '';
  const currentMissing = Boolean(ownerId && !users.some((user) => user.id === ownerId));
  const assign = async (value: string) => {
    if (saving || value === ownerId) return;
    setSaving(true);
    setError('');
    try { await onAssign(value || null); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Association impossible.'); }
    finally { setSaving(false); }
  };
  return <div className="character-owner-field">
    <label className="field-label" htmlFor={`owner-${character.id}`}>JOUEUR ASSOCIÉ</label>
    <select id={`owner-${character.id}`} className="character-owner-select" aria-label="Joueur associé" value={ownerId} disabled={saving || loading} onChange={(event) => void assign(event.target.value)}>
      <option value="">Non associé</option>
      {currentMissing && <option value={ownerId}>{character.player} (compte actuel)</option>}
      {users.map((user) => <option key={user.id} value={user.id}>{user.displayName} (@{user.login})</option>)}
    </select>
    {loading && <span className="character-owner-hint">Chargement des membres…</span>}
    {saving && <span className="character-owner-hint">Enregistrement…</span>}
    {!loading && !saving && !error && <span className="character-owner-hint">Tous les membres de la campagne, connectés ou non.</span>}
    {error && <p className="dynamic-sheet-error" role="alert">{error}</p>}
  </div>;
}
