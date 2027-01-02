import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from 'react';
import { navigate } from '../router';

interface DocLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: string;
  children: ReactNode;
  /** Ouvre la documentation sans quitter l’écran courant (formulaire, macro…). */
  newTab?: boolean;
}

/** Lien de documentation : navigation SPA en interne, nouvel onglet à la demande. */
export default function DocLink({ to, children, newTab = false, onClick, target, rel, ...props }: DocLinkProps) {
  const internal = to === '/' || to.startsWith('/docs');
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || newTab || !internal || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  };
  return <a
    {...props}
    href={to}
    target={newTab ? '_blank' : target}
    rel={newTab ? 'noopener noreferrer' : rel}
    onClick={follow}
  >{children}</a>;
}
