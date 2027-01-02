import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Globe, Lock, Trash2 } from 'lucide-react';
import { Crepe } from '@milkdown/crepe';
import { collab, collabServiceCtx } from '@milkdown/plugin-collab';
import * as Y from 'yjs';
import { createJournalProvider } from '../journalCollab';
import { authenticatedFileUrl, fileToDataUrl, uploadImageRequest, type NotePayload } from '../api';
import JournalPopoutLink from './JournalPopoutLink';
import '@milkdown/crepe/theme/common/style.css';
import '@milkdown/crepe/theme/frame-dark.css';

/** Délai avant de projeter le markdown de l'éditeur dans la note (aperçu, API). */
const PROJECTION_DEBOUNCE_MS = 1200;

type ConnectionStatus = 'connecting' | 'online' | 'offline';

export interface JournalEditorProps {
  roomId: string;
  noteId: string;
  /** Titre et markdown initiaux : servent à amorcer le document Yjs d'une note
   *  existante (le fragment partagé, s'il est déjà rempli, reste prioritaire). */
  initialTitle: string;
  initialContent: string;
  userName: string;
  /** Couleur de curseur distant, format #rrggbb. */
  userColor: string;
  onBack?: () => void;
  onDelete?: () => void;
  /** Persiste titre + markdown (projection) ; le contenu collaboratif vit dans Yjs. */
  onSaveProjection: (payload: NotePayload) => void;
  onNotify?: (message: string) => void;
  showPopoutLink?: boolean;
  /** Focus + sélection du titre au montage (nouvelle note « Sans titre »). */
  selectTitleOnMount?: boolean;
  /** Visibilité courante du journal, pour le bouton MJ de la barre d'outils. */
  noteVisibility?: 'public' | 'private';
  /** MJ : ouvre le réglage de visibilité (public/privé + joueurs autorisés). */
  onEditVisibility?: () => void;
}

/**
 * Éditeur de journal collaboratif : Crepe (Milkdown) lié à un document Yjs
 * synchronisé par le serveur. Plusieurs personnes peuvent éditer la même note
 * simultanément, curseurs distants compris.
 */
export default function JournalEditor(props: JournalEditorProps) {
  const { roomId, noteId, onBack, onDelete, onNotify, showPopoutLink } = props;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const crepeRef = useRef<Crepe | null>(null);
  const [title, setTitle] = useState(props.initialTitle);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const titleRef = useRef(props.initialTitle);
  const markdownRef = useRef(props.initialContent);
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<number | undefined>(undefined);
  // Les callbacks sont lus via des refs pour ne pas recréer l'éditeur.
  const propsRef = useRef(props);
  propsRef.current = props;

  const flushProjection = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = undefined;
    }
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    let markdown = markdownRef.current;
    try {
      // L'état courant de l'éditeur est plus frais que le dernier event reçu.
      markdown = crepeRef.current?.getMarkdown() ?? markdown;
    } catch { /* éditeur en cours de destruction : on garde le dernier markdown */ }
    const currentTitle = titleRef.current.trim();
    // Une note entièrement vide est refusée par l'API : on ignore la projection.
    if (!currentTitle && !markdown.trim()) return;
    propsRef.current.onSaveProjection({ id: propsRef.current.noteId, title: currentTitle, content: markdown });
  }, []);

  const scheduleProjection = useCallback(() => {
    dirtyRef.current = true;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(flushProjection, PROJECTION_DEBOUNCE_MS);
  }, [flushProjection]);

  const handleTitleChange = useCallback((value: string) => {
    setTitle(value);
    titleRef.current = value;
    scheduleProjection();
  }, [scheduleProjection]);

  useEffect(() => {
    if (!propsRef.current.selectTitleOnMount) return;
    const input = titleInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  useEffect(() => {
    const { initialContent, userName, userColor } = propsRef.current;
    const doc = new Y.Doc();
    const provider = createJournalProvider(roomId, noteId, doc);
    provider.awareness.setLocalStateField('user', { name: userName, color: userColor });

    let disposed = false;
    let collabReady = false;
    let collabConnected = false;
    let initializationFailed = false;

    const initializeCollab = () => {
      // Un provider en attente du serveur n'a pas encore synced : ne surtout
      // pas lier Crepe ni appliquer le template dans cet état.
      if (disposed || collabConnected || initializationFailed || !collabReady || !provider.synced || !crepeRef.current) return;
      const crepe = crepeRef.current;
      try {
        crepe.editor.action((ctx) => {
          const service = ctx.get(collabServiceCtx);
          service.bindDoc(doc).setAwareness(provider.awareness);
          const meta = doc.getMap('hugginn');
          // Contenu et marqueur forment un seul update Yjs. Le serveur ne
          // libère les autres clients qu'après ce commit, même si le Markdown
          // est vide ; un document déjà rempli n'est jamais écrasé.
          doc.transact(() => {
            if (meta.get('markdownInitialized') !== true) {
              service.applyTemplate(initialContent);
              meta.set('markdownInitialized', true);
            }
          });
          service.connect();
        });
        collabConnected = true;
      } catch (error) {
        initializationFailed = true;
        propsRef.current.onNotify?.(`Impossible d'initialiser le journal : ${error instanceof Error ? error.message : 'erreur inconnue'}`);
        provider.destroy();
      }
    };

    const onStatus = ({ status: next }: { status: 'connected' | 'disconnected' | 'connecting' }) => {
      if (disposed) return;
      setStatus(next === 'connected' ? 'online' : next === 'disconnected' ? 'offline' : 'connecting');
    };
    const onSync = (synced: boolean) => {
      if (synced) initializeCollab();
    };
    const onClosed = () => {
      if (!disposed) setStatus('offline');
    };
    provider.on('status', onStatus);
    provider.on('sync', onSync);
    provider.on('closed', onClosed);
    // Dernière projection avant fermeture de l'onglet / de la fenêtre détachée
    // (fetch keepalive côté popout ; le contenu Yjs est déjà chez le serveur).
    const onBeforeUnload = () => flushProjection();
    window.addEventListener('beforeunload', onBeforeUnload);

    const setup = async () => {
      const crepe = new Crepe({
        root: rootRef.current,
        defaultValue: '',
        theme: 'frame-dark',
        features: {
          [Crepe.Feature.AI]: false,
          [Crepe.Feature.Latex]: false,
          [Crepe.Feature.Mermaid]: false,
          [Crepe.Feature.TopBar]: false,
          [Crepe.Feature.Frontmatter]: false,
          [Crepe.Feature.Mdx]: false,
        },
        featureConfigs: {
          [Crepe.Feature.ImageBlock]: {
            // Le Markdown conserve l'URL standard sans jeton ; seul le DOM
            // reçoit l'URL authentifiée nécessaire à la balise <img>.
            proxyDomURL: authenticatedFileUrl,
            // Les images collées/déposées dans un journal suivent aussi le
            // stockage disque, plutôt qu'une URL blob éphémère.
            onUpload: async (file: File) => {
              const dataUrl = await fileToDataUrl(file);
              const upload = await uploadImageRequest(propsRef.current.roomId, { name: file.name, dataUrl });
              return upload.url;
            },
          },
        },
      });
      crepeRef.current = crepe;
      crepe.editor.use(collab);
      crepe.on((listener) => {
        listener.markdownUpdated((_ctx, markdown) => {
          if (disposed) return;
          markdownRef.current = markdown;
          scheduleProjection();
        });
      });
      try {
        await crepe.create();
      } catch (error) {
        if (!disposed) propsRef.current.onNotify?.(`Impossible d'ouvrir l'éditeur : ${error instanceof Error ? error.message : 'erreur inconnue'}`);
        provider.destroy();
        return;
      }
      if (disposed) {
        await crepe.destroy().catch(() => undefined);
        return;
      }
      // create() a terminé le bind du contexte Milkdown ; le provider a pu
      // synchroniser pendant cette création, d'où cet appel explicite.
      collabReady = true;
      initializeCollab();
    };
    void setup();

    return () => {
      disposed = true;
      provider.off('status', onStatus);
      provider.off('sync', onSync);
      provider.off('closed', onClosed);
      window.removeEventListener('beforeunload', onBeforeUnload);
      flushProjection();
      provider.destroy();
      doc.destroy();
      const crepe = crepeRef.current;
      crepeRef.current = null;
      if (crepe) void crepe.destroy().catch(() => undefined);
    };
  }, [roomId, noteId, flushProjection, scheduleProjection]);

  const handleDelete = () => {
    if (!onDelete) return;
    if (window.confirm(`Supprimer « ${titleRef.current.trim() || 'Sans titre'} » ?`)) onDelete();
  };

  return (
    <div className="note-editor journal-editor">
      <div className="journal-editor-toolbar">
        {onBack
          ? <button className="note-editor-back" onClick={onBack}><ArrowLeft size={13} />Toutes les notes</button>
          : <span />}
        {props.onEditVisibility && <button type="button"
          className="icon-button tiny journal-visibility-button"
          title={props.noteVisibility === 'private' ? 'Journal privé : modifier les accès' : 'Journal public : modifier la visibilité'}
          aria-label="Visibilité du journal"
          onClick={props.onEditVisibility}>
          {props.noteVisibility === 'private' ? <Lock size={13} /> : <Globe size={13} />}
        </button>}
        {showPopoutLink && <JournalPopoutLink roomId={roomId} noteId={noteId} onOpenError={() => onNotify?.('Le navigateur a bloqué la fenêtre détachée.')} />}
      </div>
      <input
        ref={titleInputRef}
        className="note-editor-title"
        value={title}
        onChange={(event) => handleTitleChange(event.target.value)}
        placeholder="Titre de la note…"
        aria-label="Titre de la note"
        maxLength={120}
      />
      <div ref={rootRef} className="journal-editor-root" />
      <div className="note-editor-footer">
        {onDelete
          ? <button className="icon-button tiny note-delete" title="Supprimer la note" onClick={handleDelete}><Trash2 size={14} /></button>
          : <span />}
      </div>
    </div>
  );
}
