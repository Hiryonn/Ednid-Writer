'use strict';
// Le nettoyage HTML utilise DOMParser (navigateur). Sous Node ce test est ignoré ;
// il est exécuté dans Chrome (voir README, section « Tests »).
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../renderer/sanitize.js');
const hasDom = typeof DOMParser !== 'undefined';

test('le nettoyage retire scripts, images et liens javascript:', { skip: !hasDom && 'DOMParser absent (lancer dans Chrome)' }, () => {
  const out = S.sanitizeHtml('<p>a<script>x</script><a href="javascript:alert(1)">b</a><img src=x onerror=1></p>');
  assert.ok(!out.includes('<script'));
  assert.ok(!out.includes('javascript:'));
  assert.ok(!out.includes('onerror'));
});

test('les valeurs de style non sûres (initial, inherit) sont écartées', { skip: !hasDom && 'DOMParser absent (lancer dans Chrome)' }, () => {
  const out = S.sanitizeHtml('<span style="background-color: initial">c</span>');
  assert.ok(!out.includes('initial'));
});

test('texte brut et comptage de mots', () => {
  assert.equal(S.countWords('Un deux trois'), 3);
});
