/**
 * Marque de l'application : le corbeau de Huginn. Sert directement
 * `public/favicon.svg` — source unique, donc l'icône de l'onglet et la marque
 * affichée dans les pages restent toujours identiques (toute retouche de la
 * favicon se répercute ici automatiquement).
 */
export default function RavenMark({ size = 40, className }: { size?: number; className?: string }) {
  return <img src="/favicon.svg" width={size} height={size} className={className} alt="" />;
}
