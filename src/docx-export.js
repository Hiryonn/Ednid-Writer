'use strict';
// Export Word (.docx) d'Ednid Writer. La page envoie une description simple du document
// (paragraphes, morceaux de texte mis en forme, tableaux, images) ; ce module la traduit
// avec la bibliothèque « docx ». Tourne dans le processus principal (Node).
const D = require('docx');

const PAGE_SIZES = { // en twips (1 cm = 567 twips), format portrait
  A4: { width: 11906, height: 16838 },
  A5: { width: 8391, height: 11906 },
  Letter: { width: 12240, height: 15840 },
};
const cm = (v, def) => Math.round((Number.isFinite(+v) ? +v : def) * 567);
const hex = (c) => (typeof c === 'string' && /^[0-9a-f]{6}$/i.test(c) ? c.toUpperCase() : undefined);
const ALIGN = { left: D.AlignmentType.LEFT, center: D.AlignmentType.CENTER, right: D.AlignmentType.RIGHT, justify: D.AlignmentType.JUSTIFIED };
const HEADINGS = { h1: D.HeadingLevel.HEADING_1, h2: D.HeadingLevel.HEADING_2, h3: D.HeadingLevel.HEADING_3, h4: D.HeadingLevel.HEADING_4 };
const IMG_TYPES = new Set(['png', 'jpg', 'gif', 'bmp']);

function textRun(r, extra = {}) {
  // Les tabulations deviennent de vraies tabulations Word
  const parts = String(r.text ?? '').split('\t');
  const o = {
    children: parts.flatMap((t, i) => (i ? [new D.Tab(), t] : [t])).filter((c) => c !== ''),
    bold: !!r.b || undefined,
    italics: !!r.i || undefined,
    underline: r.u ? {} : undefined,
    strike: !!r.s || undefined,
    color: hex(r.color),
    shading: hex(r.bg) ? { type: D.ShadingType.CLEAR, color: 'auto', fill: hex(r.bg) } : undefined,
    size: r.size ? Math.round(r.size * 2) : undefined, // demi-points
    font: r.font || undefined,
    superScript: !!r.sup || undefined,
    subScript: !!r.sub || undefined,
    ...extra,
  };
  return new D.TextRun(o);
}

function runs(list, maxImgWidth) {
  const out = [];
  for (const r of list || []) {
    if (r.br) { out.push(new D.TextRun({ break: 1 })); continue; }
    if (r.img) {
      const type = IMG_TYPES.has(r.img.type) ? r.img.type : null;
      if (!type || !r.img.data) continue;
      let w = Math.max(1, +r.img.w || 200);
      let h = Math.max(1, +r.img.h || 150);
      if (w > maxImgWidth) { h = Math.round(h * maxImgWidth / w); w = maxImgWidth; }
      out.push(new D.ImageRun({ type, data: Buffer.from(r.img.data, 'base64'), transformation: { width: w, height: h } }));
      continue;
    }
    if (r.href && /^(https?:|mailto:)/i.test(r.href)) {
      out.push(new D.ExternalHyperlink({ link: r.href, children: [textRun(r, { style: 'Hyperlink' })] }));
      continue;
    }
    out.push(textRun(r));
  }
  return out;
}

// Contexte partagé : compteur de listes numérotées (chaque liste repart à 1)
function convertBlocks(blocks, ctx) {
  const out = [];
  let pendingBreak = false;
  for (const b of blocks || []) {
    if (b.t === 'pagebreak') { pendingBreak = true; continue; }
    if (b.t === 'hr') {
      out.push(new D.Paragraph({ border: { bottom: { color: 'C9CCD6', space: 1, style: D.BorderStyle.SINGLE, size: 6 } }, pageBreakBefore: pendingBreak || undefined }));
      pendingBreak = false;
      continue;
    }
    if (b.t === 'table') {
      if (pendingBreak) { out.push(new D.Paragraph({ children: [new D.PageBreak()] })); pendingBreak = false; }
      out.push(convertTable(b, ctx));
      out.push(new D.Paragraph({})); // Word exige un paragraphe entre deux tableaux
      continue;
    }
    const style = b.style || 'p';
    const para = {
      children: runs(b.runs, ctx.maxImgWidth),
      heading: HEADINGS[style],
      alignment: ALIGN[b.align],
      pageBreakBefore: pendingBreak || undefined,
    };
    pendingBreak = false;
    const spacing = {};
    if (b.lineHeight && b.lineHeight > 0) spacing.line = Math.round(240 * Math.min(4, b.lineHeight));
    if (Object.keys(spacing).length) para.spacing = spacing;
    const indent = {};
    if (b.indent) indent.left = cm(b.indent, 0);
    if (b.firstLine) indent.firstLine = cm(b.firstLine, 0);
    if (style === 'blockquote') {
      indent.left = (indent.left || 0) + 567;
      para.border = { left: { color: 'B9A6FF', space: 8, style: D.BorderStyle.SINGLE, size: 18 } };
    }
    if (Object.keys(indent).length) para.indent = indent;
    if (style === 'pre') para.children = (b.runs || []).map((r) => (r.br ? new D.TextRun({ break: 1 }) : textRun({ ...r, font: 'Consolas' })));
    if (b.list) {
      const level = Math.max(0, Math.min(8, b.list.level || 0));
      if (b.list.kind === 'ol') para.numbering = { reference: 'numeros', level, instance: b.list.instance || 1 };
      else para.numbering = { reference: 'puces', level };
    }
    out.push(new D.Paragraph(para));
  }
  if (pendingBreak) out.push(new D.Paragraph({ children: [new D.PageBreak()] }));
  return out;
}

function convertTable(t, ctx) {
  const rows = (t.rows || []).filter((r) => r && r.length);
  const cols = Math.max(1, ...rows.map((r) => r.reduce((n, c) => n + (c.colspan || 1), 0)));
  const colWidth = Math.floor(ctx.textWidth / cols);
  return new D.Table({
    width: { size: ctx.textWidth, type: D.WidthType.DXA },
    columnWidths: Array.from({ length: cols }, () => colWidth),
    rows: rows.map((r, ri) => new D.TableRow({
      tableHeader: ri === 0 && r.every((c) => c.th) ? true : undefined,
      children: r.map((c) => {
        const inner = convertBlocks(c.blocks, { ...ctx, maxImgWidth: Math.round(colWidth / 15) });
        return new D.TableCell({
          children: inner.length ? inner : [new D.Paragraph({})],
          columnSpan: c.colspan > 1 ? c.colspan : undefined,
          width: { size: colWidth * (c.colspan || 1), type: D.WidthType.DXA },
          shading: hex(c.bg) ? { type: D.ShadingType.CLEAR, color: 'auto', fill: hex(c.bg) } : undefined,
          margins: { top: 60, bottom: 60, left: 100, right: 100 },
        });
      }),
    })),
  });
}

function numberingConfig() {
  const bullets = ['•', '◦', '▪'];
  const fmts = [D.LevelFormat.DECIMAL, D.LevelFormat.LOWER_LETTER, D.LevelFormat.LOWER_ROMAN];
  const levels = (make) => Array.from({ length: 9 }, (_, i) => ({
    level: i,
    ...make(i),
    alignment: D.AlignmentType.LEFT,
    style: { paragraph: { indent: { left: 720 * (i + 1), hanging: 360 } } },
  }));
  return {
    config: [
      { reference: 'puces', levels: levels((i) => ({ format: D.LevelFormat.BULLET, text: bullets[i % 3] })) },
      { reference: 'numeros', levels: levels((i) => ({ format: fmts[i % 3], text: `%${i + 1}.` })) },
    ],
  };
}

function headerFooterParas(text, align, pageNumbers) {
  const paras = [];
  const lines = String(text || '').split(/\r?\n/).filter((l, i, a) => l || a.length > 1);
  for (const l of lines) paras.push(new D.Paragraph({ alignment: align, children: [new D.TextRun({ text: l, size: 18, color: '666B7A' })] }));
  if (pageNumbers) {
    paras.push(new D.Paragraph({
      alignment: D.AlignmentType.CENTER,
      children: [new D.TextRun({ children: ['Page ', D.PageNumber.CURRENT, ' / ', D.PageNumber.TOTAL_PAGES], size: 18, color: '666B7A' })],
    }));
  }
  return paras;
}

// Renvoie un Buffer .docx
async function buildDocx(model) {
  const page = model.page || {};
  const base = PAGE_SIZES[page.size] || PAGE_SIZES.A4;
  const landscape = page.orientation === 'landscape';
  const m = page.margins || {};
  const margin = { top: cm(m.top, 2.5), right: cm(m.right, 2.5), bottom: cm(m.bottom, 2.5), left: cm(m.left, 2.5) };
  const pageWidth = landscape ? base.height : base.width;
  const textWidth = Math.max(1000, pageWidth - margin.left - margin.right);
  const ctx = { textWidth, maxImgWidth: Math.round(textWidth / 15) }; // twips → pixels (≈ 15 twips/px)

  const headerParas = headerFooterParas(page.header, D.AlignmentType.CENTER, false);
  const footerParas = headerFooterParas(page.footer, D.AlignmentType.CENTER, !!page.pageNumbers);

  const doc = new D.Document({
    creator: 'Ednid Writer',
    title: String(model.title || ''),
    numbering: numberingConfig(),
    styles: {
      default: { document: { run: { font: 'Arial', size: 24 } } },
    },
    sections: [{
      properties: {
        page: {
          size: { width: base.width, height: base.height, orientation: landscape ? D.PageOrientation.LANDSCAPE : D.PageOrientation.PORTRAIT },
          margin: { ...margin, header: 567, footer: 567 },
        },
      },
      headers: headerParas.length ? { default: new D.Header({ children: headerParas }) } : undefined,
      footers: footerParas.length ? { default: new D.Footer({ children: footerParas }) } : undefined,
      children: (() => {
        const c = convertBlocks(model.blocks, ctx);
        return c.length ? c : [new D.Paragraph({})];
      })(),
    }],
  });
  return D.Packer.toBuffer(doc);
}

module.exports = { buildDocx };
