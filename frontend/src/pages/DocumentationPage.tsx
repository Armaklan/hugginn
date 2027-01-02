import { BookOpen, ChevronRight, FileText, Home } from 'lucide-react';
import { lazy, Suspense, type MouseEvent as ReactMouseEvent } from 'react';
import { navigate } from '../router';
import {
  DOCUMENTATION_GUIDES,
  documentationPath,
  getDocumentationGuide,
  rewriteDocumentationLinks,
} from '../documentation';
import { documentationContent } from '../documentationContent';
import DocLink from '../components/DocLink';
import RavenMark from '../components/RavenMark';

const RichTextEditor = lazy(() => import('../components/RichTextEditor'));

interface DocumentationPageProps {
  /** null pour l’index /docs, sinon le segment du guide demandé. */
  slug: string | null;
}

/** Documentation publique embarquée dans l’application, sans dupliquer les sources Markdown. */
export default function DocumentationPage({ slug }: DocumentationPageProps) {
  const guide = getDocumentationGuide(slug);
  const index = slug === null;
  const content = guide ? rewriteDocumentationLinks(documentationContent[guide.slug]) : '';

  const followMarkdownLink = (event: ReactMouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as HTMLElement).closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (href.startsWith('/docs')) {
      event.preventDefault();
      navigate(href);
    } else if (href.startsWith('/api/') || /^https?:\/\//.test(href)) {
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
    }
  };

  return <div className="documentation-page">
    <header className="documentation-header">
      <DocLink to="/" className="documentation-brand" aria-label="Retour à Hugginn">
        <RavenMark size={30} />
        <span>HUGGINN</span>
      </DocLink>
      <span className="documentation-header-label"><BookOpen size={16} />Documentation</span>
      <DocLink to="/" className="documentation-home-link"><Home size={15} />Accueil</DocLink>
    </header>
    <div className="documentation-layout">
      <aside className="documentation-sidebar">
        <p className="documentation-eyebrow">GUIDES</p>
        <nav aria-label="Guides de documentation">
          <DocLink to="/docs" className={index ? 'documentation-nav-link active' : 'documentation-nav-link'} aria-current={index ? 'page' : undefined}>
            <BookOpen size={15} /><span>Vue d’ensemble</span>
          </DocLink>
          {DOCUMENTATION_GUIDES.map((entry) => <DocLink
            key={entry.slug}
            to={documentationPath(entry.slug)}
            className={guide?.slug === entry.slug ? 'documentation-nav-link active' : 'documentation-nav-link'}
            aria-current={guide?.slug === entry.slug ? 'page' : undefined}
          >
            <FileText size={15} /><span>{entry.title}</span>
          </DocLink>)}
        </nav>
        <div className="documentation-sidebar-note">
          <p>Les guides sont aussi disponibles sans compte.</p>
          <DocLink to="/api/openapi.json" newTab>Spécification OpenAPI</DocLink>
        </div>
      </aside>
      <main className="documentation-main">
        {index && <section className="documentation-index">
          <p className="documentation-eyebrow">RESSOURCES HUGGINN</p>
          <h1>Documentation</h1>
          <p className="documentation-intro">Comprendre la table, préparer une campagne et connecter vos propres outils. Ces guides sont accessibles directement dans l’application, avec ou sans session.</p>
          <div className="documentation-card-grid">
            {DOCUMENTATION_GUIDES.map((entry) => <DocLink key={entry.slug} to={documentationPath(entry.slug)} className="documentation-card">
              <FileText size={22} />
              <span><strong>{entry.title}</strong><small>{entry.description}</small></span>
              <ChevronRight size={17} />
            </DocLink>)}
          </div>
          <div className="documentation-index-footer">
            <BookOpen size={17} />
            <p>Pour les développeurs, la <DocLink to="/api/openapi.json" newTab>spécification OpenAPI</DocLink> décrit les routes publiques et les réponses attendues.</p>
          </div>
        </section>}
        {guide && <article className="documentation-guide" key={guide.slug}>
          <div className="documentation-guide-toolbar">
            <span><FileText size={14} />{guide.title}</span>
            <DocLink to={documentationPath(guide.slug)} newTab>Ouvrir dans un nouvel onglet</DocLink>
          </div>
          <div className="documentation-markdown" onClickCapture={followMarkdownLink}>
            <Suspense fallback={<div className="rich-text-loading" role="status">Chargement du guide…</div>}>
              <RichTextEditor
                id={`documentation-${guide.slug}`}
                label={guide.title}
                value={content}
                onChange={() => undefined}
                readOnly
              />
            </Suspense>
          </div>
        </article>}
        {!index && !guide && <section className="documentation-not-found">
          <FileText size={32} />
          <h1>Documentation introuvable</h1>
          <p>Ce guide n’existe pas ou a été déplacé.</p>
          <DocLink to="/docs" className="primary-button">Retour à la documentation</DocLink>
        </section>}
      </main>
    </div>
  </div>;
}
