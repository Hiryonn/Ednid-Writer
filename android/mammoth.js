// mammoth pour navigateur : il ne sait pas ouvrir un fichier par son chemin, on lui donne le contenu.
'use strict';
const fs = require('fs');
const mammoth = require('mammoth/mammoth.browser.min.js');
module.exports = {
  ...mammoth,
  convertToHtml: ({ path }, options) => mammoth.convertToHtml({ arrayBuffer: Uint8Array.from(fs.readFileSync(path)).buffer }, options),
};
