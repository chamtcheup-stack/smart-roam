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

   Sous Windows, le réseau Wi-Fi doit être de type **Privé** (Paramètres → Réseau et Internet → Wi-Fi → propriétés du réseau → Type de profil réseau). Sur un réseau « Public », le pare-feu bloque Node.js : le téléphone ne joint alors ni l'application ni l'API.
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

## Enregistrer les comptes dans votre base Supabase

Le serveur de démonstration garde tout en mémoire : un compte créé depuis l'application disparaît dès que ce serveur s'arrête. Pour que les comptes soient enregistrés dans votre base, utilisez le serveur réel :

1. La base doit avoir reçu [`../database/migrations/001_alignement_supabase.sql`](../database/migrations/001_alignement_supabase.sql) (table des sessions, colonnes du profil, RLS) et [`002_ameliorations_base.sql`](../database/migrations/002_ameliorations_base.sql) (index, dates de modification). C'est le cas de la vôtre (vérifié le 2026-12-03).
2. À la racine du dépôt, lancez `npm run dev` au lieu de `npm run demo:serveur`. Ce serveur lit `.env` (adresse Supabase et clé secrète).
3. Dans ce dossier, lancez `npx expo start`, puis scannez le QR code comme pour la démo. L'adresse et le port 3000 ne changent pas.
4. Touchez **Créer un compte**. En développement, aucun SMS n'est envoyé : le code s'affiche dans le terminal du serveur, sur la ligne « SMS simulé ». L'application le rappelle à l'écran.

L'inscription enregistre le compte complet, en une fois, dans la table `users`. Elle se fait en quatre étapes : informations, forfait, code SMS, puis PIN avec un récapitulatif.

Ce que le client saisit :

| Saisie | Colonne |
|---|---|
| Prénom et nom | `display_name` |
| Numéro de téléphone | `phone_number` |
| Pays de résidence | `country_of_residence` |
| Statut de résidence : résident, expatrié, étudiant à l'étranger ou nomade numérique | `residence_status` |
| Pays où il vit actuellement (sauf résident) | `current_residence_country` |
| Numéro Orange Money (facultatif) | `orange_money_account_id` |
| Forfait, parmi ceux de la table `subscription_plan` (gratuit par défaut) | `plan_id` |
| PIN, haché et jamais en clair | `pin_hash`, `pin_salt` |

Ce que le serveur remplit lui-même :

- `home_orange_affiliate` : l'opérateur d'origine, déduit de l'indicatif (par exemple +237 donne Orange Cameroun) ;
- `behavior_profile_id` : le profil anti-fraude créé avec le compte ;
- `kyc_status` : `PENDING` jusqu'à ce que le support vérifie l'identité ;
- `data_region`, `user_origin_type`, `global_identity_status`, `role`, `created_at`, `updated_at`.

Restent vides pour l'instant :

- la photo (`avatar_url`), qui demandera un espace de stockage des photos ;
- `mfa_secret`, qui attend une double authentification.

Le forfait choisi ouvre un abonnement (table `subscription`) : période en cours, renouvellement automatique pour un forfait mensuel. Aucun paiement n'est prélevé tant qu'Orange Money n'est pas branché. Un client qui vit hors de son pays de résidence crée aussi une déclaration d'installation (table `residence_declaration`), que le support suit.

Après une déconnexion, même involontaire (session expirée, serveur redémarré), touchez **Se connecter** : le numéro du dernier compte est déjà rempli, seul le PIN est demandé. Le PIN n'est jamais gardé sur le téléphone. Après la suppression du compte, le numéro n'est plus proposé.

## Écrans

| Espace | Contenu |
|---|---|
| Création de compte | Prénom et nom, numéro, pays et statut de résidence, pays de vie, Orange Money (exigé pour un forfait payant), forfait, code SMS, PIN, récapitulatif ; le compte est enregistré en une fois à la fin |
| Connexion | Numéro et PIN ; le numéro du dernier compte est déjà rempli ; code de l'application d'authentification si la double authentification est activée |
| Accueil | Notifications non lues, voyage en cours (avec le mode hors connexion) ou destination suggérée (acceptation ou refus transmis au serveur), numéros, détection d'arrivée |
| Notifications | Arrivée, retour, paiements, sécurité, identité, forfait ; marquer comme lu (une ou toutes) |
| Voyages | Déclaration (destination avec sa monnaie et l'eSIM disponible, dates, eSIM personnelle), liste, annulation, pays visités ; au-delà des numéros du forfait, proposition d'en changer |
| Numéros | Statut et conservation (règle hybride : conservé à vie avec un forfait payant ; avec le forfait gratuit, date de libération, puis quarantaine pendant laquelle le numéro reste récupérable) ; règles de renvoi d'appels (ajout, activation, ordre, suppression) ; profil miroir (partage du nom et de la photo par pays) ; eSIM |
| Argent | Devis de change, confirmation par PIN, règlement Orange Money (simulé, référence affichée), historique |
| Profil | Photo de profil (galerie), informations du compte relues sur le serveur et pièces d'identité demandées tant que l'identité n'est pas vérifiée, changement de lieu de vie (installation à l'étranger et sa vérification), mon forfait (échéance, renouvellement automatique, prélèvement Orange Money, changement), compte Orange Money, nom affiché, consentements RGPD (date de retrait), double authentification, changement de PIN, déconnexion, serveur, suppression du compte (confirmée par PIN) |
| Démo | Outils de simulation (mode démo uniquement) |
| Support | Tableau de bord (à traiter, activité), recherche d'un client par numéro, alertes de fraude récentes (marquées comme traitées), stocks de numéros (seuil d'alerte propre à chaque stock) et réapprovisionnement, pièces d'identité exigées par pays (administrateurs) |
| Fiche client | Verrouillage du compte (déblocage), double authentification (retrait si téléphone perdu), vérification d'identité (KYC) avec les informations déclarées et les pièces demandées, installation à l'étranger (vérification sur place, transfert de la facturation et d'Orange Money), numéros (levée de suspension), alertes du client ; consultation tracée |

Création de compte et PIN oublié passent par un **code SMS**. L'envoi de SMS est payant : il est **simulé**, et le code s'affiche à l'écran (mode démo et serveur de développement). Les paiements **Orange Money** (forfaits, voyages, conversions) sont simulés eux aussi : une référence `OM-…-SIMULE-…` est affichée, aucun montant n'est débité.

Sans réseau, un bandeau prévient que les informations peuvent ne pas être à jour. Avant un départ, **Préparer le mode hors connexion** copie le numéro local, l'eSIM et le nom affiché dans le stockage sécurisé du téléphone : à l'arrivée, ils restent affichés même sans réseau. Les requêtes reprennent seules au retour du réseau, et les données se rafraîchissent quand l'application revient au premier plan.

## Notifications push : mise en route

Le serveur envoie déjà les notifications push (service Expo, gratuit). Il reste à lier l'application à un projet EAS, et à Firebase pour Android. Expo Go ne reçoit pas de push sur Android : il faut une **version de développement** de l'application.

Déjà prêt dans le dépôt :

- `eas.json` : profils `development`, `preview` et `production` ;
- `expo-dev-client`, `expo-notifications` et `expo-device` ;
- l'identifiant `com.smartroam.app` (Android et iOS, dans `app.json`) ;
- `app.config.js`, qui prend en compte `google-services.json` dès qu'il est présent.

Étapes, depuis le dossier `mobile/` :

1. **Compte Expo et projet EAS**

   ```bash
   npx eas-cli@latest login
   npx eas-cli@latest init
   ```

   `init` crée le projet sur expo.dev et ajoute son identifiant (`extra.eas.projectId`) et le propriétaire (`owner`) à `app.json`. L'application en a besoin pour obtenir son jeton push.
2. **Android (Firebase)**
   - Dans la console Firebase, créez un projet, puis une application Android de nom de package `com.smartroam.app`.
   - Téléchargez `google-services.json` dans `mobile/`. Ce fichier n'est pas secret et peut être versionné. Sinon, fournissez-le à EAS comme variable de type fichier nommée `GOOGLE_SERVICES_JSON`.
   - Dans *Paramètres du projet → Comptes de service*, cliquez sur *Générer une nouvelle clé privée*. Ce fichier-là est **secret** : ne le versionnez pas. Le `.gitignore` écarte déjà les noms par défaut de Firebase.
   - Déposez cette clé sur EAS : `npx eas-cli@latest credentials` → *Android* → *production* → *Google Service Account* → *Manage your Google Service Account Key for Push Notifications (FCM V1)* → *Set up…* → *Upload a new service account key*.
3. **iOS** (facultatif)
   - Il faut un compte Apple Developer payant.
   - Enregistrez l'iPhone avec `npx eas-cli@latest device:create`.
   - À la première construction, acceptez la configuration des notifications push : EAS génère la clé APNs.
4. **Version de développement**

   ```bash
   npx eas-cli@latest build --profile development --platform android
   ```

   Installez l'APK sur le téléphone, puis lancez `npx expo start --dev-client`.
5. **Dans l'application** : connectez-vous, puis autorisez les notifications. Le jeton du téléphone est envoyé au serveur (`device.push_token`).
6. **Serveur**
   - `PUSH_PROVIDER=expo` est le réglage par défaut, sauf en test et en démo.
   - Pour essayer avec le serveur de démo, lancez `PUSH_PROVIDER=expo npm run demo:serveur`. En PowerShell : `$env:PUSH_PROVIDER='expo'; npm run demo:serveur`.
   - Si la sécurité renforcée des push est activée dans le projet EAS, renseignez `EXPO_ACCESS_TOKEN`.

Ensuite, tout est automatique :

- **À la déconnexion**, le jeton du téléphone est retiré. Avec « Déconnecter tous mes appareils » ou la suppression du compte, ce sont les jetons de tous ses appareils.
- **Un téléphone qui a supprimé l'application** est oublié dès qu'Expo le signale : à l'envoi, ou dans le reçu de livraison vérifié 15 minutes plus tard.
- **Le nom de package `com.smartroam.app` est une proposition.** Pour en choisir un autre, modifiez-le dans `app.json` avant de créer l'application Firebase. Il ne pourra plus changer après la publication sur les stores.

## Architecture

```
src/app/          écrans (Expo Router : un fichier = une route)
src/api/          client HTTP (renouvellement des jetons), appels de l'API typés par le contrat, requêtes partagées
src/session/      session (jetons dans le stockage sécurisé), adresse du serveur, mode démo, notifications push
src/composants/   confirmation par PIN, photo, double authentification, Orange Money, coffre hors connexion, tableau de bord…
src/ui/           thème (blanc et orange ; noir et orange en mode sombre), composants d'interface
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
- il pilote Chrome ou Edge au format téléphone et joue 25 étapes. Au programme : le voyage d'Awa, les renvois, un appel, le change réglé par Orange Money (simulé), les notifications, le coffre hors connexion, la photo de profil, la double authentification (activation, reconnexion avec le code, désactivation), le thème sombre et la suppression du compte. Puis le support traite la fraude de Moussa, consulte son tableau de bord et renseigne les pièces d'identité de la France. Ensuite, une nouvelle cliente crée son compte complet, se déconnecte, revient avec son seul PIN, change de forfait et de lieu de vie. Enfin, le support traite l'alerte et vérifie son installation à l'étranger ;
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
- **Notifications push** : branchées (service Expo), mais indisponibles dans Expo Go sur Android et sur le web. Voir [Notifications push : mise en route](#notifications-push--mise-en-route). Le centre de notifications de l'application fonctionne partout.
- **Photo de profil** : `expo-image-picker` (galerie, recadrage carré) ; les avatars fictifs SVG de la démo ne s'affichent que sur le web.
- **Publication sur les stores** : il faut un compte Google Play et Apple Developer, les identifiants d'application (`android.package`, `ios.bundleIdentifier` dans `app.json`), l'icône, l'écran de démarrage et une API en **HTTPS**. Une API en HTTP n'est acceptée qu'en développement avec Expo Go.
