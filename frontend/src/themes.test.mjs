import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const result = await build({
  entryPoints: [path.join(here, 'themes.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const source = Buffer.from(result.outputFiles[0].text).toString('base64');
const {
  COLOR_VARS, DEFAULT_THEME, THEMES, STANDARD_BASES, THEME_IDS, THEME_BASE_KEYS, THEME_BASE_FIELDS,
  applyTheme, cachedTheme, cachedThemeCustom, customFromDraft, derivePalette, effectiveBases, fullHex,
  lighten, darken, mixHex, paletteForTheme, themeDefinition, themeFontsUrl, themeSwatch,
} = await import(`data:text/javascript;base64,${source}`);

const hexChannels = (hex) => {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};

/** Luminosité relative WCAG et ratio de contraste entre deux couleurs. */
function relativeLuminance(hex) {
  const [r, g, b] = hexChannels(hex).map((x) => x / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrastRatio(a, b) {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

/** Compose une couleur (hex 6 ou 8 chiffres, alpha optionnel) sur un fond,
 *  en srgb comme le navigateur, et retourne le hex opaque résultant. */
function compositeOver(fg, bg) {
  let h = fg.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const alpha = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  const f = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const b = hexChannels(bg);
  return '#' + [0, 1, 2].map((i) => Math.round(f[i] * alpha + b[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('');
}

test('mixHex, lighten et darken mélangent correctement les canaux', () => {
  assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(mixHex('#ff0000', '#0000ff', 0), '#ff0000');
  assert.equal(mixHex('#ff0000', '#0000ff', 1), '#0000ff');
  assert.equal(mixHex('#102030', '#ffffff', 2), '#ffffff', 'le ratio est borné à 1');
  assert.equal(lighten('#000000', 0.5), '#808080');
  assert.equal(darken('#ffffff', 0.5), '#808080');
  assert.equal(darken('#9b7ed9', 0), '#9b7ed9');
});

test('les cinq thèmes sont définis, cohérents avec les identifiants partagés', () => {
  assert.deepEqual(THEME_IDS, ['standard', 'fantasy', 'scifi', 'cyberpunk', 'belle-epoque']);
  assert.deepEqual(THEMES.map((t) => t.id), THEME_IDS);
  assert.equal(DEFAULT_THEME, 'standard');
  for (const theme of THEMES) {
    assert.ok(theme.label.length > 0, `label manquant pour ${theme.id}`);
    assert.ok(theme.description.length > 0, `description manquante pour ${theme.id}`);
    assert.ok(theme.fontBody.length > 0 && theme.fontDisplay.length > 0);
    assert.equal(themeDefinition(theme.id).id, theme.id);
  }
  assert.equal(themeDefinition('inconnu').id, 'standard', 'repli sur le thème standard');
});

test('derivePalette produit toutes les variables couleur en hex valide', () => {
  const palette = derivePalette(STANDARD_BASES);
  assert.deepEqual(Object.keys(palette).sort(), [...COLOR_VARS].sort());
  for (const [name, value] of Object.entries(palette)) {
    assert.match(value, /^#[0-9a-f]{6}([0-9a-f]{2})?$/, `${name} = ${value} n'est pas un hex valide`);
  }
});

test('la recette dérivée des bases standard reste proche de la palette CSS historique', () => {
  // Lit les définitions :root de base.css et compare canal par canal.
  const baseCss = fs.readFileSync(path.join(here, 'styles', 'base.css'), 'utf8');
  const rootLine = baseCss.slice(0, baseCss.indexOf('\n'));
  const cssVars = {};
  for (const m of rootLine.matchAll(/--([\w-]+):(#[0-9a-f]{3,8})(?![0-9a-f])/g)) cssVars['--' + m[1]] = m[2];
  const derived = derivePalette(STANDARD_BASES);
  for (const name of COLOR_VARS) {
    assert.ok(cssVars[name], `${name} n'est pas défini dans :root de base.css`);
    const [r1, g1, b1] = hexChannels(cssVars[name]);
    const [r2, g2, b2] = hexChannels(derived[name]);
    const delta = Math.max(Math.abs(r1 - r2), Math.abs(g1 - g2), Math.abs(b1 - b2));
    assert.ok(delta <= 20, `${name} : écart ${delta} entre CSS (${cssVars[name]}) et recette (${derived[name]})`);
  }
});

test('toutes les variables utilisées par les CSS sont définies dans :root et pilotées par les thèmes', () => {
  const stylesDir = path.join(here, 'styles');
  const allCss = fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css'))
    .map((f) => fs.readFileSync(path.join(stylesDir, f), 'utf8')).join('\n');
  const baseCss = fs.readFileSync(path.join(stylesDir, 'base.css'), 'utf8');
  const rootLine = baseCss.slice(0, baseCss.indexOf('\n'));
  const defined = new Set([...rootLine.matchAll(/--([\w-]+):/g)].map((m) => '--' + m[1]));
  // Variables locales aux composants (définies hors :root).
  for (const m of allCss.matchAll(/(?<![\w-])--([\w-]+)\s*:/g)) defined.add('--' + m[1]);
  const used = new Set([...allCss.matchAll(/var\(--([\w-]+)/g)].map((m) => '--' + m[1]));
  for (const name of used) {
    assert.ok(defined.has(name), `${name} est utilisée mais jamais définie`);
  }
  // Chaque variable couleur pilotée par les thèmes doit exister dans le CSS.
  for (const name of COLOR_VARS) {
    assert.ok(defined.has(name), `${name} (thèmes) absente du CSS`);
  }
});

test('paletteForTheme : null pour le standard, palette complète sinon', () => {
  assert.equal(paletteForTheme('standard'), null);
  for (const id of ['fantasy', 'scifi', 'cyberpunk', 'belle-epoque']) {
    const palette = paletteForTheme(id);
    assert.ok(palette, `palette manquante pour ${id}`);
    assert.deepEqual(Object.keys(palette).sort(), [...COLOR_VARS].sort());
    // Les thèmes non standard doivent réellement différer du standard.
    assert.notEqual(palette['--accent'], derivePalette(STANDARD_BASES)['--accent']);
    assert.notEqual(palette['--bg'], STANDARD_BASES.bg);
  }
});

test('themeFontsUrl : pas de police dédiée pour le standard, URL css2 sinon', () => {
  assert.equal(themeFontsUrl(themeDefinition('standard')), null);
  const url = themeFontsUrl(themeDefinition('fantasy'));
  assert.match(url, /^https:\/\/fonts\.googleapis\.com\/css2\?family=/);
  assert.match(url, /Cinzel/);
  assert.match(url, /display=swap$/);
  for (const theme of THEMES) {
    if (theme.id === 'standard') continue;
    assert.ok(theme.fonts.length > 0, `polices manquantes pour ${theme.id}`);
    assert.ok(themeFontsUrl(theme).includes('family=' + theme.fonts[0]));
  }
});

test('themeSwatch expose des couleurs valides pour chaque carte du sélecteur', () => {
  for (const theme of THEMES) {
    const swatch = themeSwatch(theme.id);
    for (const key of ['bg', 'panel', 'accent', 'text']) {
      assert.match(swatch[key], /^#[0-9a-f]{6}$/, `${theme.id}.${key} invalide`);
    }
  }
});

test('le mode light inverse les rampes : texte foncé sur fond clair', () => {
  const fantasy = themeDefinition('fantasy');
  assert.equal(fantasy.mode, 'light');
  const palette = derivePalette(fantasy.bases, 'light');
  assert.deepEqual(Object.keys(palette).sort(), [...COLOR_VARS].sort());
  // Sur un thème clair, le texte est plus sombre que le fond (l'inverse du dark).
  assert.ok(relativeLuminance(palette['--text']) < relativeLuminance(palette['--bg']));
  assert.ok(relativeLuminance(palette['--text']) < relativeLuminance(palette['--panel']));
  // Les surfaces « elevated » sont plus claires que le panel, pas plus sombres.
  assert.ok(relativeLuminance(palette['--surface-card']) > relativeLuminance(palette['--panel']));
  assert.ok(relativeLuminance(palette['--surface-float']) > relativeLuminance(palette['--panel']));
  // Le texte sur teinte translucide devient foncé (lisible sur fond clair).
  assert.equal(palette['--on-tint'], palette['--text']);
  // Les autres thèmes restent en mode dark par défaut.
  for (const theme of THEMES) {
    if (theme.id === 'fantasy') continue;
    assert.notEqual(theme.mode, 'light', `${theme.id} ne doit pas être en mode light`);
  }
});

test('chaque thème garantit des contrastes lisibles (WCAG) sur les paires clés', () => {
  // Paires [variable de texte, variable de fond, ratio minimum] — calibrées sur
  // les ratios déjà atteints par le thème standard historique.
  const pairs = [
    ['--text', '--bg', 7], ['--text-body', '--panel', 5], ['--text-copy', '--panel', 4],
    ['--text-chat', '--panel', 4], ['--text-faint', '--panel', 3.5], ['--text-label', '--panel', 3],
    ['--text-icon', '--bg-sidebar', 3], ['--text-ghost', '--panel', 1.5],
    ['--accent', '--panel', 3], ['--accent-bright', '--panel', 3],
    ['--on-accent', '--accent-deep', 4.5], ['--on-accent-2', '--accent-deep', 4.5],
    ['--gold-bright', '--panel', 3], ['--green', '--panel', 3], ['--danger', '--panel', 3],
    ['--danger-text', '--panel', 3], ['--line-strong', '--panel', 1.3], ['--text', '--surface-field', 7],
  ];
  // Palette du standard lue depuis le CSS (valeurs exactes), les autres dérivées.
  const baseCss = fs.readFileSync(path.join(here, 'styles', 'base.css'), 'utf8');
  const rootLine = baseCss.slice(0, baseCss.indexOf('\n'));
  const standardCss = {};
  for (const m of rootLine.matchAll(/--([\w-]+):(#[0-9a-f]{3,8})(?![0-9a-f])/g)) standardCss['--' + m[1]] = m[2];
  for (const theme of THEMES) {
    const palette = theme.id === 'standard' ? standardCss : paletteForTheme(theme.id);
    for (const [text, bg, min] of pairs) {
      const ratio = contrastRatio(palette[text], palette[bg]);
      assert.ok(ratio >= min, `${theme.id} : ${text} sur ${bg} = ${ratio.toFixed(2)} < ${min}`);
    }
  }
});

// --- applyTheme sur un document simulé ---------------------------------------

class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.attributes = new Map();
    this.id = '';
    this.rel = '';
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  remove() { this.removed = true; }
}

function fakeDom() {
  const props = new Map();
  const attrs = new Map();
  const links = new Map();
  const documentElement = {
    style: {
      setProperty: (name, value) => props.set(name, value),
      removeProperty: (name) => props.delete(name),
    },
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: (name) => attrs.delete(name),
  };
  const document = {
    documentElement,
    head: { appendChild: (el) => links.set(el.id, el) },
    getElementById: (id) => links.get(id) ?? null,
    createElement: (tag) => new FakeElement(tag),
    querySelector: () => null,
  };
  const storage = new Map();
  return {
    document, props, attrs, links,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
  };
}

test('la grille du board reste visible sur le fond de chaque thème', () => {
  const baseCss = fs.readFileSync(path.join(here, 'styles', 'base.css'), 'utf8');
  const rootLine = baseCss.slice(0, baseCss.indexOf('\n'));
  const standardCss = {};
  for (const m of rootLine.matchAll(/--([\w-]+):(#[0-9a-f]{3,8})(?![0-9a-f])/g)) standardCss['--' + m[1]] = m[2];
  for (const theme of THEMES) {
    const palette = theme.id === 'standard' ? standardCss : paletteForTheme(theme.id);
    const rendered = compositeOver(palette['--grid-line'], palette['--bg-board']);
    const ratio = contrastRatio(rendered, palette['--bg-board']);
    // Le standard historique est très subtil (≈1.07) ; un thème clair doit
    // faire nettement mieux, sinon la grille y est illisible.
    const min = theme.mode === 'light' ? 1.2 : 1.05;
    assert.ok(ratio >= min, `${theme.id} : grille sur fond = ${ratio.toFixed(3)} < ${min}`);
  }
});

test('applyTheme pose les variables en ligne, les polices et le cache, puis les retire au standard', () => {
  const dom = fakeDom();
  globalThis.document = dom.document;
  globalThis.localStorage = dom.localStorage;
  try {
    applyTheme('fantasy');
    assert.equal(dom.attrs.get('data-theme'), 'fantasy');
    assert.equal(dom.props.get('--accent'), derivePalette(themeDefinition('fantasy').bases)['--accent']);
    assert.equal(dom.props.get('--font-display'), themeDefinition('fantasy').fontDisplay);
    assert.ok(dom.links.get('hugginn-theme-fonts'), 'lien Google Fonts injecté');
    assert.match(dom.links.get('hugginn-theme-fonts').getAttribute('href'), /Cinzel/);
    assert.equal(dom.localStorage.getItem('hugginn.theme.v1'), 'fantasy');
    assert.equal(cachedTheme(), 'fantasy');

    // Changer de thème remplace les variables et le lien de polices.
    applyTheme('cyberpunk');
    assert.equal(dom.attrs.get('data-theme'), 'cyberpunk');
    assert.equal(dom.props.get('--accent'), derivePalette(themeDefinition('cyberpunk').bases)['--accent']);
    assert.match(dom.links.get('hugginn-theme-fonts').getAttribute('href'), /Orbitron/);

    // Retour au standard : toutes les surcharges sont retirées.
    applyTheme('standard');
    assert.equal(dom.attrs.has('data-theme'), false);
    assert.equal(dom.props.size, 0, 'aucune variable en ligne ne doit rester');
    assert.equal(dom.links.get('hugginn-theme-fonts').removed, true, 'lien de polices retiré');
    assert.equal(cachedTheme(), 'standard');

    // Une valeur inconnue retombe sur le standard.
    applyTheme('arc-en-ciel');
    assert.equal(dom.attrs.has('data-theme'), false);
    assert.equal(dom.props.size, 0);
  } finally {
    delete globalThis.document;
    delete globalThis.localStorage;
  }
});

test('cachedTheme valide le contenu du stockage local', () => {
  const dom = fakeDom();
  globalThis.document = dom.document;
  globalThis.localStorage = dom.localStorage;
  try {
    assert.equal(cachedTheme(), 'standard', 'stockage vide -> standard');
    dom.localStorage.setItem('hugginn.theme.v1', 'scifi');
    assert.equal(cachedTheme(), 'scifi');
    dom.localStorage.setItem('hugginn.theme.v1', 'valeur-invalide');
    assert.equal(cachedTheme(), 'standard');
  } finally {
    delete globalThis.document;
    delete globalThis.localStorage;
  }
});

// --- Personnalisation des couleurs de base (MJ) -------------------------------

test('paletteForTheme : la personnalisation surcharge les bases avant dérivation', () => {
  // Standard sans custom : null (le CSS :root pilote). Avec custom : palette dérivée.
  assert.equal(paletteForTheme('standard'), null);
  assert.equal(paletteForTheme('standard', null), null);
  assert.equal(paletteForTheme('standard', {}), null);
  const customised = paletteForTheme('standard', { accent: '#ff0000' });
  assert.ok(customised, 'standard + custom doit dériver une palette');
  assert.deepEqual(Object.keys(customised).sort(), [...COLOR_VARS].sort());
  assert.equal(customised['--accent'], '#ff0000');
  assert.equal(customised['--bg'], STANDARD_BASES.bg, 'les bases non surchargées sont conservées');

  // Thème dédié + custom : bases du thème surchargées, mode de la recette conservé.
  const fantasyBases = themeDefinition('fantasy').bases;
  const fantasyCustom = paletteForTheme('fantasy', { bg: '#123456' });
  assert.equal(fantasyCustom['--bg'], '#123456');
  assert.equal(fantasyCustom['--text'], derivePalette({ ...fantasyBases, bg: '#123456' }, 'light')['--text']);

  // L'aperçu des cartes du sélecteur suit la personnalisation du thème courant.
  assert.equal(themeSwatch('standard', { accent: '#ff0000' }).accent, '#ff0000');
  assert.equal(themeSwatch('fantasy').bg, fantasyBases.bg);
});

test('effectiveBases et fullHex : point de départ du sélecteur de personnalisation', () => {
  assert.equal(fullHex('#AbC'), '#aabbcc');
  assert.equal(fullHex('#123456'), '#123456');
  const bases = effectiveBases('cyberpunk', { accent: '#ABC' });
  assert.deepEqual(Object.keys(bases).sort(), [...THEME_BASE_KEYS].sort());
  assert.equal(bases.accent, '#aabbcc', '#rgb étendu pour les input type=color');
  assert.equal(bases.bg, themeDefinition('cyberpunk').bases.bg);
  assert.equal(effectiveBases('standard', null).bg, STANDARD_BASES.bg);
  // Les 15 champs exposés dans la modale couvrent exactement les clés de base.
  assert.deepEqual(THEME_BASE_FIELDS.map((f) => f.key).sort(), [...THEME_BASE_KEYS].sort());
  for (const field of THEME_BASE_FIELDS) {
    assert.ok(field.label.length > 0 && ['Fonds', 'Textes', 'Accents'].includes(field.group));
  }
});

test('customFromDraft ne garde que les écarts épars avec les bases du thème', () => {
  const bases = effectiveBases('fantasy', null);
  assert.equal(customFromDraft('fantasy', bases), null, 'aucun écart -> pas de personnalisation');
  assert.deepEqual(customFromDraft('fantasy', { ...bases, accent: '#FF0000' }), { accent: '#ff0000' });
  // Standard : comparaison avec STANDARD_BASES.
  const standardBases = effectiveBases('standard', null);
  assert.deepEqual(customFromDraft('standard', { ...standardBases, gold: '#112233' }), { gold: '#112233' });
  // Couleurs invalides ignorées.
  assert.equal(customFromDraft('standard', { ...standardBases, accent: 'rouge' }), null);
  // Un brouillon initialisé depuis une personnalisation existante la conserve
  // (même écrite en #rgb, normalisée en #rrggbb par effectiveBases).
  const draftExisting = effectiveBases('standard', { accent: '#abc' });
  assert.deepEqual(customFromDraft('standard', draftExisting), { accent: '#aabbcc' });
});

test('applyTheme avec personnalisation pose les variables dérivées et cache le custom', () => {
  const dom = fakeDom();
  globalThis.document = dom.document;
  globalThis.localStorage = dom.localStorage;
  try {
    // Standard + custom : palette dérivée en ligne au lieu du reset CSS :root.
    applyTheme('standard', { accent: '#ff0000' });
    assert.equal(dom.attrs.get('data-theme'), 'standard');
    assert.equal(dom.props.get('--accent'), '#ff0000');
    assert.equal(dom.props.get('--bg'), STANDARD_BASES.bg);
    assert.ok(dom.props.size > 0);
    assert.equal(dom.localStorage.getItem('hugginn.theme.v1'), 'standard');
    assert.deepEqual(JSON.parse(dom.localStorage.getItem('hugginn.theme-custom.v1')), { accent: '#ff0000' });
    assert.deepEqual(cachedThemeCustom(), { accent: '#ff0000' });

    // La personnalisation est assainie : clés inconnues et hex invalides ignorés.
    applyTheme('fantasy', { accent: '#00ff00', inconnue: '#fff', texte: 'rouge' });
    assert.equal(dom.props.get('--accent'), '#00ff00');
    assert.deepEqual(cachedThemeCustom(), { accent: '#00ff00' });

    // Retour au standard sans custom : reset complet et cache purgé.
    applyTheme('standard', null);
    assert.equal(dom.attrs.has('data-theme'), false);
    assert.equal(dom.props.size, 0, 'aucune variable en ligne ne doit rester');
    assert.equal(dom.localStorage.getItem('hugginn.theme-custom.v1'), null);
    assert.equal(cachedThemeCustom(), null);

    // Stockage corrompu : repli silencieux sur null.
    dom.localStorage.setItem('hugginn.theme-custom.v1', 'pas du json');
    assert.equal(cachedThemeCustom(), null);
  } finally {
    delete globalThis.document;
    delete globalThis.localStorage;
  }
});
