import { useEffect, useRef, useState } from 'react';
import { Dices, MessageSquare, X } from 'lucide-react';
import type { SnackbarMessage } from '../types';
import RollResult from './RollResult';

interface QuickChatBarProps {
  /** Snackbars à afficher au-dessus du champ de saisie. */
  snackbars: SnackbarMessage[];
  onDismissSnackbar: (id: number) => void;
  /** Soumet le texte brut ; l'appelant interprète /r, /roll, /m, /msg. */
  onSubmit: (text: string) => void;
}

/**
 * Saisie rapide flottante en bas à droite du tableau, visible quand le panel
 * Chat est fermé. Les snackbars (jets de dés et messages reçus panel fermé)
 * s'empilent au-dessus du champ, dans la même largeur.
 */
export default function QuickChatBar({ snackbars, onDismissSnackbar, onSubmit }: QuickChatBarProps) {
  const [text, setText] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-redimensionnement : le champ grandit avec le contenu (3 lignes mini,
  // plafonné par le max-height CSS) et retrouve sa hauteur initiale après envoi.
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = textarea.scrollHeight + 'px';
  }, [text]);

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
    setText('');
  };

  return <div className="quick-chat-bar">
    {snackbars.length > 0 && <div className="quick-chat-snackbars">
      {snackbars.map((snackbar) => <div key={snackbar.id} className={'quick-chat-snackbar quick-chat-snackbar-' + snackbar.kind}>
        <span className="quick-chat-snackbar-icon" aria-hidden="true">
          {snackbar.kind === 'roll' ? <Dices size={13} /> : <MessageSquare size={13} />}
        </span>
        {snackbar.avatar && <img src={snackbar.avatar} alt="" className="quick-chat-snackbar-avatar" />}
        {snackbar.roll ? (
          // Jet : même présentation que le « dernier jet » du panel Dés —
          // résultat en gros à gauche, formule, détail et badges de critique.
          <RollResult roll={snackbar.roll} header={<strong style={snackbar.color ? { color: snackbar.color } : undefined}>{snackbar.author}</strong>} />
        ) : (
          <span className="quick-chat-snackbar-copy">
            <strong style={snackbar.color ? { color: snackbar.color } : undefined}>{snackbar.author}</strong>
            <span>{snackbar.text}</span>
          </span>
        )}
        <button type="button" onClick={() => onDismissSnackbar(snackbar.id)} aria-label="Masquer"><X size={12} /></button>
      </div>)}
    </div>}
    <div className="quick-chat-composer">
      <textarea
        ref={textareaRef}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit(); }
        }}
        placeholder="Message ou /r 1d20… (Entrée pour envoyer)"
        aria-label="Message rapide ou jet de dés"
        rows={3}
      />
    </div>
  </div>;
}
