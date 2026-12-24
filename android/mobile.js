'use strict';
// Ednid Writer sur téléphone : menu ⋮, options d'image et de tableau, touche Retour.
(() => {
  const $ = (id) => document.getElementById(id);
  const round = (d, label, run) => {
    const b = document.createElement('button');
    b.className = 'm-rond';
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
    b.setAttribute('aria-label', label);
    b.addEventListener('mousedown', (e) => e.preventDefault()); // garde la sélection
    b.addEventListener('click', run);
    return b;
  };

  // Un fichier choisi sur Android s'appelle /documents/3/budget.esheet : on ne montre que son nom
  new MutationObserver(() => {
    const el = $('fileState');
    const name = el.textContent.replace(/\/documents\/\d+\//, '');
    if (name !== el.textContent) el.textContent = name;
  }).observe($('fileState'), { childList: true, characterData: true, subtree: true });

  // Les boutons du haut deviennent un menu ⋮
  const menu = document.querySelector('.menu');
  const more = round('<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>', 'Menu', () => menu.classList.toggle('ouvert'));
  const save = round('<path d="M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6"/>', 'Enregistrer', () => $('btnSave').click());
  document.querySelector('.topbar').append(save, more);
  document.addEventListener('click', (e) => {
    if (!more.contains(e.target)) setTimeout(() => menu.classList.remove('ouvert'), 0);
  });

  // Clic droit sur PC : ici, un bouton apparaît quand le curseur est dans un tableau ou qu'une image est choisie
  const page = $('page');
  let target = null;
  const options = round('<rect x="4" y="5" width="16" height="14" rx="1.5"/><path d="M4 10h16M10 5v14"/>', 'Options de l\'image ou du tableau', () => {
    if (!target || !target.isConnected) return;
    const r = target.getBoundingClientRect();
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5 }));
  });
  options.hidden = true;
  save.before(options);
  const look = (el) => {
    const node = el && (el.nodeType === 1 ? el : el.parentElement);
    target = node && page.contains(node) ? node.closest('img, td, th') : null;
    options.hidden = !target;
  };
  page.addEventListener('click', (e) => { if (e.target.tagName === 'IMG') look(e.target); });
  document.addEventListener('selectionchange', () => {
    const s = getSelection();
    if (s.rangeCount && page.contains(s.anchorNode)) look(s.anchorNode);
  });

  $('outlineList').addEventListener('click', () => $('btnOutline').click()); // le volet couvre le texte
  if (!$('outline').hidden) $('btnOutline').click();

  window.ednidRetour = () => {
    if (menu.classList.contains('ouvert')) { menu.classList.remove('ouvert'); return true; }
    if (!$('unsaved').hidden) { $('unsavedCancel').click(); return true; }
    if (!$('dialog').hidden) { $('dialogCancel').click(); return true; }
    if (!$('findBar').hidden) { $('findClose').click(); return true; }
    if (!$('outline').hidden) { $('btnOutline').click(); return true; }
    return false;
  };
})();
