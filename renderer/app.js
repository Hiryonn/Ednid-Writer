'use strict';
// Ednid Writer : éditeur de documents. Format de fichier : .ewd (JSON : titre + HTML).
(function () {
  const $ = (id) => document.getElementById(id);
  const page = $('page');
  const titleEl = $('docTitle');
  const FORMAT = 'ednid-writer';
  const DRAFT = 'writer-brouillon.json';
  const RECENT = 'writer-recent.json';

  const state = {
    path: null,          // fichier .ewd courant (null = nouveau document)
    dirty: false,        // modifications non enregistrées
    savedAt: null,
    presenceAt: 0,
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
  const baseName = (p) => (p ? p.split(/[\\/]/).pop().replace(/\.(ewd|html?|txt)$/i, '') : '');

  function docTitle() {
    return titleEl.value.trim() || 'Sans titre';
  }

  function setDirty(v) {
    state.dirty = v;
    $('saveState').textContent = v ? 'Modifié' : (state.savedAt ? 'Enregistré' : '');
  }

  function updateStats() {
    const text = page.innerText.replace(/ /g, ' ');
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    const chars = text.replace(/\s/g, '').length;
    $('stats').textContent = `${words} mot${words > 1 ? 's' : ''} · ${chars} caractère${chars > 1 ? 's' : ''}`;
  }

  // ------------------------------------------------------------------ mise en forme
  function exec(cmd, value) {
    page.focus();
    document.execCommand(cmd, false, value ?? null);
    onEdit();
  }

  function onEdit() {
    setDirty(true);
    updateStats();
    scheduleDraft();
  }

  function refreshToolbar() {
    for (const b of document.querySelectorAll('.toolbar [data-cmd]')) {
      const cmd = b.dataset.cmd;
      if (['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList',
        'justifyLeft', 'justifyCenter', 'justifyRight', 'justifyFull'].includes(cmd)) {
        let on = false;
        try { on = document.queryCommandState(cmd); } catch { /* */ }
        b.classList.toggle('active', !!on);
      }
    }
    // Style du paragraphe courant
    const sel = window.getSelection();
    if (sel && sel.anchorNode) {
      let n = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
      while (n && n !== page && !/^(P|H1|H2|H3|BLOCKQUOTE|DIV|LI)$/.test(n.tagName)) n = n.parentElement;
      const tag = n && n !== page ? n.tagName : 'P';
      const want = { H1: 'h1', H2: 'h2', H3: 'h3', BLOCKQUOTE: 'blockquote' }[tag] || 'p';
      $('blockStyle').value = want;
    }
  }

  document.addEventListener('selectionchange', () => {
    if (document.activeElement === page) refreshToolbar();
  });

  // Les boutons ne prennent pas le focus : la sélection reste dans le document
  document.querySelectorAll('.toolbar button, .toolbar select').forEach((b) => b.addEventListener('mousedown', (e) => {
    if (b.tagName === 'BUTTON') e.preventDefault();
  }));
  document.querySelectorAll('.toolbar [data-cmd]').forEach((b) => b.addEventListener('click', () => exec(b.dataset.cmd)));

  $('fontFace').addEventListener('change', (e) => exec('fontName', e.target.value));
  $('fontSize').addEventListener('change', (e) => exec('fontSize', e.target.value));
  $('blockStyle').addEventListener('change', (e) => exec('formatBlock', '<' + e.target.value + '>'));
  $('foreColor').addEventListener('input', (e) => exec('foreColor', e.target.value));
  $('hiliteColor').addEventListener('input', (e) => {
    // Le surlignage passe par le CSS (background-color) pour être conservé à l'enregistrement
    page.focus();
    document.execCommand('styleWithCSS', false, true);
    document.execCommand('hiliteColor', false, e.target.value);
    document.execCommand('styleWithCSS', false, false);
    onEdit();
  });

  // Coller : texte seul (pas de mise en forme venue d'un site web)
  page.addEventListener('paste', (e) => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData('text/plain');
    if (text) document.execCommand('insertText', false, text);
  });

  // Lien : petite boîte intégrée (window.prompt n'existe pas dans l'appli)
  $('btnLink').addEventListener('mousedown', (e) => e.preventDefault());
  $('btnLink').addEventListener('click', () => {
    const sel = window.getSelection();
    const saved = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    if (!saved || saved.collapsed) return toast('Sélectionne d’abord le texte à transformer en lien.', 'error');
    const box = document.createElement('div');
    box.className = 'toast';
    box.style.bottom = '50%';
    box.innerHTML = '<div style="margin-bottom:6px">Adresse du lien (https://…)</div>';
    const input = document.createElement('input');
    input.placeholder = 'https://';
    input.style.cssText = 'width:320px;padding:5px 8px;border-radius:6px;border:1px solid var(--line);background:var(--bg-2)';
    const ok = document.createElement('button');
    ok.textContent = 'Ajouter';
    ok.style.marginLeft = '6px';
    box.append(input, ok);
    document.body.appendChild(box);
    input.focus();
    const close = () => box.remove();
    ok.onclick = () => {
      const url = input.value.trim();
      close();
      if (!/^https?:\/\//i.test(url)) return toast('Le lien doit commencer par https://', 'error');
      page.focus();
      sel.removeAllRanges();
      sel.addRange(saved);
      exec('createLink', url);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok.click(); if (e.key === 'Escape') close(); });
  });

  // ------------------------------------------------------------------ fichiers
  function documentHtml() {
    return page.innerHTML;
  }

  function toEwd() {
    return JSON.stringify({ format: FORMAT, version: 1, title: docTitle(), html: documentHtml() }, null, 2);
  }

  function loadDocument({ title, html, path }) {
    page.innerHTML = window.WriterSanitize.sanitizeHtml(html || '');
    titleEl.value = title || '';
    state.path = path || null;
    state.dirty = false;
    state.savedAt = null;
    setDirty(false);
    $('fileState').textContent = path ? path : 'Nouveau document';
    updateStats();
    refreshToolbar();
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
    const f = await window.app.open({
      title: 'Ouvrir un document',
      filters: [{ name: 'Documents Ednid Writer', extensions: ['ewd'] }, { name: 'Pages web', extensions: ['html', 'htm'] }, { name: 'Texte', extensions: ['txt'] }],
    });
    if (!f) return;
    openFromFile(f.path, f.name, f.text);
  }

  function openFromFile(filePath, name, text) {
    const ext = (name.split('.').pop() || '').toLowerCase();
    try {
      if (ext === 'ewd') {
        const data = JSON.parse(text);
        if (data.format !== FORMAT) throw new Error('pas un document Ednid Writer');
        loadDocument({ title: String(data.title || ''), html: data.html || '', path: filePath });
      } else if (ext === 'txt') {
        const html = text.split(/\r?\n/).map((l) => `<p>${escapeHtml(l) || '<br>'}</p>`).join('');
        loadDocument({ title: baseName(name), html, path: null });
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

  // Rendu d'un export HTML autonome (sans l'interface)
  function standaloneHtml() {
    const title = escapeHtml(docTitle());
    return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:Arial,sans-serif;font-size:12pt;line-height:1.5;max-width:800px;margin:40px auto;color:#1d1f26;padding:0 20px}
h1{font-size:24pt}h2{font-size:18pt}h3{font-size:14pt}blockquote{margin:.6em 0;padding:.2em 1em;border-left:3px solid #b9a6ff;color:#444a5a}
a{color:#4a3fb8}td,th{border:1px solid #c9ccd6;padding:4px 8px}table{border-collapse:collapse}hr{border:0;border-top:1px solid #c9ccd6}</style>
</head><body>${documentHtml()}</body></html>`;
  }

  async function exportHtml() {
    const r = await window.app.save({
      title: 'Exporter en HTML',
      defaultPath: docTitle() + '.html',
      filters: [{ name: 'Page web', extensions: ['html'] }],
      content: standaloneHtml(),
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
    const r = await window.app.exportPdf({ html: standaloneHtml(), defaultName: docTitle() });
    if (r) toast('PDF créé.');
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
      loadDocument({ title: String(data.title || ''), html: data.html, path: null });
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
  $('btnExportPdf').addEventListener('click', exportPdf);
  $('btnExportHtml').addEventListener('click', exportHtml);
  $('btnExportTxt').addEventListener('click', exportTxt);

  titleEl.addEventListener('input', () => { onEdit(); });
  page.addEventListener('input', onEdit);
  page.addEventListener('keyup', refreshToolbar);
  page.addEventListener('mouseup', refreshToolbar);

  document.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (!(e.ctrlKey || e.metaKey)) return;
    if (k === 's' && e.shiftKey) { e.preventDefault(); saveDocument(true); }
    else if (k === 's') { e.preventDefault(); saveDocument(false); }
    else if (k === 'o') { e.preventDefault(); openDocument(); }
    else if (k === 'n') { e.preventDefault(); newDocument(); }
    else if (k === 'p') { e.preventDefault(); exportPdf(); }
    else if (k === 'g' && document.activeElement === page) { e.preventDefault(); exec('bold'); }
  });

  // Fermer la fenêtre : on demande confirmation si le document n'est pas enregistré
  window.addEventListener('beforeunload', () => { saveDraft(); });
  window.app.onCloseRequest(async () => {
    if (await confirmDiscard()) window.app.closeNow();
  });

  // ------------------------------------------------------------------ démarrage
  (async function init() {
    await window.EdnidUI?.init({ accentVars: ['--accent'], softVar: '--accent-soft', accountEl: $('ednidAccount') });
    window.ednid?.on('resume-open', openResume);
    try { await openResume(await window.ednid?.takeResume()); } catch { /* */ }
    await restoreDraft();
    if (!page.innerHTML) loadDocument({ title: '', html: '', path: null });
    updateStats();
    refreshToolbar();
  })();
})();
