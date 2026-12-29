# Zébrure

*Alternative to the government website FiligraneFacile. Nothing leaves your computer.*

Un site pour ajouter un filigrane à ses pièces d'identité et justificatifs avant de les envoyer. Les fichiers sont traités dans le navigateur et ne quittent pas l'appareil.

**Site : https://dipaneb.github.io/zebrure/**

![L'interface de Zébrure avec un bulletin de paie fictif filigrané](docs/capture.png)

Projet indépendant, sans lien avec l'État ni avec le service public FiligraneFacile, dont il reprend l'idée mais ni le code ni l'apparence.

## Fonctions

- PDF, JPG, PNG et WebP, plusieurs fichiers à la fois ; HEIC si le navigateur sait le lire (Safari).
- Aperçu en direct, trois intensités, un PDF par fichier ou un seul pour tout.
- Limites : 100 Mo et 200 pages par fichier, 120 caractères de texte.

## Pourquoi pas de serveur

Un service qui reçoit des pièces d'identité doit les protéger pendant l'envoi, le traitement et la suppression. Ici, il n'y a rien à protéger : le moteur est écrit en Rust, compilé en WebAssembly, et s'exécute chez l'utilisateur. Le site n'est qu'un ensemble de fichiers statiques.

| Dossier | Rôle |
| --- | --- |
| `crates/zebrure` | Moteur : lecture, filigrane, écriture du PDF. Sans code `unsafe`. |
| `crates/zebrure-wasm` | Pont vers JavaScript. |
| `web` | Interface en TypeScript, sans framework. |

## Sécurité

- **Aucun envoi.** Une politique de sécurité (CSP) interdit à la page de joindre un autre site. Le worker qui lit les documents est démarré depuis un blob pour hériter de cette politique. Un test vérifie les deux.
- **Filigrane fondu dans l'image.** Chaque page devient une image et le PDF est réécrit de zéro. Il n'y a pas d'objet « filigrane » à supprimer, ni de texte d'origine caché dessous.
- **Motif variable.** Angle, espacement, ondulation et teinte changent à chaque ligne et à chaque page, ce qui complique un retrait automatique.
- **Métadonnées supprimées.** Auteur, dates et position GPS ne sont pas recopiés.
- **Fichiers piégés.** Les tailles sont limitées avant décodage. Si un fichier fait planter ou bloque le moteur, il est isolé et le worker redémarre.

### Limites

- Une personne déterminée peut retoucher une image, avec ou sans IA. Le filigrane décourage la réutilisation, il ne l'empêche pas.
- Le PDF obtenu n'a plus de texte sélectionnable et n'est pas accessible aux lecteurs d'écran.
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
cargo test                        # moteur
cd web && npm run build
npx playwright install && npm run e2e   # navigateur
```

Le moteur s'utilise aussi en ligne de commande :

```sh
cargo run --release --example stamp -- entree.pdf sortie.pdf "Dossier de location"
```

Les documents de test sont fictifs et générés par `crates/zebrure/tests/fixtures/generate.py`.

## Licence

Code sous [licence MIT](LICENSE). Polices Atkinson Hyperlegible Next et Saira Stencil One sous licence SIL Open Font.
