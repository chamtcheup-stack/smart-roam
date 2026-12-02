# Smart Roam — application mobile

Application Expo (React Native, TypeScript, Expo Router) du service Smart Roam, pour Android, iOS et le web. Elle utilise l'API du dossier parent (`../`).

## Essayer en mode démo sur son téléphone

1. Sur l'ordinateur, à la racine du dépôt, lancer l'API de démonstration :

   ```bash
   npm run demo:serveur
   ```

   La commande affiche l'adresse « Réseau local » à saisir dans l'application, par exemple `http://192.168.1.20:3000`. Les données sont fictives et aucune base réelle n'est utilisée.

2. Dans ce dossier, lancer l'application :

   ```bash
   npm install
   npx expo start
   ```

3. Installer **Expo Go** sur le téléphone (Play Store ou App Store), puis scanner le QR code. Le téléphone doit être sur **le même Wi-Fi** que l'ordinateur.
4. L'application détecte seule l'adresse de l'ordinateur. Si l'accueil affiche « Serveur injoignable », touchez « Changer d'adresse » et saisissez l'adresse « Réseau local ».
5. Sur l'accueil, touchez un **compte de démonstration** : Awa (voyageuse), Moussa (en mission) ou Support Orange (administrateur).

L'onglet **Démo** permet de :

- simuler une arrivée dans un pays (réseau, Wi-Fi d'aéroport, antenne relais) ;
- lancer les tâches automatiques ;
- consulter l'état global ;
- tout remettre à zéro.

Sur la fiche d'un numéro, on peut aussi simuler un appel entrant.

Pour une présentation, le scénario commenté peut être joué sur ce même serveur, une étape à chaque appui sur Entrée :

```bash
npm run demo -- --url http://localhost:3000 --pause
```

Le scénario remet d'abord la démo à zéro, ce qui déconnecte l'application. Reconnectez-vous ensuite pour voir le résultat :

- le voyage d'Awa est terminé ;
- l'alerte de fraude de Moussa est visible côté support ;
- le stock français a été réapprovisionné.

Navigateur : `npx expo start --web` ouvre l'application sur `http://localhost:8081`.

## Écrans

| Espace | Contenu |
|---|---|
| Accueil | Voyage en cours ou destination suggérée (acceptation ou refus transmis au serveur), numéros, détection d'arrivée |
| Voyages | Déclaration (destination, dates), liste, annulation, pays visités |
| Numéros | Statut ; règles de renvoi d'appels (ajout, activation, ordre, suppression) ; profil miroir (partage du nom et de la photo par pays) ; eSIM |
| Argent | Devis de change, confirmation par PIN, historique |
| Profil | Nom affiché, consentements RGPD, changement de PIN, déconnexion, serveur, suppression du compte (confirmée par PIN) |
| Démo | Outils de simulation (mode démo uniquement) |
| Support | Recherche d'un client par numéro, alertes de fraude récentes, stocks de numéros et réapprovisionnement (administrateurs) |
| Fiche client | Verrouillage du compte (déblocage), vérification d'identité (KYC), numéros (levée de suspension), alertes du client ; consultation tracée |

Création de compte et PIN oublié passent par un **code SMS**, affiché à l'écran en mode démo.

Sans réseau, un bandeau prévient que les informations peuvent ne pas être à jour. Les requêtes reprennent seules au retour du réseau, et les données se rafraîchissent quand l'application revient au premier plan.

## Architecture

```
src/app/          écrans (Expo Router : un fichier = une route)
src/api/          client HTTP (renouvellement des jetons), appels de l'API typés par le contrat, requêtes partagées
src/session/      session (jetons dans le stockage sécurisé), adresse du serveur, mode démo
src/composants/   confirmation par PIN, état du serveur, jauge de stock
src/ui/           thème clair / sombre, composants d'interface
src/utils/        formats (téléphones, dates, montants), règles du PIN, signaux réseau
e2e/              parcours de bout en bout (navigateur piloté contre le serveur de démo)
```

Sécurité :

- les jetons sont gardés dans le trousseau sécurisé du téléphone (Keychain, Keystore), et dans `localStorage` sur le web ;
- le jeton de confirmation par PIN reste en mémoire seulement, 4 minutes ;
- un changement de compte vide le cache des données.

## Contrat d'API

La spécification `../docs/openapi.yaml` est la source unique du contrat entre l'API et l'application :

- côté serveur, un test valide chaque réponse réelle contre elle ;
- côté application, `src/api/schema.d.ts` en est généré. Ne modifiez pas ce fichier à la main.

Le compilateur vérifie ensuite chaque appel de `src/api/services.ts` : chemin, méthode, paramètres d'URL, corps et type de la réponse. Les cas refusés sont démontrés dans `src/api/contrat.verifications.ts`.

Après une modification de la spécification :

```bash
npm run types:api          # régénère src/api/schema.d.ts
npm run typecheck          # signale chaque appel et chaque écran touchés
```

## Vérifications

```bash
npm run types:api:verifier # types à jour par rapport à la spécification
npm run typecheck          # TypeScript strict, contrat d'API compris
npm run lint               # ESLint (src/ et e2e/), aucune remarque tolérée
npm test                   # tests unitaires : client HTTP, formats, règles du PIN
npm run test:e2e           # parcours de bout en bout dans un navigateur
npm run export:web         # construction complète (dossier dist/)
```

Le parcours de bout en bout se lance seul, sans rien démarrer avant :

- il exporte l'application web ;
- il démarre le serveur de démo et l'application sur des ports libres ;
- il pilote Chrome ou Edge au format téléphone et joue 17 étapes. Au programme : le voyage d'Awa, les renvois, un appel, le change, le mode hors connexion, le thème sombre et la suppression du compte. Puis le support traite la fraude de Moussa, et une nouvelle cliente s'inscrit ;
- il vérifie chaque étape à l'écran et, si besoin, côté serveur.

Les captures d'écran vont dans `e2e/captures/` (`echec.png` en cas d'échec). Trois réglages possibles :

- `--sans-export` réutilise `dist/` ;
- `--visible` affiche le navigateur ;
- la variable `NAVIGATEUR` désigne un autre navigateur que celui détecté.

Par exemple : `npm run test:e2e -- --sans-export --visible`.

L'intégration continue (`../.github/workflows/tests-mobile.yml`) lance ces vérifications à chaque envoi et conserve les captures du parcours.

## Limites actuelles

- **Détection réelle de l'arrivée** :
  - le MCC/MNC du réseau n'est lisible que sur Android ;
  - le SSID du Wi-Fi exige une permission de localisation, que cette version ne demande pas ;
  - le Cell-ID n'est pas exposé par Expo et demandera un module natif ;
  - le pays de l'adresse IP demandera un service GeoIP côté serveur.

  En mode démo, l'onglet Démo simule ces signaux.
- **Notifications push** (fraude, arrivée) : non branchées.
- **Publication sur les stores** : il faut un compte Google Play et Apple Developer, les identifiants d'application (`android.package`, `ios.bundleIdentifier` dans `app.json`), l'icône, l'écran de démarrage et une API en **HTTPS**. Une API en HTTP n'est acceptée qu'en développement avec Expo Go.
