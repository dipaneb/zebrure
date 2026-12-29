# Zébrure

*Alternative to the government website FiligraneFacile. Nothing leaves your computer.*

Un site pour ajouter un filigrane à ses pièces d'identité et justificatifs avant de les envoyer. Les fichiers sont traités dans le navigateur et ne quittent pas l'appareil.

**Site : https://dipaneb.github.io/zebrure/**

![L'interface de Zébrure avec un bulletin de paie fictif filigrané](docs/capture.png)

Projet indépendant, sans lien avec l'État ni avec le service public FiligraneFacile, dont il reprend l'idée mais ni le code ni l'apparence.

## Fonctions

- PDF, JPG, PNG, HEIC (iPhone), WebP, TIFF, GIF et BMP ; AVIF si le navigateur sait le lire.
- Lots de fichiers, réordonnables. Les résultats sortent dans l'ordre de la liste, un par un, en ZIP ou réunis dans un seul PDF.
- Aperçu de toutes les pages, comparaison avec l'original et agrandissement du résultat final.
- Exemples de textes selon l'usage : location, banque, emploi, administration, vente.
- Options avancées : taille du texte, qualité, sortie en JPG, noms des fichiers.
- Fonctionne sans connexion après la première visite.
- Limites : 100 Mo et 200 pages par fichier, 120 caractères de texte.

## Pourquoi pas de serveur

Un service qui reçoit des pièces d'identité doit les protéger pendant l'envoi, le traitement et la suppression. Ici, il n'y a rien à protéger : le moteur est écrit en Rust, compilé en WebAssembly, et s'exécute chez l'utilisateur. Le site n'est qu'un ensemble de fichiers statiques.

| Dossier | Rôle |
| --- | --- |
| `crates/zebrure` | Moteur : lecture, filigrane, écriture du PDF. Sans code `unsafe`. |
| `crates/zebrure-wasm` | Pont vers JavaScript. |
| `web` | Interface en TypeScript, sans framework. |

## Sécurité

- **Aucun envoi.** Une politique de sécurité (CSP) interdit à la page de joindre un autre site. Les workers qui lisent les documents sont démarrés depuis un blob pour hériter de cette politique. Un test vérifie les deux.
- **Métadonnées supprimées.** Le fichier est réécrit de zéro. Auteur, dates, position GPS et modèle de téléphone ne sont pas recopiés, et le site annonce ce qu'il a trouvé.
- **Fichiers piégés.** Les tailles sont limitées avant décodage. Un fichier qui fait planter ou bloque le moteur est isolé, et le worker est remplacé. Un test soumet au moteur des milliers de fichiers abîmés au hasard.
- **Perte signalée.** Si un champ de formulaire, une image ou une police ne peut pas être reproduit, l'aperçu le dit.

### Ce que le filigrane bloque

`crates/zebrure/tests/attacks.rs` rejoue les attaques simples à chaque modification.

| Attaque | Résultat |
| --- | --- |
| Supprimer le calque du PDF | Impossible : le texte est fondu dans l'image de la page. |
| Pousser le contraste | Le contour est aussi sombre qu'un texte imprimé ; l'effacer efface le document. |
| Isoler une couleur | Filigrane presque gris, teinte différente à chaque ligne. |
| Comparer plusieurs pages | Angle, espacement et ondulation changent à chaque page et à chaque visite. |
| Retouche manuelle ou par IA | **Possible.** Aucun filigrane visible ne l'empêche. |

### Limites

- Le filigrane décourage la réutilisation, il ne la rend pas impossible.
- Le résultat n'a plus de texte sélectionnable et n'est pas accessible aux lecteurs d'écran.
- GitHub Pages, comme tout hébergeur, voit l'adresse IP des visiteurs, mais jamais leurs documents.

Pour signaler une faille : onglet *Security* du dépôt, « Report a vulnerability ».

## Développement

Il faut Rust (la version est fixée par `rust-toolchain.toml`) et Node 22 ou plus.

```sh
cargo install wasm-bindgen-cli --version 0.2.131 --locked
cd web
npm ci
npm run engine   # compile le moteur en WebAssembly
npm run dev
```

Tests :

```sh
cargo test                              # moteur : cas réels, attaques, fichiers abîmés
cd web
npm test                                # logique de l'interface
npm run build
npx playwright install && npm run e2e   # parcours complets, trois navigateurs
```

Le moteur s'utilise aussi en ligne de commande :

```sh
cargo run --release --example stamp -- entree.pdf sortie.pdf "Dossier de location"
```

Les documents de test sont fictifs et générés par `generate.py` et `generate_cases.py`, dans `crates/zebrure/tests/fixtures`.

## Licence

Code sous [licence MIT](LICENSE). Polices Atkinson Hyperlegible Next et Saira Stencil One sous licence SIL Open Font.
