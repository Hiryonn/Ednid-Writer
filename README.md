# Ednid Writer

Traitement de texte dans l'esprit de Word : mise en forme, tableaux, images, mise en page, import et export Word et PDF.

## Fonctions

- Mise en forme : police, taille en points, gras, italique, souligné, barré, exposant, indice, casse, couleurs, surlignage, reproduire la mise en forme.
- Paragraphes : titres 1 à 4, citation, code, listes, retraits, alignements, interligne.
- Insertion : tableaux, images (intégrées au document), liens, saut de page, ligne, table des matières, date, caractères spéciaux.
- Rechercher / remplacer, volet Plan, zoom, correcteur orthographique français (clic droit).
- Mise en page : format, orientation, marges, en-tête, pied de page, numéros de page.
- Fichiers `.ewd` (format Ednid Writer, version 2 avec la mise en page), sauvegarde automatique du brouillon.
- Ouvre `.ewd`, `.docx`, `.html`, `.txt`. Exporte en PDF, Word (.docx), HTML et texte. Impression.
- Annuler / rétablir maison (`renderer/vendor/historique.js`, partagé avec Sheets et Notes).

## Organisation

- `main.js` : fenêtre, fichiers, PDF, impression, menu clic droit, correcteur, import Word (mammoth).
- `src/docx-export.js` : export Word (bibliothèque docx) à partir de la description du document.
- `renderer/docx-model.js` : la page décrit son contenu (paragraphes, tableaux, images) pour l'export Word.
- `renderer/app.js` : l'éditeur. `renderer/sanitize.js` : nettoyage du HTML ouvert ou collé.

## Développer

```
npm install
npm start
npm test
```

## Tests

- `npm test` lance les tests Node. Le test du nettoyage HTML (`renderer/sanitize.js`) utilise le DOM du navigateur : il est ignoré sous Node et doit être vérifié dans Chrome.

## Fermeture et modifications

- Fermer la fenêtre, ouvrir ou créer un document alors que des modifications ne sont pas enregistrées affiche une boîte : Enregistrer, Ne pas enregistrer, ou Annuler.
- Le brouillon automatique reste disponible tant que le document n'a pas été abandonné volontairement.

## Publier

Même procédure que les autres logiciels Ednid Factory : `publier-logiciel.bat` depuis ce dossier.
