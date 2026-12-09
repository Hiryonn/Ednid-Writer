# Ednid Writer

Traitement de texte dans l'esprit de Word : mise en forme, titres, listes, export PDF.

## Fonctions

- Mise en forme : police, taille, gras, italique, souligné, barré, couleurs, titres, citations, listes.
- Fichiers `.ewd` (format Ednid Writer), sauvegarde automatique du brouillon.
- Export en PDF, HTML et texte brut. Reprise depuis le launcher Ednid Factory.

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
