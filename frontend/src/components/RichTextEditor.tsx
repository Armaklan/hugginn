import { useEffect, useRef, useState } from 'react';
import { Crepe } from '@milkdown/crepe';
import { listenerConfigCtx } from '@milkdown/plugin-listener';
import { authenticatedFileUrl } from '../api';
import '@milkdown/crepe/theme/common/style.css';
import '@milkdown/crepe/theme/frame-dark.css';

export interface RichTextEditorProps {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  maxLength?: number;
  placeholder?: string;
}

/** Éditeur Markdown Crepe non collaboratif, avec le même thème que le journal. */
export default function RichTextEditor(props: RichTextEditorProps) {
  const { id, label, value, onChange, readOnly = false, maxLength, placeholder } = props;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const crepeRef = useRef<Crepe | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const markdownRef = useRef(value);
  const applyingValueRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let disposed = false;
    const initialValue = propsRef.current.value;
    const crepe = new Crepe({
      root: rootRef.current,
      defaultValue: initialValue,
      ariaLabel: propsRef.current.label,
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
        [Crepe.Feature.Placeholder]: { text: propsRef.current.placeholder || '', mode: 'doc' },
        [Crepe.Feature.ImageBlock]: { proxyDomURL: authenticatedFileUrl },
      },
    });
    crepeRef.current = crepe;
    // Pas de debounce Milkdown : le brouillon doit être à jour avant un repli ou un enregistrement.
    crepe.editor.config((ctx) => { ctx.set(listenerConfigCtx, { debounce: 0 }); });
    crepe.on((listener) => {
      listener.markdownUpdated((_ctx, markdown) => {
        if (disposed) return;
        markdownRef.current = markdown;
        if (applyingValueRef.current || propsRef.current.readOnly) return;
        const limit = propsRef.current.maxLength;
        const next = limit === undefined ? markdown : markdown.slice(0, limit);
        if (next !== markdown) {
          applyingValueRef.current = true;
          try {
            crepe.setMarkdown(next);
            markdownRef.current = next;
          } finally {
            applyingValueRef.current = false;
          }
        }
        if (next !== propsRef.current.value) propsRef.current.onChange(next);
      });
    });

    const setup = async () => {
      try {
        await crepe.create();
        if (disposed) {
          await crepe.destroy().catch(() => undefined);
          return;
        }
        crepe.setReadonly(propsRef.current.readOnly === true);
        markdownRef.current = initialValue;
        setLoading(false);
      } catch {
        if (disposed) return;
        crepeRef.current = null;
        await crepe.destroy().catch(() => undefined);
        setLoading(false);
        setFailed(true);
      }
    };
    void setup();

    return () => {
      disposed = true;
      if (crepeRef.current === crepe) crepeRef.current = null;
      void crepe.destroy().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (loading || failed) return;
    const crepe = crepeRef.current;
    if (!crepe || value === markdownRef.current) return;
    applyingValueRef.current = true;
    try {
      crepe.setMarkdown(value);
      markdownRef.current = value;
    } finally {
      applyingValueRef.current = false;
    }
  }, [value, loading, failed]);

  useEffect(() => {
    if (loading || failed) return;
    crepeRef.current?.setReadonly(readOnly);
  }, [readOnly, loading, failed]);

  if (failed) {
    return <div className="rich-text-field rich-text-field-fallback">
      <textarea id={id} aria-label={label} disabled={readOnly} value={value} rows={4}
        maxLength={maxLength} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
      <small role="alert">Éditeur riche indisponible : mode texte utilisé.</small>
    </div>;
  }

  return <div className={`rich-text-field${readOnly ? ' rich-text-field-readonly' : ''}`}>
    {loading && <div className="rich-text-loading" role="status">Chargement de l’éditeur…</div>}
    <div ref={rootRef} id={id} className="journal-editor-root rich-text-root" aria-busy={loading} />
  </div>;
}
