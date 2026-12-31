import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

export function ModalShell({ title, titleContent, eyebrow, children, onClose, wide = false, headerActions }: { title: string; titleContent?: ReactNode; eyebrow?: string; children: ReactNode; onClose: () => void; wide?: boolean; headerActions?: ReactNode }) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
      <header className="modal-header"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}{titleContent ?? <h2>{title}</h2>}</div><div className="modal-header-actions">{headerActions}<button className="icon-button" onClick={onClose} aria-label="Fermer"><X size={19} /></button></div></header>
      {children}
    </section>
  </div>;
}
