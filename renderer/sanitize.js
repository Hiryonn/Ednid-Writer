'use strict';
// Nettoyage du HTML d'un document : on ne garde que la mise en forme utile.
// Sert à l'ouverture de fichiers (.ewd, .html) pour qu'un document reçu ne puisse
// rien exécuter (pas de script, pas d'image distante, pas de lien javascript:).
(function (root) {
  const ALLOWED = new Set([
    'p', 'div', 'br', 'h1', 'h2', 'h3', 'h4', 'b', 'strong', 'i', 'em', 'u', 's', 'strike',
    'span', 'font', 'ul', 'ol', 'li', 'a', 'blockquote', 'hr', 'mark', 'sub', 'sup', 'table', 'thead', 'tbody', 'tr', 'td', 'th',
    'img', 'pre', 'code', 'figure', 'figcaption', 'caption', 'colgroup', 'col',
  ]);
  // Images : seulement celles intégrées au document (data:), jamais d'adresse distante
  const IMG_SRC = /^data:image\/(png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i;
  // Classes connues d'Ednid Writer (saut de page, sommaire)
  const CLASSES = new Set(['saut-page', 'sommaire', 'sommaire-1', 'sommaire-2', 'sommaire-3', 'img-gauche', 'img-droite', 'img-centre']);
  // Tags dont on garde le contenu seulement si on les connaît ; le reste est supprimé avec son contenu
  const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'video', 'audio', 'link', 'meta', 'base', 'form', 'input', 'button', 'textarea', 'select', 'template', 'noscript']);
  const STYLE_OK = ['color', 'background-color', 'font-size', 'font-family', 'text-align', 'font-weight', 'font-style', 'text-decoration',
    'line-height', 'margin-left', 'margin-top', 'margin-bottom', 'text-indent', 'padding-left', 'width', 'height', 'vertical-align',
    'list-style-type', 'border', 'text-transform'];
  const COLOR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]{3,20}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\))$/i;
  const SAFE_VALUE = /^[\w\s#.,%()'"-]{1,60}$/;

  function safeStyle(el) {
    const out = [];
    for (const prop of STYLE_OK) {
      const v = (el.style.getPropertyValue(prop) || '').trim();
      if (!v || !SAFE_VALUE.test(v) || /^(initial|inherit|unset|revert)$/i.test(v)) continue;
      if ((prop === 'color' || prop === 'background-color') && !COLOR.test(v)) continue;
      out.push(`${prop}: ${v}`);
    }
    return out.join('; ');
  }

  function cleanAttrs(el, tag) {
    const keep = {};
    if (tag === 'a') {
      const href = (el.getAttribute('href') || '').trim();
      if (/^(https?:\/\/|mailto:)/i.test(href)) { keep.href = href; keep.rel = 'noopener noreferrer'; }
    }
    if (tag === 'font') {
      const size = el.getAttribute('size');
      if (size && /^[1-7]$/.test(size)) keep.size = size;
      const color = el.getAttribute('color');
      if (color && COLOR.test(color)) keep.color = color;
      const face = el.getAttribute('face');
      if (face && SAFE_VALUE.test(face)) keep.face = face;
    }
    if (tag === 'img') {
      const src = (el.getAttribute('src') || '').trim();
      if (IMG_SRC.test(src)) keep.src = src.replace(/\s+/g, '');
      const alt = el.getAttribute('alt');
      if (alt) keep.alt = alt.slice(0, 200);
    }
    const cls = (el.getAttribute('class') || '').split(/\s+/).filter((c) => CLASSES.has(c));
    if (cls.length) keep.class = cls.join(' ');
    if (tag === 'td' || tag === 'th') {
      for (const a of ['colspan', 'rowspan']) {
        const v = el.getAttribute(a);
        if (v && /^\d{1,2}$/.test(v)) keep[a] = v;
      }
    }
    const style = safeStyle(el);
    if (style) keep.style = style;
    for (const a of Array.from(el.attributes)) el.removeAttribute(a.name);
    for (const [k, v] of Object.entries(keep)) el.setAttribute(k, v);
  }

  function clean(node, doc) {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) continue; // texte gardé
      if (child.nodeType !== 1) { child.remove(); continue; } // commentaires, etc.
      const tag = child.tagName.toLowerCase();
      if (DROP.has(tag)) { child.remove(); continue; }
      clean(child, doc);
      if (!ALLOWED.has(tag)) {
        // Balise inconnue : on garde son contenu, sans la balise
        const frag = doc.createDocumentFragment();
        while (child.firstChild) frag.appendChild(child.firstChild);
        child.replaceWith(frag);
        continue;
      }
      cleanAttrs(child, tag);
      if (tag === 'img' && !child.getAttribute('src')) child.remove(); // image distante ou invalide
    }
  }

  // Renvoie du HTML sûr (chaîne) à insérer dans la page du document
  function sanitizeHtml(html) {
    const doc = new DOMParser().parseFromString('<!doctype html><body>' + String(html || ''), 'text/html');
    doc.querySelectorAll('head, title').forEach((n) => n.remove());
    clean(doc.body, doc);
    return doc.body.innerHTML;
  }

  // Texte brut d'un HTML (mots, caractères)
  function plainText(html) {
    const doc = new DOMParser().parseFromString('<body>' + String(html || ''), 'text/html');
    return (doc.body.textContent || '').replace(/ /g, ' ');
  }

  function countWords(text) {
    const t = String(text || '').trim();
    return t ? t.split(/\s+/).length : 0;
  }

  const api = { sanitizeHtml, plainText, countWords };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WriterSanitize = api;
})(typeof window !== 'undefined' ? window : globalThis);
