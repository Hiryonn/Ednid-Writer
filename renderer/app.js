'use strict';
// Ednid Writer : éditeur de documents. Format de fichier : .ewd (JSON : titre + HTML + mise en page).
(function () {
  const $ = (id) => document.getElementById(id);
  const page = $('page');
  const paper = $('paper');
  const titleEl = $('docTitle');
  const FORMAT = 'ednid-writer';
  const DRAFT = 'writer-brouillon.json';
  const RECENT = 'writer-recent.json';
  const SETTINGS = 'writer-reglages.json';

  const PAPER_CM = { A4: [21, 29.7], A5: [14.8, 21], Letter: [21.59, 27.94] };
  const DEFAULT_PAGE = () => ({
    size: 'A4', orientation: 'portrait',
    margins: { top: 2.5, right: 2.5, bottom: 2.5, left: 2.5 },
    header: '', footer: '', pageNumbers: false,
  });

  const state = {
    path: null,          // fichier .ewd courant (null = nouveau document)
    dirty: false,        // modifications non enregistrées
    savedAt: null,
    presenceAt: 0,
    page: DEFAULT_PAGE(), // mise en page du document
    zoom: 1,
    sizePt: 12,          // dernière taille choisie (pour le texte tapé ensuite)
  };

  // ------------------------------------------------------------------ utilitaires
  let toastTimer = null;
  function toast(msg, kind) {
    let el = document.querySelector('.toast');
    if (!el) { el = document.createElement('div'); el.className = 'toast'; document.body.appendChild(el); }
    el.className = 'toast' + (kind === 'error' ? ' error' : '');
    el.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), 3500);
  }

  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const baseName = (p) => (p ? p.split(/[\\/]/).pop().replace(/\.(ewd|html?|txt|docx)$/i, '') : '');
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  function docTitle() {
    return titleEl.value.trim() || 'Sans titre';
  }

  function setDirty(v) {
    state.dirty = v;
    $('saveState').textContent = v ? 'Modifié' : (state.savedAt ? 'Enregistré' : '');
  }

  const countWords = (t) => { const s = t.trim(); return s ? s.split(/\s+/).length : 0; };
  let statsTimer = null;
  function updateStats() {
    // Différé : écrire dans la barre d'état pendant la frappe gêne la saisie
    clearTimeout(statsTimer);
    statsTimer = setTimeout(() => {
      const text = page.innerText.replace(/ /g, ' ');
      const words = countWords(text);
      const chars = text.replace(/\s/g, '').length;
      $('stats').textContent = `${words} mot${words > 1 ? 's' : ''} · ${chars} caractère${chars > 1 ? 's' : ''}`;
    }, 250);
  }
  function updateSelStats() {
    const sel = window.getSelection();
    const t = sel && sel.rangeCount && !sel.isCollapsed && page.contains(sel.anchorNode) ? sel.toString() : '';
    const w = countWords(t);
    $('selStats').textContent = t ? `Sélection : ${w} mot${w > 1 ? 's' : ''}` : '';
  }

  // ------------------------------------------------------------------ historique (Ctrl+Z)
  // Historique maison (vendor/historique.js) : l'annulation native de Chromium se perd dès que
  // le code modifie le document (tableaux, images, interligne, ouverture d'un fichier…).
  const hist = window.EdnidHistorique.bindEditable(page, { onChange: () => { afterChange(); refreshToolbar(); } });
  window.EdnidHistorique.bindField(titleEl, { onChange: () => afterChange() });

  // Toute modification faite par le code passe par ici : une seule étape d'annulation, puis mise à
  // jour. Les évènements « input » émis pendant fn (execCommand) sont arrêtés avant l'historique,
  // sinon il noterait des états intermédiaires (ex. <font size="7"> avant la vraie taille).
  let inChange = 0;
  document.addEventListener('input', (e) => {
    if (e.target !== page) return;
    if (inChange) { e.stopPropagation(); return; }
    normalizeFonts(); // texte tapé après le choix d'une taille : remplacé avant d'être noté
  }, true);
  function change(fn, kind) {
    hist.before();
    inChange++;
    let r;
    try { r = fn(); } finally { inChange--; }
    normalizeFonts();
    hist.record(kind);
    onEdit();
    return r;
  }

  function afterChange() {
    setDirty(true);
    updateStats();
    scheduleDraft();
    scheduleOutline();
  }
  function onEdit() { afterChange(); }

  // ------------------------------------------------------------------ sélection
  function selRange() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const r = sel.getRangeAt(0);
    return page.contains(r.commonAncestorContainer) ? r : null;
  }
  let savedRange = null; // sélection mémorisée avant d'ouvrir une boîte ou une liste
  function rememberSelection() { const r = selRange(); if (r) savedRange = r.cloneRange(); }
  function restoreSelection() {
    page.focus({ preventScroll: true });
    if (!savedRange) return;
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }
  page.addEventListener('blur', rememberSelection);

  const elOf = (n) => (n && n.nodeType === 3 ? n.parentElement : n);
  const BLOCK_SEL = 'p,div,h1,h2,h3,h4,blockquote,pre,li';
  function closestIn(n, selector) {
    const el = elOf(n);
    const f = el && el.closest(selector);
    return f && page.contains(f) && f !== page ? f : null;
  }

  // Paragraphes touchés par la sélection (crée un paragraphe si le texte est directement dans la page)
  function selectedBlocks() {
    let r = selRange();
    if (!r) return [];
    if (!closestIn(r.startContainer, BLOCK_SEL)) {
      document.execCommand('formatBlock', false, '<p>');
      r = selRange();
      if (!r) return [];
    }
    const all = Array.from(page.querySelectorAll(BLOCK_SEL)).filter((b) => !b.querySelector(BLOCK_SEL));
    const out = all.filter((b) => r.intersectsNode(b));
    const start = closestIn(r.startContainer, BLOCK_SEL);
    if (!out.length && start) out.push(start);
    return out;
  }

  // ------------------------------------------------------------------ mise en forme
  function exec(cmd, value) {
    restoreFocus();
    if (cmd === 'undo') { if (hist.undo()) refreshToolbar(); return; }
    if (cmd === 'redo') { if (hist.redo()) refreshToolbar(); return; }
    change(() => document.execCommand(cmd, false, value ?? null));
    refreshToolbar();
  }
  function restoreFocus() {
    if (document.activeElement !== page) restoreSelection();
  }

  // Taille en points : Chromium ne connaît que 1 à 7 ; on pose 7 puis on remplace par la vraie taille
  function setFontSize(pt) {
    pt = clamp(Math.round(pt * 2) / 2, 1, 400);
    state.sizePt = pt;
    restoreFocus();
    change(() => {
      document.execCommand('styleWithCSS', false, false);
      document.execCommand('fontSize', false, '7');
    });
    refreshToolbar();
  }
  function normalizeFonts() {
    for (const f of page.querySelectorAll('font[size="7"]')) {
      const span = document.createElement('span');
      span.style.fontSize = state.sizePt + 'pt';
      if (f.getAttribute('face')) span.style.fontFamily = f.getAttribute('face');
      if (f.getAttribute('color')) span.style.color = f.getAttribute('color');
      while (f.firstChild) span.appendChild(f.firstChild);
      // Les tailles plus profondes n'ont plus de sens : la nouvelle taille s'applique à tout
      span.querySelectorAll('[style*="font-size"]').forEach((n) => n.style.removeProperty('font-size'));
      const sel = window.getSelection();
      const r = sel.rangeCount ? sel.getRangeAt(0) : null;
      const wasInside = r && f.contains(r.startContainer);
      f.replaceWith(span);
      if (wasInside) { const nr = document.createRange(); nr.selectNodeContents(span); sel.removeAllRanges(); sel.addRange(nr); }
    }
  }

  function setLineHeight(v) {
    restoreFocus();
    change(() => { for (const b of selectedBlocks()) b.style.lineHeight = v; });
  }

  function indent(dir) {
    restoreFocus();
    const r = selRange();
    if (r && closestIn(r.startContainer, 'li')) return exec(dir > 0 ? 'indent' : 'outdent');
    change(() => {
      for (const b of selectedBlocks()) {
        const cur = parseFloat(b.style.marginLeft) || 0; // en cm
        const next = clamp(Math.round((cur + dir * 1.25) * 100) / 100, 0, 15);
        if (next) b.style.marginLeft = next + 'cm'; else b.style.removeProperty('margin-left');
      }
    });
  }

  // Changer la casse sans perdre la mise en forme : on modifie les morceaux de texte un par un
  function changeCase(mode) {
    restoreFocus();
    const r = selRange();
    if (!r || r.collapsed) return toast('Sélectionne d’abord le texte.', 'error');
    change(() => {
      const walker = document.createTreeWalker(r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentNode : r.commonAncestorContainer, NodeFilter.SHOW_TEXT);
      const nodes = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (r.intersectsNode(n)) nodes.push(n);
      let startOfSentence = true;
      let startOfWord = true;
      const { startContainer: sc, startOffset: so, endContainer: ec, endOffset: eo } = r;
      for (const n of nodes) {
        const a = n === sc ? so : 0;
        const b = n === ec ? eo : n.length;
        const part = n.nodeValue.slice(a, b);
        let out = '';
        for (const ch of part) {
          const letter = /\p{L}/u.test(ch);
          if (mode === 'upper') out += ch.toLocaleUpperCase('fr');
          else if (mode === 'lower') out += ch.toLocaleLowerCase('fr');
          else if (mode === 'title') out += letter ? (startOfWord ? ch.toLocaleUpperCase('fr') : ch.toLocaleLowerCase('fr')) : ch;
          else out += letter ? (startOfSentence ? ch.toLocaleUpperCase('fr') : ch.toLocaleLowerCase('fr')) : ch;
          if (letter) { startOfWord = false; startOfSentence = false; }
          if (/\s|-/.test(ch)) startOfWord = true;
          if (/[.!?]/.test(ch)) startOfSentence = true;
        }
        n.nodeValue = n.nodeValue.slice(0, a) + out + n.nodeValue.slice(b);
      }
      const sel = window.getSelection();
      const nr = document.createRange();
      nr.setStart(sc, so); nr.setEnd(ec, eo);
      sel.removeAllRanges(); sel.addRange(nr);
    });
  }

  function refreshToolbar() {
    for (const b of document.querySelectorAll('.toolbar [data-cmd]')) {
      const cmd = b.dataset.cmd;
      if (['bold', 'italic', 'underline', 'strikeThrough', 'superscript', 'subscript', 'insertUnorderedList', 'insertOrderedList',
        'justifyLeft', 'justifyCenter', 'justifyRight', 'justifyFull'].includes(cmd)) {
        let on = false;
        try { on = document.queryCommandState(cmd); } catch { /* */ }
        b.classList.toggle('active', !!on);
      }
    }
    document.querySelector('[data-cmd="undo"]').disabled = !hist.canUndo();
    document.querySelector('[data-cmd="redo"]').disabled = !hist.canRedo();
    const sel = window.getSelection();
    if (sel && sel.anchorNode && page.contains(sel.anchorNode)) {
      let n = elOf(sel.anchorNode);
      const cs = getComputedStyle(n);
      // Police et taille du texte sous le curseur
      if (document.activeElement !== $('fontSize')) $('fontSize').value = String(Math.round(parseFloat(cs.fontSize) * 0.75 * 2) / 2).replace('.', ',');
      const fam = (cs.fontFamily.split(',')[0] || '').replace(/["']/g, '').trim();
      if ([...$('fontFace').options].some((o) => o.value === fam)) $('fontFace').value = fam;
      while (n && n !== page && !/^(P|H1|H2|H3|H4|BLOCKQUOTE|PRE|DIV|LI)$/.test(n.tagName)) n = n.parentElement;
      const tag = n && n !== page ? n.tagName : 'P';
      $('blockStyle').value = { H1: 'h1', H2: 'h2', H3: 'h3', H4: 'h4', BLOCKQUOTE: 'blockquote', PRE: 'pre' }[tag] || 'p';
    }
  }

  document.addEventListener('selectionchange', () => {
    if (document.activeElement === page) { refreshToolbar(); updateSelStats(); }
  });

  // Les boutons ne prennent pas le focus : la sélection reste dans le document
  document.querySelectorAll('.toolbar button').forEach((b) => b.addEventListener('mousedown', (e) => e.preventDefault()));
  document.querySelectorAll('.toolbar select, .toolbar input').forEach((s) => s.addEventListener('mousedown', rememberSelection));
  document.querySelectorAll('.toolbar [data-cmd]').forEach((b) => b.addEventListener('click', () => exec(b.dataset.cmd)));

  $('fontFace').addEventListener('change', (e) => exec('fontName', e.target.value));
  const sizeInput = $('fontSize');
  const applySizeInput = () => {
    const v = parseFloat(String(sizeInput.value).replace(',', '.'));
    if (v > 0) setFontSize(v); else refreshToolbar();
  };
  sizeInput.addEventListener('change', applySizeInput);
  sizeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); applySizeInput(); }
    if (e.key === 'Escape') { restoreSelection(); refreshToolbar(); }
  });
  $('blockStyle').addEventListener('change', (e) => exec('formatBlock', '<' + e.target.value + '>'));
  $('lineHeight').addEventListener('change', (e) => { if (e.target.value) setLineHeight(e.target.value); e.target.value = ''; });
  $('caseMenu').addEventListener('change', (e) => { if (e.target.value) changeCase(e.target.value); e.target.value = ''; });
  $('btnIndent').addEventListener('click', () => indent(1));
  $('btnOutdent').addEventListener('click', () => indent(-1));

  // Couleurs : le glissement dans la palette forme une seule étape d'annulation
  function colorCmd(cmd, value) {
    restoreFocus();
    change(() => {
      document.execCommand('styleWithCSS', false, true);
      document.execCommand(cmd, false, value);
      document.execCommand('styleWithCSS', false, false);
    }, cmd === 'foreColor' ? 'formatFontColor' : 'formatBackColor');
  }
  $('foreColor').addEventListener('input', (e) => colorCmd('foreColor', e.target.value));
  $('hiliteColor').addEventListener('input', (e) => colorCmd('hiliteColor', e.target.value));

  // ------------------------------------------------------------------ reproduire la mise en forme
  let painter = null;
  $('btnPainter').addEventListener('click', () => {
    if (painter) { painter = null; $('btnPainter').classList.remove('active'); return; }
    const r = selRange() || savedRange;
    if (!r) return toast('Place d’abord le curseur dans le texte modèle.', 'error');
    const cs = getComputedStyle(elOf(r.startContainer));
    const has = (cmd) => { try { return document.queryCommandState(cmd); } catch { return false; } };
    painter = {
      bold: has('bold'), italic: has('italic'), underline: has('underline'), strikeThrough: has('strikeThrough'),
      color: cs.color, size: Math.round(parseFloat(cs.fontSize) * 0.75 * 2) / 2,
      font: (cs.fontFamily.split(',')[0] || '').replace(/["']/g, '').trim(),
      bg: (() => { for (let n = elOf(r.startContainer); n && n !== page; n = n.parentElement) { const b = getComputedStyle(n).backgroundColor; if (window.WriterDocx.toHex(b)) return b; } return null; })(),
    };
    $('btnPainter').classList.add('active');
    toast('Sélectionne maintenant le texte à mettre en forme (Échap pour annuler).');
  });
  function applyPainter() {
    const p = painter;
    painter = null;
    $('btnPainter').classList.remove('active');
    change(() => {
      document.execCommand('removeFormat');
      for (const c of ['bold', 'italic', 'underline', 'strikeThrough']) if (p[c] && !document.queryCommandState(c)) document.execCommand(c);
      document.execCommand('styleWithCSS', false, true);
      document.execCommand('foreColor', false, p.color);
      if (p.bg) document.execCommand('hiliteColor', false, p.bg);
      document.execCommand('fontName', false, p.font);
      document.execCommand('styleWithCSS', false, false);
      state.sizePt = p.size;
      document.execCommand('fontSize', false, '7');
    });
  }
  page.addEventListener('mouseup', () => {
    if (painter) setTimeout(() => { const r = selRange(); if (r && !r.collapsed) applyPainter(); }, 0);
  });

  // ------------------------------------------------------------------ coller
  // Coller garde la mise en forme (nettoyée : rien d'exécutable) et les images (captures d'écran).
  // Ctrl+Maj+V ou « Coller sans mise en forme » colle le texte seul.
  let plainNext = false;
  page.addEventListener('paste', (e) => {
    e.preventDefault();
    const cd = e.clipboardData || window.clipboardData;
    const plain = plainNext;
    plainNext = false;
    const file = !plain && Array.from(cd.files || []).find((f) => /^image\//.test(f.type));
    if (file) {
      const reader = new FileReader();
      reader.onload = () => insertImage(String(reader.result));
      reader.readAsDataURL(file);
      return;
    }
    const html = !plain && cd.getData('text/html');
    change(() => {
      if (html) {
        const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html);
        const clean = window.WriterSanitize.sanitizeHtml(cleanWhitespace(body ? body[1] : html).replace(/<!--(Start|End)Fragment-->/g, ''));
        document.execCommand('insertHTML', false, clean);
      } else {
        const text = cd.getData('text/plain');
        if (text) document.execCommand('insertText', false, text);
      }
    });
  });
  // Les sauts de ligne du code HTML ne sont pas des retours à la ligne (la page garde les espaces)
  function cleanWhitespace(html) {
    return String(html).replace(/(<pre[\s\S]*?<\/pre>)|[ \t]*\r?\n[ \t\r\n]*/gi, (m, pre) => pre || ' ');
  }
  async function pastePlain() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      restoreFocus();
      change(() => document.execCommand('insertText', false, text));
    } catch { toast('Le presse-papiers n’est pas accessible : utilise Ctrl+Maj+V.', 'error'); }
  }

  // ------------------------------------------------------------------ boîtes de dialogue
  // Boîte générique : body = HTML du formulaire ; onOk(body) renvoie false pour garder la boîte ouverte
  let dialogOpen = false;
  function openDialog({ title, body, okLabel = 'OK', onOk, noOk = false, onReady }) {
    return new Promise((resolve) => {
      const box = $('dialog');
      $('dialogTitle').textContent = title;
      const bodyEl = $('dialogBody');
      bodyEl.innerHTML = body;
      const ok = $('dialogOk');
      const cancel = $('dialogCancel');
      ok.textContent = okLabel;
      ok.hidden = noOk;
      cancel.textContent = noOk ? 'Fermer' : 'Annuler';
      box.hidden = false;
      dialogOpen = true;
      const first = bodyEl.querySelector('input, select, textarea, button');
      if (first) first.focus();
      const finish = (v) => {
        box.hidden = true;
        dialogOpen = false;
        ok.onclick = null; cancel.onclick = null;
        document.removeEventListener('keydown', onKey, true);
        resolve(v);
      };
      const doOk = () => { if (onOk && onOk(bodyEl) === false) return; finish(true); };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
        else if (e.key === 'Enter' && !noOk && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') { e.preventDefault(); doOk(); }
      };
      ok.onclick = doOk;
      cancel.onclick = () => finish(false);
      document.addEventListener('keydown', onKey, true);
      if (onReady) onReady(bodyEl, finish);
    });
  }

  // ------------------------------------------------------------------ liens
  async function linkDialog() {
    rememberSelection();
    const r = savedRange;
    if (!r) return toast('Place d’abord le curseur dans le document.', 'error');
    const existing = closestIn(r.startContainer, 'a');
    const text = existing ? existing.textContent : r.toString();
    await openDialog({
      title: existing ? 'Modifier le lien' : 'Insérer un lien',
      body: `<label>Texte affiché<input id="dlgLinkText" value="${escapeHtml(text)}"></label>
        <label>Adresse (https://… ou mailto:…)<input id="dlgLinkUrl" value="${escapeHtml(existing ? existing.getAttribute('href') || '' : 'https://')}"></label>
        ${existing ? '<label class="check"><input type="checkbox" id="dlgLinkRemove"> Retirer le lien</label>' : ''}`,
      onOk: (b) => {
        const url = b.querySelector('#dlgLinkUrl').value.trim();
        const label = b.querySelector('#dlgLinkText').value || url;
        const remove = b.querySelector('#dlgLinkRemove')?.checked;
        if (!remove && !/^(https?:\/\/.+|mailto:.+)/i.test(url)) { toast('Le lien doit commencer par https:// ou mailto:', 'error'); return false; }
        restoreSelection();
        change(() => {
          if (existing) {
            if (remove) { existing.replaceWith(...existing.childNodes); return; }
            existing.setAttribute('href', url);
            if (label !== existing.textContent) existing.textContent = label;
            return;
          }
          document.execCommand('insertHTML', false, `<a href="${escapeHtml(url)}" rel="noopener noreferrer">${escapeHtml(label)}</a>`);
        });
        return true;
      },
    });
  }
  // Ctrl+clic sur un lien : l'ouvrir dans le navigateur
  page.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (a && (e.ctrlKey || e.metaKey)) { e.preventDefault(); window.app.openExternal?.(a.getAttribute('href')); }
    // Table des matières : Ctrl+clic sur une entrée va au titre
    const toc = e.target.closest && e.target.closest('.sommaire p');
    if (toc && (e.ctrlKey || e.metaKey)) goToHeadingByText(toc.textContent.trim());
  });
  page.addEventListener('mousemove', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    page.title = a ? `${a.getAttribute('href')}\nCtrl+clic pour ouvrir le lien` : '';
  });

  // ------------------------------------------------------------------ images
  function textWidthPx() {
    const [w, h] = PAPER_CM[state.page.size] || PAPER_CM.A4;
    const width = state.page.orientation === 'landscape' ? h : w;
    return (width - state.page.margins.left - state.page.margins.right) * 37.8;
  }
  function insertImage(url) {
    const img = new Image();
    img.onload = () => {
      const pct = img.naturalWidth > textWidthPx() ? 100 : Math.max(5, Math.round((img.naturalWidth / textWidthPx()) * 100));
      restoreFocus();
      change(() => document.execCommand('insertHTML', false, `<img src="${url}" style="width: ${pct}%" alt="">`));
    };
    img.onerror = () => toast('Image illisible.', 'error');
    img.src = url;
  }
  async function pickImage() {
    rememberSelection();
    try {
      const r = await window.app.pickImage();
      if (r) insertImage(r.url);
    } catch (e) { toast('Impossible d’insérer l’image : ' + (e.message || e), 'error'); }
  }

  // Image sélectionnée : cadre avec poignée pour la redimensionner à la souris
  let selImg = null;
  const frame = document.createElement('div');
  frame.className = 'img-frame';
  frame.hidden = true;
  frame.innerHTML = '<span class="img-handle" title="Glisser pour redimensionner"></span><span class="img-size"></span>';
  paper.appendChild(frame);
  function placeFrame() {
    if (!selImg || !page.contains(selImg)) { frame.hidden = true; selImg = null; return; }
    const pr = paper.getBoundingClientRect();
    const ir = selImg.getBoundingClientRect();
    const z = state.zoom;
    frame.hidden = false;
    frame.style.left = (ir.left - pr.left) / z + 'px';
    frame.style.top = (ir.top - pr.top) / z + 'px';
    frame.style.width = ir.width / z + 'px';
    frame.style.height = ir.height / z + 'px';
    frame.querySelector('.img-size').textContent = selImg.style.width || '';
  }
  page.addEventListener('click', (e) => {
    selImg = e.target.tagName === 'IMG' ? e.target : null;
    placeFrame();
  });
  frame.querySelector('.img-handle').addEventListener('mousedown', (e) => {
    if (!selImg) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = selImg.getBoundingClientRect().width / state.zoom;
    const full = page.getBoundingClientRect().width / state.zoom;
    hist.before();
    const move = (ev) => {
      const w = clamp(startW + (ev.clientX - startX) / state.zoom, 20, full);
      selImg.style.width = Math.round((w / full) * 100) + '%';
      placeFrame();
    };
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      hist.record();
      onEdit();
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  });
  window.addEventListener('resize', placeFrame);
  $('workspace').addEventListener('scroll', placeFrame);

  function imageAction(img, a) {
    if (!img || !page.contains(img)) return;
    change(() => {
      if (a === 'img-suppr') { img.remove(); return; }
      if (a === 'img-auto') { img.style.removeProperty('width'); return; }
      const m = /^img-(\d+)$/.exec(a);
      if (m) { img.style.width = m[1] + '%'; return; }
      img.classList.remove('img-gauche', 'img-droite', 'img-centre');
      img.classList.add(a);
    });
    placeFrame();
  }

  // ------------------------------------------------------------------ blocs (tableau, sommaire, saut de page)
  // insertHTML de Chromium aplatit les blocs insérés dans un paragraphe : on coupe le paragraphe
  // au curseur et on place les blocs entre les deux moitiés. Renvoie les nœuds insérés.
  function topBlock(n) {
    while (n && n.parentNode !== page) n = n.parentNode;
    return n;
  }
  const isEmptyBlock = (el) => el.nodeType === 1 && !el.textContent.trim() && !el.querySelector('img, table, hr');
  function insertBlocks(html) {
    restoreFocus();
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const nodes = Array.from(tpl.content.childNodes);
    let r = selRange();
    let anchor = r ? topBlock(r.startContainer) : null;
    if (anchor && anchor.nodeType !== 1) { document.execCommand('formatBlock', false, '<p>'); r = selRange(); anchor = r ? topBlock(r.startContainer) : null; }
    if (!anchor || anchor.nodeType !== 1) { page.append(...nodes); return nodes; }
    if (/^(TABLE|UL|OL)$/.test(anchor.tagName)) { anchor.after(...nodes); return nodes; }
    // Moitié après le curseur
    const tail = document.createRange();
    tail.setStart(r.endContainer, r.endOffset);
    tail.setEnd(anchor, anchor.childNodes.length);
    const frag = tail.extractContents();
    const after = anchor.cloneNode(false);
    after.appendChild(frag);
    anchor.after(...nodes);
    if (!isEmptyBlock(after)) nodes[nodes.length - 1].after(after);
    if (isEmptyBlock(anchor)) anchor.remove();
    return nodes;
  }
  // Paragraphe vide après un bloc inséré en fin de document (pour pouvoir continuer à écrire)
  function ensureParagraphAfter(node) {
    let next = node.nextSibling;
    if (!next || (next.nodeType === 1 && /^(TABLE|HR|DIV)$/.test(next.tagName))) {
      next = document.createElement('p');
      next.innerHTML = '<br>';
      node.after(next);
    }
    return next;
  }

  // ------------------------------------------------------------------ tableaux
  async function tableDialog() {
    rememberSelection();
    await openDialog({
      title: 'Insérer un tableau',
      body: `<div class="row"><label>Lignes<input type="number" id="dlgRows" min="1" max="100" value="3"></label>
        <label>Colonnes<input type="number" id="dlgCols" min="1" max="20" value="3"></label></div>
        <label class="check"><input type="checkbox" id="dlgHead" checked> Première ligne en en-tête</label>`,
      okLabel: 'Insérer',
      onOk: (b) => {
        const rows = clamp(parseInt(b.querySelector('#dlgRows').value, 10) || 3, 1, 100);
        const cols = clamp(parseInt(b.querySelector('#dlgCols').value, 10) || 3, 1, 20);
        const head = b.querySelector('#dlgHead').checked;
        let html = '<table style="width: 100%"><tbody>';
        for (let r = 0; r < rows; r++) {
          html += '<tr>';
          for (let c = 0; c < cols; c++) html += (head && r === 0) ? '<th><br></th>' : '<td><br></td>';
          html += '</tr>';
        }
        html += '</tbody></table>';
        change(() => {
          const [table] = insertBlocks(html);
          ensureParagraphAfter(table);
          placeCaret(table.rows[0].cells[0]);
        });
        return true;
      },
    });
  }

  let ctxCell = null;
  let ctxImg = null;
  page.addEventListener('contextmenu', (e) => {
    ctxCell = e.target.closest && e.target.closest('td, th');
    ctxImg = e.target.tagName === 'IMG' ? e.target : null;
    if (ctxCell && !page.contains(ctxCell)) ctxCell = null;
    window.app.ctxInfo?.({ table: !!ctxCell, image: !!ctxImg });
  });

  function placeCaret(el, atEnd) {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(!atEnd);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }

  function tableAction(cell, a) {
    if (!cell || !page.contains(cell)) return;
    const row = cell.parentElement;
    const table = cell.closest('table');
    const idx = cell.cellIndex;
    const newCell = (tag) => { const c = document.createElement(tag || 'td'); c.innerHTML = '<br>'; return c; };
    if (a === 'cell-bg') return cellColorDialog(cell);
    change(() => {
      if (a === 'row-above' || a === 'row-below') {
        const tr = document.createElement('tr');
        for (const c of row.cells) { const n = newCell('td'); if (c.colSpan > 1) n.colSpan = c.colSpan; tr.appendChild(n); }
        row.parentElement.insertBefore(tr, a === 'row-above' ? row : row.nextSibling);
        placeCaret(tr.cells[Math.min(idx, tr.cells.length - 1)]);
      } else if (a === 'col-left' || a === 'col-right') {
        for (const tr of table.rows) {
          const ref = tr.cells[Math.min(idx, tr.cells.length - 1)];
          const n = newCell(ref && ref.tagName === 'TH' ? 'th' : 'td');
          if (!ref) tr.appendChild(n);
          else tr.insertBefore(n, a === 'col-left' ? ref : ref.nextSibling);
        }
      } else if (a === 'row-del') {
        if (table.rows.length <= 1) table.remove(); else row.remove();
      } else if (a === 'col-del') {
        if (Math.max(...Array.from(table.rows, (r) => r.cells.length)) <= 1) table.remove();
        else for (const tr of Array.from(table.rows)) { const c = tr.cells[Math.min(idx, tr.cells.length - 1)]; if (c) c.remove(); }
      } else if (a === 'table-del') {
        table.remove();
      } else if (a === 'table-head') {
        const first = table.rows[0];
        const toTh = first.cells[0].tagName !== 'TH';
        for (const c of Array.from(first.cells)) {
          const n = document.createElement(toTh ? 'th' : 'td');
          while (c.firstChild) n.appendChild(c.firstChild);
          if (c.colSpan > 1) n.colSpan = c.colSpan;
          if (c.getAttribute('style')) n.setAttribute('style', c.getAttribute('style'));
          c.replaceWith(n);
        }
      }
    });
  }

  async function cellColorDialog(cell) {
    const cur = window.WriterDocx.toHex(cell.style.backgroundColor);
    await openDialog({
      title: 'Couleur de fond de la cellule',
      body: `<label>Couleur<input type="color" id="dlgCellBg" value="#${(cur || 'EEF0F5').toLowerCase()}"></label>
        <label class="check"><input type="checkbox" id="dlgCellNone"> Aucune couleur</label>
        <label class="check"><input type="checkbox" id="dlgCellRow"> Toute la ligne</label>`,
      onOk: (b) => {
        const none = b.querySelector('#dlgCellNone').checked;
        const color = b.querySelector('#dlgCellBg').value;
        const targets = b.querySelector('#dlgCellRow').checked ? Array.from(cell.parentElement.cells) : [cell];
        change(() => targets.forEach((c) => { if (none) c.style.removeProperty('background-color'); else c.style.backgroundColor = color; }));
        return true;
      },
    });
  }

  // Tab dans un tableau : cellule suivante (Maj+Tab : précédente) ; à la fin, nouvelle ligne
  function tabInTable(cell, back) {
    const cells = Array.from(cell.closest('table').querySelectorAll('td, th'));
    const i = cells.indexOf(cell);
    if (back) { if (i > 0) placeCaret(cells[i - 1], true); return; }
    if (i < cells.length - 1) { placeCaret(cells[i + 1], true); return; }
    tableAction(cell, 'row-below');
  }

  // ------------------------------------------------------------------ saut de page, sommaire, symboles
  function insertPageBreak() {
    change(() => {
      const [hr] = insertBlocks('<hr class="saut-page">');
      placeCaret(ensureParagraphAfter(hr), false);
    });
  }
  function insertRule() {
    change(() => {
      const [hr] = insertBlocks('<hr>');
      placeCaret(ensureParagraphAfter(hr), false);
    });
  }
  function headings() {
    return Array.from(page.querySelectorAll('h1, h2, h3')).filter((h) => !h.closest('.sommaire') && h.textContent.trim());
  }
  function insertToc() {
    const hs = headings();
    if (!hs.length) return toast('Ajoute d’abord des titres (Titre 1, 2 ou 3) au document.', 'error');
    let html = '<div class="sommaire"><p><b>Table des matières</b></p>';
    for (const h of hs) html += `<p class="sommaire-${h.tagName[1]}">${escapeHtml(h.textContent.trim())}</p>`;
    html += '</div>';
    const existing = page.querySelector('.sommaire');
    if (existing) {
      change(() => { existing.outerHTML = html; });
      toast('Table des matières mise à jour.');
      return;
    }
    change(() => {
      const [toc] = insertBlocks(html);
      placeCaret(ensureParagraphAfter(toc), false);
    });
    toast('Table des matières insérée. Choisis-la de nouveau pour la mettre à jour ; Ctrl+clic sur une entrée pour y aller.');
  }
  function goToHeadingByText(text) {
    const h = headings().find((x) => x.textContent.trim() === text);
    if (h) { h.scrollIntoView({ behavior: 'smooth', block: 'start' }); placeCaret(h, false); }
  }
  function insertDate() {
    const d = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    restoreFocus();
    change(() => document.execCommand('insertText', false, d));
  }
  const SYMBOLS = '« » “ ” ‘ ’ — – … • · € £ $ ¥ © ® ™ § ¶ ° ± × ÷ ≠ ≈ ≤ ≥ ∞ √ ∑ π Ω µ α β γ δ λ ½ ¼ ¾ ² ³ → ← ↑ ↓ ⇒ ⇔ ✓ ✗ ★ ☆ ♥ ♦ ♣ ♠ ☺ ☀ ☁ ☂ ♪ ♫ œ Œ æ Æ ç Ç É È Ê Ë À Â Ä Ù Û Ü Î Ï Ô Ö Ÿ ñ Ñ ß ¿ ¡'.split(' ');
  async function symbolDialog() {
    rememberSelection();
    await openDialog({
      title: 'Caractère spécial',
      noOk: true,
      body: `<div class="symbols">${SYMBOLS.map((s) => `<button type="button" data-sym="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join('')}</div>
        <p class="muted small">Clique sur un caractère pour l'insérer. La boîte reste ouverte.</p>`,
      onReady: (b) => b.querySelectorAll('[data-sym]').forEach((btn) => btn.addEventListener('click', () => {
        restoreSelection();
        change(() => document.execCommand('insertText', false, btn.dataset.sym));
        rememberSelection();
      })),
    });
  }

  $('insertMenu').addEventListener('change', (e) => {
    const v = e.target.value;
    e.target.value = '';
    if (v === 'image') pickImage();
    else if (v === 'table') tableDialog();
    else if (v === 'link') linkDialog();
    else if (v === 'pagebreak') insertPageBreak();
    else if (v === 'hr') insertRule();
    else if (v === 'toc') insertToc();
    else if (v === 'date') insertDate();
    else if (v === 'symbol') symbolDialog();
  });

  // Actions du menu clic droit (processus principal)
  window.app.onCtxAction?.((a) => {
    if (a === 'paste-plain') return pastePlain();
    if (/^img-/.test(a)) return imageAction(ctxImg, a);
    return tableAction(ctxCell, a);
  });

  // ------------------------------------------------------------------ rechercher / remplacer
  // Les résultats sont surlignés sans toucher au document (CSS Custom Highlight API).
  const find = { matches: [], index: -1 };
  const hasHighlights = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined';
  function openFind(replace) {
    $('findBar').hidden = false;
    const r = selRange();
    if (r && !r.collapsed && r.toString().length < 100) $('findText').value = r.toString();
    (replace && $('findText').value ? $('replaceText') : $('findText')).focus();
    $('findText').select();
    runFind(false);
  }
  function closeFind() {
    $('findBar').hidden = true;
    if (hasHighlights) { CSS.highlights.delete('recherche'); CSS.highlights.delete('recherche-active'); }
    find.matches = [];
    page.focus();
  }
  function textIndex() {
    const nodes = [];
    let flat = '';
    const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) { nodes.push({ n, at: flat.length }); flat += n.nodeValue; }
    return { nodes, flat };
  }
  function posAt(idx, i) {
    let lo = 0; let hi = idx.nodes.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (idx.nodes[mid].at <= i) lo = mid; else hi = mid - 1; }
    const e = idx.nodes[lo];
    return [e.n, Math.min(i - e.at, e.n.length)];
  }
  function runFind(keepIndex) {
    const q = $('findText').value;
    find.matches = [];
    if (q) {
      const idx = textIndex();
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp($('findWord').checked ? `(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])` : esc, 'gu' + ($('findCase').checked ? '' : 'i'));
      for (const m of idx.flat.matchAll(re)) {
        if (!m[0]) continue;
        const r = document.createRange();
        r.setStart(...posAt(idx, m.index));
        r.setEnd(...posAt(idx, m.index + m[0].length));
        find.matches.push(r);
        if (find.matches.length >= 5000) break;
      }
    }
    if (!keepIndex || find.index >= find.matches.length) find.index = find.matches.length ? 0 : -1;
    paintFind();
  }
  function paintFind() {
    const n = find.matches.length;
    $('findCount').textContent = $('findText').value ? (n ? `${find.index + 1} sur ${n}` : 'Aucun résultat') : '';
    if (!hasHighlights) return;
    CSS.highlights.set('recherche', new Highlight(...find.matches));
    if (find.index >= 0) {
      CSS.highlights.set('recherche-active', new Highlight(find.matches[find.index]));
      const rect = find.matches[find.index].getBoundingClientRect();
      const ws = $('workspace').getBoundingClientRect();
      if (rect.top < ws.top + 40 || rect.bottom > ws.bottom - 40) $('workspace').scrollBy({ top: rect.top - ws.top - ws.height / 3 });
    } else CSS.highlights.delete('recherche-active');
  }
  function stepFind(dir) {
    if (!find.matches.length) return runFind(false);
    find.index = (find.index + dir + find.matches.length) % find.matches.length;
    paintFind();
  }
  function replaceOne() {
    if (find.index < 0) return runFind(false);
    const r = find.matches[find.index];
    const sel = window.getSelection();
    page.focus({ preventScroll: true });
    sel.removeAllRanges();
    sel.addRange(r);
    change(() => document.execCommand('insertText', false, $('replaceText').value));
    runFind(true);
    $('replaceText').focus();
  }
  function replaceAll() {
    runFind(false);
    const n = find.matches.length;
    if (!n) return;
    const rep = $('replaceText').value;
    change(() => {
      for (const r of find.matches.slice().reverse()) {
        r.deleteContents();
        if (rep) r.insertNode(document.createTextNode(rep));
      }
      page.normalize();
    });
    runFind(false);
    toast(`${n} remplacement${n > 1 ? 's' : ''}.`);
  }
  $('findText').addEventListener('input', () => runFind(false));
  $('findCase').addEventListener('change', () => runFind(false));
  $('findWord').addEventListener('change', () => runFind(false));
  $('findText').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); } });
  $('replaceText').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); replaceOne(); } });
  $('findBar').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeFind(); } });
  $('findNext').addEventListener('click', () => stepFind(1));
  $('findPrev').addEventListener('click', () => stepFind(-1));
  $('replaceOne').addEventListener('click', replaceOne);
  $('replaceAll').addEventListener('click', replaceAll);
  $('findClose').addEventListener('click', closeFind);
  $('btnFind').addEventListener('click', () => ($('findBar').hidden ? openFind(false) : closeFind()));
  let findTimer = null;
  page.addEventListener('input', () => { if (!$('findBar').hidden) { clearTimeout(findTimer); findTimer = setTimeout(() => runFind(true), 300); } });

  // ------------------------------------------------------------------ volet Plan
  let outlineTimer = null;
  function scheduleOutline() {
    if ($('outline').hidden) return;
    clearTimeout(outlineTimer);
    outlineTimer = setTimeout(renderOutline, 400);
  }
  function renderOutline() {
    const list = $('outlineList');
    const hs = Array.from(page.querySelectorAll('h1, h2, h3, h4')).filter((h) => h.textContent.trim());
    list.innerHTML = hs.length ? '' : '<p class="muted small">Les titres du document (Titre 1 à 4) apparaîtront ici.</p>';
    for (const h of hs) {
      const b = document.createElement('button');
      b.className = 'outline-item level-' + h.tagName[1];
      b.textContent = h.textContent.trim();
      b.addEventListener('click', () => { h.scrollIntoView({ behavior: 'smooth', block: 'start' }); page.focus({ preventScroll: true }); placeCaret(h, false); });
      list.appendChild(b);
    }
  }
  $('btnOutline').addEventListener('click', () => {
    $('outline').hidden = !$('outline').hidden;
    $('btnOutline').classList.toggle('active', !$('outline').hidden);
    if (!$('outline').hidden) renderOutline();
    saveSettings();
    setTimeout(placeFrame, 0);
  });

  // ------------------------------------------------------------------ zoom
  function setZoom(z) {
    state.zoom = clamp(Math.round(z * 10) / 10, 0.5, 2.5);
    $('pageWrap').style.zoom = state.zoom;
    $('zoomReset').textContent = Math.round(state.zoom * 100) + ' %';
    saveSettings();
    setTimeout(placeFrame, 0);
  }
  $('zoomIn').addEventListener('click', () => setZoom(state.zoom + 0.1));
  $('zoomOut').addEventListener('click', () => setZoom(state.zoom - 0.1));
  $('zoomReset').addEventListener('click', () => setZoom(1));
  $('workspace').addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    setZoom(state.zoom + (e.deltaY < 0 ? 0.1 : -0.1));
  }, { passive: false });

  let settingsTimer = null;
  function saveSettings() {
    clearTimeout(settingsTimer);
    settingsTimer = setTimeout(() => {
      window.app.writeStore(SETTINGS, JSON.stringify({ zoom: state.zoom, outline: !$('outline').hidden })).catch(() => {});
    }, 500);
  }

  // ------------------------------------------------------------------ mise en page
  function cleanPage(p) {
    const d = DEFAULT_PAGE();
    const m = (p && p.margins) || {};
    const num = (v, def) => (Number.isFinite(+v) ? clamp(+v, 0, 8) : def);
    return {
      size: PAPER_CM[p?.size] ? p.size : d.size,
      orientation: p?.orientation === 'landscape' ? 'landscape' : 'portrait',
      margins: { top: num(m.top, 2.5), right: num(m.right, 2.5), bottom: num(m.bottom, 2.5), left: num(m.left, 2.5) },
      header: String(p?.header || '').slice(0, 300),
      footer: String(p?.footer || '').slice(0, 300),
      pageNumbers: !!p?.pageNumbers,
    };
  }
  function applyPage() {
    const p = state.page;
    const [w, h] = PAPER_CM[p.size];
    const [pw, ph] = p.orientation === 'landscape' ? [h, w] : [w, h];
    paper.style.width = pw + 'cm';
    paper.style.minHeight = ph + 'cm';
    paper.style.padding = `${p.margins.top}cm ${p.margins.right}cm ${p.margins.bottom}cm ${p.margins.left}cm`;
    $('pageWrap').style.maxWidth = `calc(${pw}cm + 2px)`;
    $('paperHeader').textContent = p.header;
    $('paperHeader').style.top = Math.min(1.2, p.margins.top / 2) + 'cm';
    $('paperFooter').textContent = [p.footer, p.pageNumbers ? 'Page 1 / …' : ''].filter(Boolean).join('\n');
    $('paperFooter').style.bottom = Math.min(1.2, p.margins.bottom / 2) + 'cm';
    $('paperHeader').style.padding = $('paperFooter').style.padding = `0 ${p.margins.right}cm 0 ${p.margins.left}cm`;
    setTimeout(placeFrame, 0);
  }
  async function pageSetupDialog() {
    const p = state.page;
    const opt = (v, label, cur) => `<option value="${v}"${v === cur ? ' selected' : ''}>${label}</option>`;
    await openDialog({
      title: 'Mise en page',
      body: `<div class="row">
          <label>Format<select id="dlgSize">${opt('A4', 'A4 (21 × 29,7 cm)', p.size)}${opt('A5', 'A5 (14,8 × 21 cm)', p.size)}${opt('Letter', 'Lettre US', p.size)}</select></label>
          <label>Orientation<select id="dlgOrient">${opt('portrait', 'Portrait', p.orientation)}${opt('landscape', 'Paysage', p.orientation)}</select></label>
        </div>
        <div class="row">
          <label>Marge haut (cm)<input type="number" step="0.1" min="0" max="8" id="dlgMt" value="${p.margins.top}"></label>
          <label>Marge bas (cm)<input type="number" step="0.1" min="0" max="8" id="dlgMb" value="${p.margins.bottom}"></label>
          <label>Marge gauche (cm)<input type="number" step="0.1" min="0" max="8" id="dlgMl" value="${p.margins.left}"></label>
          <label>Marge droite (cm)<input type="number" step="0.1" min="0" max="8" id="dlgMr" value="${p.margins.right}"></label>
        </div>
        <div class="row presets">
          <button type="button" data-m="2.5">Normales (2,5 cm)</button>
          <button type="button" data-m="1.27">Étroites (1,27 cm)</button>
          <button type="button" data-m="3.5">Larges (3,5 cm)</button>
        </div>
        <label>En-tête (en haut de chaque page)<input id="dlgHeader" maxlength="300" value="${escapeHtml(p.header)}"></label>
        <label>Pied de page (en bas de chaque page)<input id="dlgFooter" maxlength="300" value="${escapeHtml(p.footer)}"></label>
        <label class="check"><input type="checkbox" id="dlgNumbers"${p.pageNumbers ? ' checked' : ''}> Numéros de page (« Page 2 / 5 ») en bas</label>
        <p class="muted small">L'en-tête, le pied de page et les numéros apparaissent dans le PDF, le fichier Word et à l'impression.</p>`,
      onReady: (b) => b.querySelectorAll('[data-m]').forEach((btn) => btn.addEventListener('click', () => {
        for (const id of ['dlgMt', 'dlgMb', 'dlgMl', 'dlgMr']) b.querySelector('#' + id).value = btn.dataset.m;
      })),
      onOk: (b) => {
        const v = (id) => b.querySelector('#' + id).value;
        const next = cleanPage({
          size: v('dlgSize'), orientation: v('dlgOrient'),
          margins: { top: v('dlgMt'), bottom: v('dlgMb'), left: v('dlgMl'), right: v('dlgMr') },
          header: v('dlgHeader'), footer: v('dlgFooter'), pageNumbers: b.querySelector('#dlgNumbers').checked,
        });
        if (JSON.stringify(next) !== JSON.stringify(state.page)) {
          state.page = next;
          applyPage();
          onEdit();
        }
        return true;
      },
    });
  }
  $('btnPageSetup').addEventListener('click', pageSetupDialog);

  // ------------------------------------------------------------------ fichiers
  // HTML du document sans les éléments d'interface (cadre d'image…)
  function documentHtml() {
    return page.innerHTML;
  }

  function toEwd() {
    return JSON.stringify({ format: FORMAT, version: 2, title: docTitle(), page: state.page, html: documentHtml() }, null, 2);
  }

  // La page garde les espaces (comme Word) : on retire les sauts de ligne du code HTML importé
  function normalizeImported(html) {
    const tmp = document.createElement('div');
    tmp.innerHTML = window.WriterSanitize.sanitizeHtml(html || '');
    const walker = document.createTreeWalker(tmp, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
    for (const n of nodes) {
      if (n.parentElement.closest('pre') || !/\n/.test(n.nodeValue)) continue;
      const v = n.nodeValue.replace(/[ \t]*\r?\n[ \t\r\n]*/g, ' ');
      const parent = n.parentElement;
      // Texte vide entre deux blocs : supprimé
      if (!v.trim() && parent && (parent === tmp || /^(UL|OL|TABLE|TBODY|THEAD|TR|DIV|BLOCKQUOTE)$/.test(parent.tagName))) n.remove();
      else n.nodeValue = v;
    }
    return tmp.innerHTML;
  }

  function loadDocument({ title, html, path, pageSettings, keepWhitespace }) {
    page.innerHTML = keepWhitespace ? window.WriterSanitize.sanitizeHtml(html || '') : normalizeImported(html);
    titleEl.value = title || '';
    state.path = path || null;
    state.page = cleanPage(pageSettings);
    state.dirty = false;
    state.savedAt = null;
    selImg = null;
    placeFrame();
    applyPage();
    setDirty(false);
    $('fileState').textContent = path ? path : 'Nouveau document';
    hist.reset();
    updateStats();
    refreshToolbar();
    renderOutline();
    if (!$('findBar').hidden) runFind(false);
  }

  async function newDocument() {
    if (!(await confirmDiscard())) return;
    loadDocument({ title: '', html: '', path: null });
    titleEl.focus();
    window.ednid?.presence?.(null);
  }

  // Boîte intégrée « modifications non enregistrées » (confirm() n'est pas utilisé dans l'appli).
  // Renvoie 'save', 'discard' ou 'cancel'.
  let asking = false;
  function askUnsaved() {
    return new Promise((resolve) => {
      asking = true;
      const box = $('unsaved');
      const btnSave = $('unsavedSave');
      const btnDiscard = $('unsavedDiscard');
      const btnCancel = $('unsavedCancel');
      box.hidden = false;
      btnSave.focus();
      const finish = (choice) => {
        box.hidden = true;
        asking = false;
        btnSave.removeEventListener('click', onSave);
        btnDiscard.removeEventListener('click', onDiscard);
        btnCancel.removeEventListener('click', onCancel);
        document.removeEventListener('keydown', onKey, true);
        resolve(choice);
      };
      const onSave = () => finish('save');
      const onDiscard = () => finish('discard');
      const onCancel = () => finish('cancel');
      const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); finish('cancel'); } };
      btnSave.addEventListener('click', onSave);
      btnDiscard.addEventListener('click', onDiscard);
      btnCancel.addEventListener('click', onCancel);
      document.addEventListener('keydown', onKey, true);
    });
  }

  // Vrai si l'on peut continuer (document sans modification, enregistré, ou abandonné volontairement)
  async function confirmDiscard() {
    if (asking) return false;
    if (!state.dirty) return true;
    const choice = await askUnsaved();
    if (choice === 'cancel') return false;
    if (choice === 'save') return saveDocument(false);
    // Abandon volontaire : on efface le brouillon pour qu'il ne revienne pas au prochain lancement
    try { await window.app.writeStore(DRAFT, ''); } catch { /* */ }
    return true;
  }

  async function openDocument() {
    if (!(await confirmDiscard())) return;
    let f;
    try {
      f = await window.app.open({
        title: 'Ouvrir un document',
        filters: [
          { name: 'Tous les documents', extensions: ['ewd', 'docx', 'html', 'htm', 'txt'] },
          { name: 'Documents Ednid Writer', extensions: ['ewd'] },
          { name: 'Documents Word', extensions: ['docx'] },
          { name: 'Pages web', extensions: ['html', 'htm'] },
          { name: 'Texte', extensions: ['txt'] },
        ],
      });
    } catch (e) {
      return toast('Impossible d’ouvrir ce fichier : ' + (e.message || e), 'error');
    }
    if (!f) return;
    if (f.docx) {
      loadDocument({ title: baseName(f.name), html: f.html, path: null });
      state.savedAt = null;
      $('fileState').textContent = f.name + ' (importé de Word : « Enregistrer » crée un document Ednid Writer)';
      toast('Document Word importé. Certaines mises en forme (couleurs, polices) peuvent différer.');
      return;
    }
    openFromFile(f.path, f.name, f.text);
  }

  function openFromFile(filePath, name, text) {
    const ext = (name.split('.').pop() || '').toLowerCase();
    try {
      if (ext === 'ewd') {
        const data = JSON.parse(text);
        if (data.format !== FORMAT) throw new Error('pas un document Ednid Writer');
        // Version 1 : HTML écrit sans garder les espaces ; version 2 : la page garde les espaces
        loadDocument({ title: String(data.title || ''), html: data.html || '', path: filePath, pageSettings: data.page, keepWhitespace: (data.version || 1) >= 2 });
      } else if (ext === 'txt') {
        const html = text.split(/\r?\n/).map((l) => `<p>${escapeHtml(l) || '<br>'}</p>`).join('');
        loadDocument({ title: baseName(name), html, path: null, keepWhitespace: true });
      } else {
        const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(text);
        loadDocument({ title: baseName(name), html: body ? body[1] : text, path: null });
      }
      state.savedAt = Date.now();
      setDirty(false);
      rememberRecent(filePath, docTitle());
      toast('Document ouvert.');
    } catch (e) {
      toast('Impossible d’ouvrir ce fichier : ' + (e.message || e), 'error');
    }
  }

  // « Enregistrer » écrit directement dans le fichier ouvert ; sinon (ou « Enregistrer sous ») on demande un nom
  async function saveDocument(saveAs) {
    const content = toEwd();
    let target = state.path;
    try {
      if (!target || saveAs) {
        const r = await window.app.save({
          title: 'Enregistrer le document',
          defaultPath: docTitle() + '.ewd',
          filters: [{ name: 'Documents Ednid Writer', extensions: ['ewd'] }],
          content,
        });
        if (!r) return false;
        target = r;
      } else {
        await window.app.writeFile(target, content);
      }
    } catch (e) {
      toast('Enregistrement impossible : ' + (e.message || e), 'error');
      return false;
    }
    state.path = target;
    state.savedAt = Date.now();
    setDirty(false);
    $('fileState').textContent = target;
    rememberRecent(target, docTitle());
    toast('Enregistré.');
    return true;
  }

  // Rendu autonome du document (export HTML, PDF, impression)
  function standaloneHtml(forPrint) {
    const title = escapeHtml(docTitle());
    const p = state.page;
    const [w, h] = PAPER_CM[p.size];
    const [pw] = p.orientation === 'landscape' ? [h, w] : [w, h];
    const textW = pw - p.margins.left - p.margins.right;
    const bodyCss = forPrint
      ? 'margin:0'
      : `max-width:${textW}cm;margin:40px auto;padding:0 20px`;
    return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:Arial,sans-serif;font-size:12pt;line-height:1.5;color:#1d1f26;white-space:pre-wrap;word-wrap:break-word;tab-size:4;${bodyCss}}
p{margin:0 0 .4em}h1{font-size:24pt;margin:.6em 0 .3em}h2{font-size:18pt;margin:.6em 0 .3em}h3{font-size:14pt;margin:.6em 0 .3em}h4{font-size:12pt;margin:.6em 0 .3em}
h1,h2,h3,h4{page-break-after:avoid}
blockquote{margin:.6em 0;padding:.2em 1em;border-left:3px solid #b9a6ff;color:#444a5a}
pre{font-family:Consolas,"Courier New",monospace;font-size:10.5pt;background:#f3f4f7;padding:8px 10px;border-radius:4px;white-space:pre-wrap}
a{color:#4a3fb8}table{border-collapse:collapse;max-width:100%}td,th{border:1px solid #c9ccd6;padding:4px 8px;vertical-align:top}th{background:#eef0f5;text-align:left}
tr{page-break-inside:avoid}hr{border:0;border-top:1px solid #c9ccd6}
hr.saut-page{border:0;margin:0;height:0;page-break-after:always;break-after:page}
img{max-width:100%;height:auto}img.img-gauche{float:left;margin:0 1em .5em 0}img.img-droite{float:right;margin:0 0 .5em 1em}img.img-centre{display:block;margin:.5em auto}
ul,ol{margin:.2em 0 .4em;padding-left:1.6em}.sommaire{margin:.4em 0 1em}.sommaire p{margin:0 0 .2em}.sommaire-2{padding-left:1.5em}.sommaire-3{padding-left:3em}
${forPrint ? `@page{size:${p.size === 'Letter' ? 'letter' : p.size} ${p.orientation}}` : ''}</style>
</head><body>${documentHtml()}</body></html>`;
  }

  async function exportHtml() {
    const r = await window.app.save({
      title: 'Exporter en HTML',
      defaultPath: docTitle() + '.html',
      filters: [{ name: 'Page web', extensions: ['html'] }],
      content: standaloneHtml(false),
    });
    if (r) toast('Exporté en HTML.');
  }

  async function exportTxt() {
    const r = await window.app.save({
      title: 'Exporter en texte',
      defaultPath: docTitle() + '.txt',
      filters: [{ name: 'Texte', extensions: ['txt'] }],
      content: page.innerText,
    });
    if (r) toast('Exporté en texte.');
  }

  async function exportPdf() {
    try {
      const r = await window.app.exportPdf({ html: standaloneHtml(true), defaultName: docTitle(), page: state.page });
      if (r) toast('PDF créé.');
    } catch (e) { toast('Export PDF impossible : ' + (e.message || e), 'error'); }
  }

  async function exportDocx() {
    try {
      const blocks = await window.WriterDocx.buildModel({ page, textWidthPx: textWidthPx() });
      const r = await window.app.exportDocx({ title: docTitle(), defaultName: docTitle(), page: state.page, blocks });
      if (r) toast('Document Word créé.');
    } catch (e) { toast('Export Word impossible : ' + (e.message || e), 'error'); }
  }

  async function printDocument() {
    try {
      const r = await window.app.print({ html: standaloneHtml(true), page: state.page });
      if (typeof r === 'string') toast('Impression impossible : ' + r, 'error');
    } catch (e) { toast('Impression impossible : ' + (e.message || e), 'error'); }
  }

  // ------------------------------------------------------------------ brouillon automatique
  let draftTimer = null;
  function scheduleDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 1500);
    if (Date.now() - state.presenceAt > 60000) {
      state.presenceAt = Date.now();
      window.ednid?.presence?.({ details: 'Écrit un document', state: docTitle() });
    }
  }
  async function saveDraft() {
    try { await window.app.writeStore(DRAFT, toEwd()); } catch { /* disque plein : on réessaiera */ }
  }

  async function restoreDraft() {
    try {
      const text = await window.app.readStore(DRAFT);
      if (!text) return;
      const data = JSON.parse(text);
      if (data.format !== FORMAT || !data.html) return;
      loadDocument({ title: String(data.title || ''), html: data.html, path: null, pageSettings: data.page, keepWhitespace: (data.version || 1) >= 2 });
      setDirty(true);
      $('fileState').textContent = 'Brouillon restauré';
      toast('Ton dernier brouillon est revenu.');
    } catch { /* pas de brouillon */ }
  }

  // Derniers fichiers (menu « Reprendre » du launcher et liste à l'écran)
  async function rememberRecent(file, title) {
    if (!file) return;
    try {
      const list = JSON.parse((await window.app.readStore(RECENT)) || '[]');
      const next = [{ path: file, title, at: Date.now() }, ...list.filter((r) => r.path !== file)].slice(0, 10);
      await window.app.writeStore(RECENT, JSON.stringify(next));
      if (window.ednid?.resume) window.ednid.resume({ title, subtitle: 'Document Ednid Writer', resume: 'file:' + file });
    } catch { /* */ }
  }

  // Reprendre un document depuis le launcher : jeton « file:<chemin> »
  async function openResume(token) {
    if (typeof token !== 'string' || !token.startsWith('file:')) return;
    const file = token.slice(5);
    if (!/\.ewd$/i.test(file)) return;
    const f = await window.app.readFile(file).catch(() => null);
    if (f) openFromFile(f.path, f.name, f.text);
  }

  // ------------------------------------------------------------------ boutons et raccourcis
  $('btnNew').addEventListener('click', newDocument);
  $('btnOpen').addEventListener('click', openDocument);
  $('btnSave').addEventListener('click', () => saveDocument(false));
  $('btnSaveAs').addEventListener('click', () => saveDocument(true));
  $('btnPrint').addEventListener('click', printDocument);
  $('btnExportPdf').addEventListener('click', exportPdf);
  $('btnExportDocx').addEventListener('click', exportDocx);
  $('btnExportHtml').addEventListener('click', exportHtml);
  $('btnExportTxt').addEventListener('click', exportTxt);

  page.addEventListener('input', () => { normalizeFonts(); scheduleOutline(); placeFrame(); });
  page.addEventListener('keyup', refreshToolbar);
  page.addEventListener('mouseup', refreshToolbar);

  // Touches propres au document
  page.addEventListener('keydown', (e) => {
    const r = selRange();
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const cell = r && closestIn(r.startContainer, 'td, th');
      if (cell) return tabInTable(cell, e.shiftKey);
      if (r && closestIn(r.startContainer, 'li')) return exec(e.shiftKey ? 'outdent' : 'indent');
      if (!e.shiftKey) change(() => document.execCommand('insertText', false, '\t'));
      return;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); insertPageBreak(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selImg && r && r.collapsed && document.activeElement === page && frame.hidden === false) {
      e.preventDefault();
      const img = selImg;
      selImg = null;
      imageAction(img, 'img-suppr');
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'V' || e.key === 'v')) plainNext = true;
    if (painter && e.key === 'Escape') { painter = null; $('btnPainter').classList.remove('active'); }
  });

  document.addEventListener('keydown', (e) => {
    if (dialogOpen || asking) return;
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    const inPage = document.activeElement === page;
    const fire = (fn) => { e.preventDefault(); fn(); };
    if (k === 's' && e.shiftKey) fire(() => saveDocument(true));
    else if (k === 's') fire(() => saveDocument(false));
    else if (k === 'o') fire(openDocument);
    else if (k === 'n') fire(newDocument);
    else if (k === 'p' && e.shiftKey) fire(exportPdf);
    else if (k === 'p') fire(printDocument);
    else if (k === 'f') fire(() => openFind(false));
    else if (k === 'h') fire(() => openFind(true));
    else if (k === 'k') fire(linkDialog);
    else if (k === '0') fire(() => setZoom(1));
    else if (!inPage) return;
    else if (k === 'g' || k === 'b') fire(() => exec('bold'));
    else if (k === 'i') fire(() => exec('italic'));
    else if (k === 'u') fire(() => exec('underline'));
    else if (k === 'e') fire(() => exec('justifyCenter'));
    else if (k === 'j') fire(() => exec('justifyFull'));
    else if (k === 'l' && e.shiftKey) fire(() => exec('justifyLeft'));
    else if (k === 'r' && e.shiftKey) fire(() => exec('justifyRight'));
    else if (k === ' ') fire(() => exec('removeFormat'));
    else if (e.code === 'Equal' || k === '=' || k === '+') fire(() => exec(e.shiftKey ? 'superscript' : 'subscript'));
    else if (k === '>' || (e.shiftKey && e.code === 'Period')) fire(() => setFontSize(nextSize(1)));
    else if (k === '<' || (e.shiftKey && e.code === 'Comma')) fire(() => setFontSize(nextSize(-1)));
  });
  const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72];
  function nextSize(dir) {
    const cur = parseFloat(String($('fontSize').value).replace(',', '.')) || 12;
    if (dir > 0) return SIZES.find((s) => s > cur) || Math.min(400, cur + 10);
    return [...SIZES].reverse().find((s) => s < cur) || Math.max(1, cur - 1);
  }

  // Fermer la fenêtre : on demande confirmation si le document n'est pas enregistré
  window.addEventListener('beforeunload', () => { saveDraft(); });
  window.app.onCloseRequest(async () => {
    if (await confirmDiscard()) window.app.closeNow();
  });

  // ------------------------------------------------------------------ démarrage
  (async function init() {
    await window.EdnidUI?.init({ accentVars: ['--accent'], softVar: '--accent-soft', accountEl: $('ednidAccount') });
    try {
      const s = JSON.parse((await window.app.readStore(SETTINGS)) || '{}');
      if (s.zoom) setZoom(s.zoom);
      if (s.outline) { $('outline').hidden = false; $('btnOutline').classList.add('active'); }
    } catch { /* réglages par défaut */ }
    window.ednid?.on('resume-open', openResume);
    try { await openResume(await window.ednid?.takeResume()); } catch { /* */ }
    if (!state.path) await restoreDraft();
    if (!page.innerHTML && !state.path) loadDocument({ title: '', html: '', path: null });
    applyPage();
    updateStats();
    refreshToolbar();
  })();
})();
