'use strict';
// Processus principal d'Ednid Writer. Même structure pour les 4 logiciels :
// fenêtre, boîtes de dialogue (ouvrir / enregistrer), export PDF, petit stockage,
// lien avec le launcher Ednid Factory (compte, thème, Reprendre, succès).
const { app, BrowserWindow, ipcMain, dialog, nativeImage, shell, Menu } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ednidLink = require('./src/ednid-link');

const APP_NAME = require('./package.json').productName;
app.setName(APP_NAME);

let win = null;
const getWindow = () => win;

// Une seule fenêtre : un second lancement (ex. « Reprendre » du launcher) ramène celle-ci
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    ednid.handleArgv(argv);
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 760,
    minHeight: 480,
    title: APP_NAME,
    backgroundColor: '#1b1c22',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Correcteur orthographique en français (Windows / Linux ; macOS suit la langue du système)
  try { win.webContents.session.setSpellCheckerLanguages(['fr']); } catch { /* langue absente */ }
  win.webContents.on('context-menu', (_e, params) => setTimeout(() => showContextMenu(params), 15));
  // La fermeture passe par la page, qui vérifie les modifications non enregistrées
  win.on('close', (e) => {
    if (allowClose || !win) return;
    e.preventDefault();
    win.webContents.send('app:close-request');
  });
  win.on('closed', () => { win = null; });
}

let allowClose = false;
ipcMain.handle('app:close-now', () => {
  allowClose = true;
  if (win) win.close();
  return true;
});

// ------------------------------------------------------------------ menu clic droit
// La page signale juste avant ce qui se trouve sous la souris (tableau, image).
let ctxInfo = { table: false, image: false };
ipcMain.on('ctx:info', (_e, info) => { ctxInfo = { table: !!info?.table, image: !!info?.image }; });
const sendAction = (a) => win && win.webContents.send('ctx:action', a);

function showContextMenu(params) {
  if (!win) return;
  const t = [];
  if (params.misspelledWord) {
    const sugg = (params.dictionarySuggestions || []).slice(0, 6);
    for (const s of sugg) t.push({ label: s, click: () => win.webContents.replaceMisspelling(s) });
    if (!sugg.length) t.push({ label: 'Aucune suggestion', enabled: false });
    t.push({ label: `Ajouter « ${params.misspelledWord} » au dictionnaire`, click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) });
    t.push({ type: 'separator' });
  }
  if (params.isEditable) {
    if (ctxInfo.image) {
      t.push({
        label: 'Image', submenu: [
          { label: 'Largeur 25 %', click: () => sendAction('img-25') },
          { label: 'Largeur 50 %', click: () => sendAction('img-50') },
          { label: 'Largeur 75 %', click: () => sendAction('img-75') },
          { label: 'Largeur 100 %', click: () => sendAction('img-100') },
          { label: 'Taille d’origine', click: () => sendAction('img-auto') },
          { type: 'separator' },
          { label: 'Aligner à gauche (texte autour)', click: () => sendAction('img-gauche') },
          { label: 'Centrer', click: () => sendAction('img-centre') },
          { label: 'Aligner à droite (texte autour)', click: () => sendAction('img-droite') },
          { type: 'separator' },
          { label: 'Supprimer l’image', click: () => sendAction('img-suppr') },
        ],
      });
    }
    if (ctxInfo.table) {
      t.push({
        label: 'Tableau', submenu: [
          { label: 'Insérer une ligne au-dessus', click: () => sendAction('row-above') },
          { label: 'Insérer une ligne en dessous', click: () => sendAction('row-below') },
          { label: 'Insérer une colonne à gauche', click: () => sendAction('col-left') },
          { label: 'Insérer une colonne à droite', click: () => sendAction('col-right') },
          { type: 'separator' },
          { label: 'Supprimer la ligne', click: () => sendAction('row-del') },
          { label: 'Supprimer la colonne', click: () => sendAction('col-del') },
          { label: 'Supprimer le tableau', click: () => sendAction('table-del') },
          { type: 'separator' },
          { label: 'Ligne d’en-tête (activer / désactiver)', click: () => sendAction('table-head') },
          { label: 'Couleur de fond de la cellule…', click: () => sendAction('cell-bg') },
        ],
      });
    }
    if (ctxInfo.image || ctxInfo.table) t.push({ type: 'separator' });
    t.push(
      { label: 'Couper', role: 'cut', enabled: params.editFlags.canCut },
      { label: 'Copier', role: 'copy', enabled: params.editFlags.canCopy },
      { label: 'Coller', role: 'paste', enabled: params.editFlags.canPaste },
      { label: 'Coller sans mise en forme', click: () => sendAction('paste-plain'), enabled: params.editFlags.canPaste },
      { type: 'separator' },
      { label: 'Tout sélectionner', role: 'selectAll' },
    );
  } else if (params.selectionText) {
    t.push({ label: 'Copier', role: 'copy' });
  }
  ctxInfo = { table: false, image: false };
  if (t.length) Menu.buildFromTemplate(t).popup({ window: win });
}

const ednid = ednidLink.bindElectron({ ipcMain, getWindow, nativeImage });

// Dossier des données du logiciel (notes, brouillons, réglages) : noms de fichiers contrôlés
const storeFile = (name) => {
  if (!/^[a-z0-9-]{1,40}\.json$/.test(String(name || ''))) throw new Error('nom de fichier refusé');
  return path.join(app.getPath('userData'), name);
};

// Fichiers de l'utilisateur : on ne lit / n'écrit que des chemins choisis dans une boîte de
// dialogue (ou rouverts depuis « Reprendre ») pendant cette session.
const approved = new Set();
const DOC_EXT = /\.(ewd|html?|txt)$/i;
ipcMain.handle('file:read', (_e, file) => {
  if (typeof file !== 'string' || !DOC_EXT.test(file) || !fs.existsSync(file)) throw new Error('fichier refusé');
  approved.add(file);
  return { path: file, name: path.basename(file), text: fs.readFileSync(file, 'utf8') };
});
ipcMain.handle('file:write', (_e, file, text) => {
  if (typeof file !== 'string' || !approved.has(file)) throw new Error('enregistrement refusé : utilise « Enregistrer sous »');
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, String(text ?? ''), 'utf8');
  fs.renameSync(tmp, file); // écriture atomique
  return true;
});

ipcMain.handle('store:read', (_e, name) => {
  try { return fs.readFileSync(storeFile(name), 'utf8'); } catch { return null; }
});
ipcMain.handle('store:write', (_e, name, text) => {
  const file = storeFile(name);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, String(text), 'utf8');
  fs.renameSync(tmp, file); // écriture atomique : pas de fichier à moitié écrit
  return true;
});

// Ouvrir un fichier texte : renvoie { path, name, text } ou null
ipcMain.handle('dialog:open', async (_e, opts = {}) => {
  const r = await dialog.showOpenDialog(win, {
    title: opts.title || 'Ouvrir',
    properties: ['openFile'],
    filters: opts.filters || [{ name: 'Tous les fichiers', extensions: ['*'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const file = r.filePaths[0];
  if (/\.docx$/i.test(file)) {
    // Document Word : converti en HTML (le document devient un nouveau document Ednid Writer)
    const mammoth = require('mammoth');
    const res = await mammoth.convertToHtml({ path: file }, { styleMap: ['p[style-name=\'Quote\'] => blockquote:fresh', 'p[style-name=\'Citation\'] => blockquote:fresh'] });
    return { path: file, name: path.basename(file), html: res.value, docx: true };
  }
  approved.add(file);
  return { path: file, name: path.basename(file), text: fs.readFileSync(file, 'utf8') };
});

// Choisir une image à insérer : renvoie une adresse data: (l'image est intégrée au document)
const IMG_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };
ipcMain.handle('dialog:image', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Insérer une image',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: Object.keys(IMG_MIME) }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const file = r.filePaths[0];
  const mime = IMG_MIME[path.extname(file).slice(1).toLowerCase()];
  if (!mime) throw new Error('format d’image non pris en charge');
  const size = fs.statSync(file).size;
  if (size > 15 * 1024 * 1024) throw new Error('image trop lourde (15 Mo au maximum)');
  return { name: path.basename(file), url: `data:${mime};base64,` + fs.readFileSync(file).toString('base64') };
});

// Export Word (.docx)
ipcMain.handle('export:docx', async (_e, model = {}) => {
  const { buildDocx } = require('./src/docx-export');
  const buf = await buildDocx(model);
  const r = await dialog.showSaveDialog(win, {
    title: 'Exporter en Word',
    defaultPath: (model.defaultName || 'Sans titre') + '.docx',
    filters: [{ name: 'Document Word', extensions: ['docx'] }],
  });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, buf);
  return r.filePath;
});

// Enregistrer un texte : renvoie le chemin choisi, ou null si annulé
ipcMain.handle('dialog:save', async (_e, opts = {}) => {
  const r = await dialog.showSaveDialog(win, {
    title: opts.title || 'Enregistrer',
    defaultPath: opts.defaultPath || opts.defaultName || 'Sans titre',
    filters: opts.filters || [{ name: 'Tous les fichiers', extensions: ['*'] }],
  });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, opts.content ?? '', 'utf8');
  approved.add(r.filePath);
  return r.filePath;
});

// Enregistrer un fichier déjà en mémoire (base64), ex. un export PNG ou CSV
ipcMain.handle('dialog:save-base64', async (_e, opts = {}) => {
  const r = await dialog.showSaveDialog(win, {
    title: opts.title || 'Enregistrer',
    defaultPath: opts.defaultName || 'Sans titre',
    filters: opts.filters || [{ name: 'Tous les fichiers', extensions: ['*'] }],
  });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, Buffer.from(opts.base64 || '', 'base64'));
  return r.filePath;
});

// ------------------------------------------------------------------ PDF et impression
// La page est rendue dans une fenêtre cachée (fichier temporaire : les images intégrées
// peuvent dépasser la taille maximale d'une adresse data:).
const PAPER = { A4: 'A4', A5: 'A5', Letter: 'Letter' };
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cmNum = (v, def) => (Number.isFinite(+v) && +v >= 0 && +v < 10 ? +v : def);

function pageOptions(page = {}) {
  const m = page.margins || {};
  return {
    size: PAPER[page.size] || 'A4',
    landscape: page.orientation === 'landscape',
    margins: { top: cmNum(m.top, 2.5), right: cmNum(m.right, 2.5), bottom: cmNum(m.bottom, 2.5), left: cmNum(m.left, 2.5) },
    header: String(page.header || '').slice(0, 300),
    footer: String(page.footer || '').slice(0, 300),
    pageNumbers: !!page.pageNumbers,
  };
}

async function withHiddenPage(html, fn) {
  const tmp = path.join(os.tmpdir(), `ednid-writer-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(tmp, String(html || ''), 'utf8');
  const hidden = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    await hidden.loadFile(tmp);
    return await fn(hidden);
  } finally {
    hidden.destroy();
    fs.rm(tmp, { force: true }, () => {});
  }
}

ipcMain.handle('export:pdf', async (_e, opts = {}) => {
  const p = pageOptions(opts.page);
  const inch = (c) => c / 2.54;
  const band = (text, extra) => {
    const lines = text ? text.split(/\r?\n/).map(escHtml).join('<br>') : '';
    return `<div style="font-family:Arial,sans-serif;font-size:9px;color:#666b7a;width:100%;text-align:center;padding:0 ${p.margins.right}cm 0 ${p.margins.left}cm">${lines}${extra || ''}</div>`;
  };
  const showBands = !!(p.header || p.footer || p.pageNumbers);
  const pdf = await withHiddenPage(opts.html, (hidden) => hidden.webContents.printToPDF({
    printBackground: true,
    pageSize: p.size,
    landscape: p.landscape,
    margins: { top: inch(p.margins.top), bottom: inch(p.margins.bottom), left: inch(p.margins.left), right: inch(p.margins.right) },
    displayHeaderFooter: showBands,
    headerTemplate: band(p.header),
    footerTemplate: band(p.footer, p.pageNumbers ? `${p.footer ? '<br>' : ''}Page <span class="pageNumber"></span> / <span class="totalPages"></span>` : ''),
  }));
  const r = await dialog.showSaveDialog(win, {
    title: 'Exporter en PDF',
    defaultPath: (opts.defaultName || 'Sans titre') + '.pdf',
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, pdf);
  return r.filePath;
});

// Imprimer : boîte d'impression de Windows (choix de l'imprimante, des pages, du nombre de copies)
ipcMain.handle('print', async (_e, opts = {}) => {
  const p = pageOptions(opts.page);
  const px = (c) => Math.round((c / 2.54) * 96);
  return withHiddenPage(opts.html, (hidden) => new Promise((resolve) => {
    hidden.webContents.print({
      silent: false,
      printBackground: true,
      pageSize: p.size,
      landscape: p.landscape,
      margins: { marginType: 'custom', top: px(p.margins.top), bottom: px(p.margins.bottom), left: px(p.margins.left), right: px(p.margins.right) },
      header: p.header || undefined,
      footer: p.footer || undefined,
    }, (ok, reason) => resolve(ok ? true : (reason === 'cancelled' ? null : String(reason || 'échec'))));
  }));
});

ipcMain.handle('shell:reveal', (_e, file) => {
  if (typeof file === 'string' && fs.existsSync(file)) shell.showItemInFolder(file);
  return true;
});
ipcMain.handle('app:info', () => ({ name: APP_NAME, version: app.getVersion() }));

// Menu de l'application (caché, mais ses raccourcis restent actifs). On remplace le menu par
// défaut d'Electron : il rechargeait la page avec Ctrl+R / Ctrl+Maj+R (perte du document) et
// son « Annuler » court-circuitait l'historique d'Ednid Writer. Ctrl+Z / Ctrl+Y sont gérés par la page.
function buildAppMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [
      { label: app.name, submenu: [{ role: 'hide', label: 'Masquer' }, { role: 'hideOthers', label: 'Masquer les autres' }, { role: 'unhide', label: 'Tout afficher' }, { type: 'separator' }, { role: 'quit', label: 'Quitter' }] },
    ] : []),
    {
      label: 'Édition',
      submenu: [
        { label: 'Couper', role: 'cut' },
        { label: 'Copier', role: 'copy' },
        { label: 'Coller', role: 'paste' },
        { label: 'Tout sélectionner', role: 'selectAll' },
      ],
    },
    {
      label: 'Affichage',
      submenu: [
        { label: 'Plein écran', role: 'togglefullscreen' },
        { label: 'Outils de développement', role: 'toggleDevTools', accelerator: 'Ctrl+Shift+I' },
      ],
    },
  ]));
}

// Ouvrir un lien du document dans le navigateur (Ctrl+clic)
ipcMain.handle('shell:open-external', (_e, url) => {
  if (typeof url === 'string' && /^(https?:\/\/|mailto:)/i.test(url)) shell.openExternal(url);
  return true;
});

app.whenReady().then(() => {
  buildAppMenu();
  createWindow();
  // Lancé depuis le launcher avec « Reprendre » : on envoie la demande une fois la page chargée
  win.webContents.once('did-finish-load', () => ednid.handleArgv(process.argv));
});

app.on('window-all-closed', () => app.quit()); // une seule fenêtre : on quitte aussi sur Mac
