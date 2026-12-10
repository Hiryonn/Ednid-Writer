'use strict';
// Description simple du document pour l'export Word : la page lit son propre contenu
// (styles calculés par le navigateur) et en tire une liste de paragraphes, tableaux et images.
// Le processus principal la traduit en .docx (src/docx-export.js).
(function (root) {
  const BLOCK = /^(P|DIV|H1|H2|H3|H4|H5|H6|BLOCKQUOTE|PRE|UL|OL|LI|TABLE|HR|FIGURE|FIGCAPTION|SECTION|ARTICLE)$/;
  const STYLE_OF = { H1: 'h1', H2: 'h2', H3: 'h3', H4: 'h4', H5: 'h4', H6: 'h4', BLOCKQUOTE: 'blockquote', PRE: 'pre' };

  function toHex(c) {
    const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/i.exec(c || '');
    if (!m) return null;
    if (m[4] !== undefined && +m[4] === 0) return null;
    return [m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  function make(opts) {
    const page = opts.page;
    const defaults = getComputedStyle(page);
    const baseColor = toHex(defaults.color);
    const baseFont = (defaults.fontFamily.split(',')[0] || '').replace(/["']/g, '').trim();
    const textWidthPx = opts.textWidthPx || 600;
    let olInstance = 0;

    function inlineFlags(node, stop) {
      const f = { u: false, s: false, sup: false, sub: false, bg: null, href: null };
      for (let n = node; n && n !== stop && n !== page; n = n.parentElement) {
        if (n.nodeType !== 1) continue;
        const tag = n.tagName;
        const cs = getComputedStyle(n);
        const line = cs.textDecorationLine || '';
        if (tag === 'U' || /underline/.test(line)) f.u = true;
        if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL' || /line-through/.test(line)) f.s = true;
        if (tag === 'SUP' || cs.verticalAlign === 'super') f.sup = true;
        if (tag === 'SUB' || cs.verticalAlign === 'sub') f.sub = true;
        if (!f.bg) f.bg = toHex(cs.backgroundColor);
        if (tag === 'A' && !f.href) f.href = n.getAttribute('href');
      }
      return f;
    }

    function textRun(textNode, stop, inHeading) {
      const el = textNode.parentElement;
      const cs = getComputedStyle(el);
      const f = inlineFlags(el, stop);
      const r = { text: textNode.nodeValue.replace(/ /g, ' ') };
      if (!inHeading && (+cs.fontWeight >= 600 || cs.fontWeight === 'bold')) r.b = true;
      if (cs.fontStyle === 'italic' || cs.fontStyle === 'oblique') r.i = true;
      if (f.u) r.u = true;
      if (f.s) r.s = true;
      if (f.sup) r.sup = true;
      if (f.sub) r.sub = true;
      if (f.href) r.href = f.href;
      const color = toHex(cs.color);
      if (color && color !== baseColor && !f.href) r.color = color;
      if (f.bg && f.bg !== 'FFFFFF') r.bg = f.bg;
      const pt = Math.round(parseFloat(cs.fontSize) * 0.75 * 2) / 2;
      if (!inHeading && pt && pt !== 12) r.size = pt;
      const font = (cs.fontFamily.split(',')[0] || '').replace(/["']/g, '').trim();
      if (font && font !== baseFont) r.font = font;
      return r;
    }

    async function imageRun(img) {
      let src = img.getAttribute('src') || '';
      let m = /^data:image\/(png|jpe?g|gif|bmp|webp);base64,(.*)$/i.exec(src);
      if (!m) return null;
      let type = m[1].toLowerCase().replace('jpeg', 'jpg');
      let data = m[2];
      if (type === 'webp') { // Word ne lit pas le WebP : on le convertit en PNG
        const c = document.createElement('canvas');
        c.width = img.naturalWidth || 1; c.height = img.naturalHeight || 1;
        c.getContext('2d').drawImage(img, 0, 0);
        data = c.toDataURL('image/png').split(',')[1];
        type = 'png';
      }
      const nw = img.naturalWidth || 200;
      const nh = img.naturalHeight || 150;
      let w = nw;
      const pct = /^([\d.]+)%$/.exec(img.style.width || '');
      if (pct) w = (textWidthPx * +pct[1]) / 100;
      else if (/px$/.test(img.style.width || '')) w = parseFloat(img.style.width);
      w = Math.min(w, textWidthPx);
      return { img: { type, data, w: Math.round(w), h: Math.round((w * nh) / nw) } };
    }

    async function collectRuns(node, stop, inHeading, runs) {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) {
          if (c.nodeValue) runs.push(textRun(c, stop, inHeading));
        } else if (c.nodeType === 1) {
          if (c.tagName === 'BR') runs.push({ br: true });
          else if (c.tagName === 'IMG') { const r = await imageRun(c); if (r) runs.push(r); }
          else if (!BLOCK.test(c.tagName)) await collectRuns(c, stop, inHeading, runs);
        }
      }
      return runs;
    }

    function paraProps(el, style) {
      const cs = getComputedStyle(el);
      const p = { t: 'p', style };
      const a = cs.textAlign;
      if (a === 'center' || a === 'right' || a === 'justify') p.align = a;
      const lh = parseFloat(el.style.lineHeight);
      if (lh && !/px|pt|em|%/.test(el.style.lineHeight)) p.lineHeight = lh;
      // Retraits en cm (Ednid Writer écrit des cm ; un document importé peut avoir des px ou des pt)
      const toCm = (v) => {
        const n = parseFloat(v);
        if (!n) return 0;
        if (/cm$/.test(v)) return n;
        if (/mm$/.test(v)) return n / 10;
        if (/pt$/.test(v)) return n / 28.35;
        if (/in$/.test(v)) return n * 2.54;
        return n / 37.8; // px
      };
      const ml = toCm(el.style.marginLeft);
      if (ml > 0) p.indent = Math.round(ml * 100) / 100;
      const ti = toCm(el.style.textIndent);
      if (ti) p.firstLine = Math.round(ti * 100) / 100;
      return p;
    }

    const hasBlockChild = (el) => Array.from(el.children).some((c) => BLOCK.test(c.tagName));

    async function walk(container, out, style, level) {
      let pending = []; // nœuds en ligne hors paragraphe (texte directement dans la page)
      const flush = async () => {
        if (!pending.length) return;
        const wrap = document.createElement('span');
        const runs = [];
        for (const n of pending) {
          if (n.nodeType === 3) { if (n.nodeValue.trim() || n.nodeValue.includes(' ')) runs.push(textRun(n, container, !!STYLE_OF[container.tagName])); }
          else if (n.tagName === 'BR') runs.push({ br: true });
          else if (n.tagName === 'IMG') { const r = await imageRun(n); if (r) runs.push(r); }
          else await collectRuns(n, container, false, runs);
        }
        wrap.remove();
        pending = [];
        if (runs.length) out.push({ ...paraProps(container, style || 'p'), runs });
      };
      for (const n of Array.from(container.childNodes)) {
        if (n.nodeType === 3 || (n.nodeType === 1 && !BLOCK.test(n.tagName))) { pending.push(n); continue; }
        if (n.nodeType !== 1) continue;
        await flush();
        const tag = n.tagName;
        if (tag === 'HR') { out.push(n.classList.contains('saut-page') ? { t: 'pagebreak' } : { t: 'hr' }); continue; }
        if (tag === 'TABLE') { out.push(await table(n)); continue; }
        if (tag === 'UL' || tag === 'OL') { await list(n, out, 0); continue; }
        const st = STYLE_OF[tag] || style || 'p';
        if (hasBlockChild(n)) { await walk(n, out, st, level); continue; }
        const runs = await collectRuns(n, n, !!STYLE_OF[tag] && /^H/.test(tag), []);
        out.push({ ...paraProps(n, st), runs });
      }
      await flush();
      return out;
    }

    async function list(el, out, level) {
      const kind = el.tagName === 'OL' ? 'ol' : 'ul';
      const instance = kind === 'ol' ? ++olInstance : 0;
      for (const li of Array.from(el.children)) {
        if (li.tagName === 'UL' || li.tagName === 'OL') { await list(li, out, level + 1); continue; }
        if (li.tagName !== 'LI') continue;
        const runs = await collectRuns(li, li, false, []);
        out.push({ ...paraProps(li, 'p'), runs, list: { kind, level, instance } });
        for (const sub of Array.from(li.children)) {
          if (sub.tagName === 'UL' || sub.tagName === 'OL') await list(sub, out, level + 1);
        }
      }
    }

    async function table(el) {
      const rows = [];
      for (const tr of Array.from(el.rows)) {
        const cells = [];
        for (const td of Array.from(tr.cells)) {
          const blocks = await walk(td, [], 'p', 0);
          cells.push({ th: td.tagName === 'TH', colspan: td.colSpan > 1 ? td.colSpan : undefined, bg: toHex(td.style.backgroundColor) || undefined, blocks });
        }
        rows.push(cells);
      }
      return { t: 'table', rows };
    }

    return walk(page, [], 'p', 0);
  }

  root.WriterDocx = { buildModel: make, toHex };
})(window);
