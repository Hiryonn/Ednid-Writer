'use strict';
// Export Word : le fichier produit est un vrai .docx (zip) avec en-tête, pied de page et tableau.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDocx } = require('../src/docx-export.js');

test('export Word : document complet', async () => {
  const buf = await buildDocx({
    title: 'Essai',
    page: { size: 'A4', orientation: 'landscape', margins: { top: 2, right: 2, bottom: 2, left: 2 }, header: 'En-tête', pageNumbers: true },
    blocks: [
      { t: 'p', style: 'h1', runs: [{ text: 'Titre' }] },
      { t: 'p', align: 'center', lineHeight: 1.5, runs: [{ text: 'gras', b: true }, { text: '\tsuite', color: 'FF0000' }, { br: true }, { text: 'lien', href: 'https://exemple.fr' }] },
      { t: 'p', list: { kind: 'ol', level: 0, instance: 1 }, runs: [{ text: 'un' }] },
      { t: 'pagebreak' },
      { t: 'table', rows: [[{ th: true, blocks: [{ t: 'p', runs: [{ text: 'A' }] }] }, { blocks: [] }]] },
    ],
  });
  assert.equal(buf.slice(0, 2).toString(), 'PK');
  assert.ok(buf.length > 3000);
});

test('export Word : document vide', async () => {
  const buf = await buildDocx({ blocks: [] });
  assert.equal(buf.slice(0, 2).toString(), 'PK');
});
