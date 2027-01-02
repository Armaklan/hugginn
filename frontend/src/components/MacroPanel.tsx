import { useEffect, useState } from 'react';
import { Loader2, Pencil, Play, Plus, Save, Trash2, X } from 'lucide-react';
import { exampleMacros, loadMacros, newMacroId, saveMacros, type MacroDefinition } from '../macroStorage';
import DocLink from './DocLink';

interface MacroPanelProps {
  userId: string;
  /** Exécute la macro dans la partie ; résout quand l'exécution est terminée. */
  onRun: (macro: MacroDefinition) => Promise<void>;
  onNotify?: (message: string) => void;
}

interface EditorState {
  /** null = création, sinon identifiant de la macro modifiée. */
  id: string | null;
  name: string;
  description: string;
  code: string;
}

const DEFAULT_CODE = [
  '// Corps d\'une fonction async recevant `api` (voir le guide des macros).',
  '// Exemple :',
  '// const cibles = await api.selectCharacters({ title: \'Cibles\' });',
  '// for (const c of cibles) await api.addResource(c.id, \'fabula\', 1);',
  '// return cibles.length + \' personnage(s) modifié(s).\';',
  '',
].join('\n');

const localStore = (): Storage | null => (typeof localStorage === 'undefined' ? null : localStorage);

/** Panel Macro (MJ) : liste des macros JavaScript locales, éditeur et exécution. */
export default function MacroPanel({ userId, onRun, onNotify }: MacroPanelProps) {
  const [macros, setMacros] = useState<MacroDefinition[]>(() => {
    const store = localStore();
    // Premier lancement (aucune sauvegarde) : on sème les macros d'exemple.
    return store ? loadMacros(store, userId) ?? exampleMacros() : exampleMacros();
  });
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);

  useEffect(() => {
    const store = localStore();
    if (store) saveMacros(store, userId, macros);
  }, [macros, userId]);

  const saveEditor = () => {
    if (!editor) return;
    const name = editor.name.trim();
    if (!name) { onNotify?.('Donnez un nom à la macro.'); return; }
    if (!editor.code.trim()) { onNotify?.('Le code de la macro est vide.'); return; }
    const now = new Date().toISOString();
    const description = editor.description.trim();
    if (editor.id) {
      setMacros((current) => current.map((macro) => macro.id === editor.id ? { ...macro, name, description, code: editor.code, updatedAt: now } : macro));
    } else {
      setMacros((current) => [...current, { id: newMacroId(), name, description, code: editor.code, createdAt: now, updatedAt: now }]);
    }
    setEditor(null);
  };

  const deleteMacro = (macro: MacroDefinition) => {
    if (!window.confirm(`Supprimer la macro « ${macro.name} » ?`)) return;
    setMacros((current) => current.filter((entry) => entry.id !== macro.id));
  };

  const restoreExamples = () => {
    setMacros((current) => {
      const existing = new Set(current.map((macro) => macro.id));
      return [...current, ...exampleMacros().filter((macro) => !existing.has(macro.id))];
    });
  };

  const run = async (macro: MacroDefinition) => {
    if (runningId) return;
    setRunningId(macro.id);
    try {
      await onRun(macro);
    } finally {
      setRunningId(null);
    }
  };

  if (editor) {
    return <div className="right-panel-scroll macro-panel">
      <section className="panel-section">
        <div className="panel-heading">
          <span>{editor.id ? 'MODIFIER LA MACRO' : 'NOUVELLE MACRO'}</span>
          <button className="icon-button tiny" title="Fermer l’éditeur" aria-label="Fermer l’éditeur" onClick={() => setEditor(null)}><X size={14} /></button>
        </div>
        <div className="macro-editor">
          <label className="field-label" htmlFor="macro-editor-name">NOM</label>
          <input id="macro-editor-name" className="macro-editor-input" value={editor.name} placeholder="Ma macro" onChange={(event) => setEditor({ ...editor, name: event.target.value })} />
          <label className="field-label" htmlFor="macro-editor-description">DESCRIPTION (OPTIONNEL)</label>
          <input id="macro-editor-description" className="macro-editor-input" value={editor.description} placeholder="Ce que fait la macro…" onChange={(event) => setEditor({ ...editor, description: event.target.value })} />
          <label className="field-label" htmlFor="macro-editor-code">CODE JAVASCRIPT — CORPS D’UNE FONCTION ASYNC (api)</label>
          <textarea id="macro-editor-code" className="macro-editor-code" value={editor.code} rows={14} spellCheck={false} onChange={(event) => setEditor({ ...editor, code: event.target.value })} />
          <p className="macro-hint">L’objet <code>api</code> est documenté dans <DocLink to="/docs/macros" newTab>le guide des macros</DocLink>. Une chaîne retournée s’affiche en notification. Annuler une modale de saisie interrompt la macro.</p>
          <div className="macro-editor-actions">
            <button type="button" className="secondary-button" onClick={() => setEditor(null)}><X size={14} />Annuler</button>
            <button type="button" className="primary-button" onClick={saveEditor}><Save size={14} />Enregistrer</button>
          </div>
        </div>
      </section>
    </div>;
  }

  return <div className="right-panel-scroll macro-panel">
    <section className="panel-section">
      <div className="panel-heading">
        <span>MACROS <b>{macros.length}</b></span>
        <button className="icon-button tiny" title="Nouvelle macro" aria-label="Nouvelle macro" onClick={() => setEditor({ id: null, name: '', description: '', code: DEFAULT_CODE })}><Plus size={14} /></button>
      </div>
      <p className="macro-hint">Scripts JavaScript exécutés dans la partie avec vos droits MJ. API documentée dans <DocLink to="/docs/macros" newTab>le guide des macros</DocLink>.</p>
      <div className="macro-list">
        {macros.map((macro) => <div key={macro.id} className="macro-row">
          <div className="macro-row-main">
            <strong>{macro.name}</strong>
            {macro.description && <span>{macro.description}</span>}
          </div>
          <div className="macro-row-actions">
            <button type="button" className="icon-button tiny" title={`Exécuter « ${macro.name} »`} aria-label={`Exécuter ${macro.name}`} disabled={runningId !== null} onClick={() => void run(macro)}>
              {runningId === macro.id ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
            </button>
            <button type="button" className="icon-button tiny" title={`Modifier « ${macro.name} »`} aria-label={`Modifier ${macro.name}`} disabled={runningId !== null} onClick={() => setEditor({ id: macro.id, name: macro.name, description: macro.description, code: macro.code })}>
              <Pencil size={14} />
            </button>
            <button type="button" className="icon-button tiny" title={`Supprimer « ${macro.name} »`} aria-label={`Supprimer ${macro.name}`} disabled={runningId !== null} onClick={() => deleteMacro(macro)}>
              <Trash2 size={14} />
            </button>
          </div>
        </div>)}
        {macros.length === 0 && <div className="macro-empty">
          <p className="empty-copy">Aucune macro pour le moment.</p>
          <button type="button" className="secondary-button" onClick={restoreExamples}>Ajouter les macros d’exemple</button>
        </div>}
      </div>
    </section>
  </div>;
}
