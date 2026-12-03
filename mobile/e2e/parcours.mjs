// ════════════════════════════════════════════════════════════
// Parcours de bout en bout de l'application (version web, format téléphone
// 390 × 844) contre le serveur de démonstration. Chaque étape agit comme un
// utilisateur, puis vérifie l'écran et, si besoin, l'état côté serveur.
// Lancé par e2e/lancer.mjs (npm run test:e2e).
// ════════════════════════════════════════════════════════════

import { Buffer } from 'node:buffer'
import crypto from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'

const DELAI_MS = 15000
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// PNG de 1 × 1 pixel (photo de profil choisie dans la « galerie »).
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

// Code TOTP (RFC 6238) calculé comme une application d'authentification.
const codeTOTP = (secretBase32) => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const bits = [...secretBase32.replace(/\s/g, '')].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('')
  const cle = Buffer.from(bits.match(/.{8}/g).map((octet) => Number.parseInt(octet, 2)))
  const compteur = Buffer.alloc(8)
  compteur.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const hmac = crypto.createHmac('sha1', cle).update(compteur).digest()
  const decalage = hmac[hmac.length - 1] & 0x0f
  return String((hmac.readUInt32BE(decalage) & 0x7fffffff) % 1000000).padStart(6, '0')
}

export const jouerParcours = async ({ page, urlApp, urlApi, dossierCaptures, etape }) => {
  // ── Outils ───────────────────────────────────────────────
  const api = (chemin, { methode = 'GET', corps, jeton } = {}) => fetch(`${urlApi}${chemin}`, {
    method: methode,
    headers: { 'content-type': 'application/json', ...(jeton ? { authorization: `Bearer ${jeton}` } : {}) },
    ...(corps ? { body: JSON.stringify(corps) } : {})
  }).then(async (reponse) => ({ statut: reponse.status, json: await reponse.json().catch(() => null) }))

  const verifier = (condition, message) => {
    if (!condition) throw new Error(message)
  }

  const ouvrir = (chemin) => page.goto(`${urlApp}${chemin}`, { waitUntil: 'networkidle0' })

  const attendreTexte = (texte) => page.waitForFunction(
    (t) => document.body && document.body.innerText.includes(t),
    { timeout: DELAI_MS },
    texte
  )

  // Clic robuste : l'élément peut être re-rendu ou encore animé (apparition
  // d'une carte) entre sa recherche et le clic. Nouvelle recherche, nouvel essai.
  const cliquer = async (rechercher, description) => {
    const limite = Date.now() + DELAI_MS
    for (;;) {
      const element = await rechercher(Math.max(1, limite - Date.now()))
      try {
        await element.asElement().click()
        return
      } catch (erreur) {
        if (Date.now() > limite) throw new Error(`clic impossible sur ${description} : ${erreur.message}`)
        await pause(100)
      } finally {
        await element.dispose().catch(() => {})
      }
    }
  }

  // Bouton, puce ou lien VISIBLE contenant ce texte (les onglets inactifs restent dans la page).
  const cliquerTexte = (texte) => cliquer((delai) => page.waitForFunction((t) => {
    const visible = (el) => (el.checkVisibility ? el.checkVisibility({ checkVisibilityCSS: true }) : el.offsetParent !== null) && el.getBoundingClientRect().width > 0
    return [...document.querySelectorAll('[role="button"], [role="radio"], a, button')]
      .find((el) => visible(el) && el.innerText && el.innerText.trim().includes(t)) || null
  }, { timeout: delai }, texte), `« ${texte} »`)

  // Choix (puce) contenant ce texte, dans le groupe désigné par son libellé :
  // le même pays peut figurer dans deux groupes du même écran.
  const cliquerChoix = (groupe, texte) => cliquer((delai) => page.waitForFunction((g, t) => {
    const conteneur = document.querySelector(`[aria-label="${g}"]`)
    return conteneur
      ? [...conteneur.querySelectorAll('[role="radio"]')].find((el) => el.getBoundingClientRect().width > 0 && el.innerText.includes(t)) || null
      : null
  }, { timeout: delai }, groupe, texte), `« ${texte} » dans « ${groupe} »`)

  // Élément désigné par son libellé d'accessibilité (aria-label).
  const cliquerLibelle = (libelle) => cliquer(
    (delai) => page.waitForSelector(`[aria-label="${libelle}"]`, { visible: true, timeout: delai }),
    `[aria-label="${libelle}"]`
  )

  const capture = async (nom) => {
    await pause(300)
    await page.screenshot({ path: path.join(dossierCaptures, `${nom}.png`) })
  }

  const etatDemo = async () => (await api('/api/demo/etat')).json

  // ── Parcours d'Awa (voyageuse) ───────────────────────────
  await etape('Accueil : mode démo détecté, comptes fictifs proposés', async () => {
    await ouvrir('/')
    await attendreTexte('Comptes de démonstration')
    await capture('01-bienvenue')
  })

  await etape('Connexion d’Awa en un geste, destination suggérée', async () => {
    await cliquerLibelle('Se connecter en tant que Awa Ngono')
    await attendreTexte('Bonjour Awa')
    await attendreTexte('Votre prochain voyage')
    await capture('02-accueil-suggestion')
  })

  await etape('Déclaration depuis la suggestion (acceptation tracée côté serveur), voyage en cours', async () => {
    await cliquerTexte('Déclarer ce voyage')
    await attendreTexte('Destination')
    await cliquerTexte('Déclarer le voyage')
    await attendreTexte('Votre numéro local')
    await capture('03-declaration-confirmee')
    await pause(500)
    const etat = await etatDemo()
    verifier(etat.derniersEvenements.some((e) => e.action === 'SUGGESTION_ACCEPTEE_FR'), 'acceptation de la suggestion non tracée')
    await ouvrir('/')
    await attendreTexte('Voyage en cours')
  })

  await etape('Arrivée simulée à Paris-CDG : confiance 100/100, numéro actif', async () => {
    await ouvrir('/demo')
    await attendreTexte('Simuler une arrivée')
    await cliquerTexte('France')
    await attendreTexte('confiance 100/100')
    await capture('04-arrivee')
  })

  await etape('Règles de renvoi : ajout, ordre, suppression', async () => {
    await ouvrir('/numeros')
    await cliquerTexte('Renvois, profil miroir, eSIM')
    await attendreTexte("Renvoi d'appels")
    await cliquerTexte('Ajouter la règle') // si je ne réponds pas → messagerie
    await attendreTexte('1. Si je ne réponds pas')
    await cliquerTexte('Si je suis en ligne')
    await cliquerTexte('Refuser l')
    await cliquerTexte('Ajouter la règle')
    await attendreTexte('2. Si je suis en ligne')
    await cliquerTexte('Descendre')
    await attendreTexte('1. Si je suis en ligne')
    await capture('05-regles-ordonnees')
    await cliquerTexte('Supprimer')
    await cliquerTexte('Confirmer la suppression')
    await page.waitForFunction(
      () => document.body.innerText.includes('1. Si je ne réponds pas') && !document.body.innerText.includes('2. Si'),
      { timeout: DELAI_MS }
    )
  })

  await etape('Appel entrant simulé : le téléphone sonne', async () => {
    await cliquerTexte('Appeler ce numéro')
    await attendreTexte('Votre téléphone sonne')
    await capture('06-appel')
  })

  await etape('Profil miroir : nom masqué aux correspondants', async () => {
    await cliquerTexte('Masquer mon nom')
    await attendreTexte('Masqué')
    await capture('07-nom-masque')
  })

  await etape('Conversion de devises confirmée par PIN', async () => {
    await ouvrir('/argent')
    await cliquerTexte('Voir le devis')
    await attendreTexte('Vous recevez')
    await cliquerTexte('Confirmer avec mon PIN')
    await attendreTexte('Votre code PIN')
    await page.type('input[aria-label="Votre code PIN"]', '2580')
    await cliquerLibelle('Confirmer')
    await attendreTexte('Conversion confirmée')
    await attendreTexte('OM-PAIEMENT-SIMULE-')
    await capture('08-conversion')
  })

  await etape('Notifications : arrivée, voyage payé (Orange Money simulé), tout marqué comme lu', async () => {
    await ouvrir('/')
    await attendreTexte('non lue')
    await cliquerTexte('non lue')
    await attendreTexte('Bienvenue à destination')
    await attendreTexte('Voyage payé')
    await capture('08b-notifications')
    await cliquerTexte('Tout marquer comme lu')
    await page.waitForFunction(() => !document.body.innerText.includes('Tout marquer comme lu'), { timeout: DELAI_MS })
  })

  await etape('Mode hors connexion préparé : numéro local affiché sans réseau', async () => {
    await ouvrir('/')
    await cliquerTexte('Préparer le mode hors connexion')
    await attendreTexte('Prêt jusqu’au')
    await page.setOfflineMode(true)
    await attendreTexte('Nom affiché')
    await capture('08c-coffre-hors-connexion')
    await page.setOfflineMode(false)
    await page.waitForFunction(() => !document.body.innerText.includes('les informations affichées peuvent'), { timeout: DELAI_MS })
  })

  await etape('Photo de profil choisie dans la galerie, affichée et enregistrée', async () => {
    const fichier = path.join(dossierCaptures, 'photo-test.png')
    await writeFile(fichier, Buffer.from(PNG_1PX, 'base64'))
    await ouvrir('/profil')
    // Awa a déjà un avatar fictif (démo) : le bouton propose de le changer.
    await attendreTexte('Changer la photo')
    const [selecteur] = await Promise.all([page.waitForFileChooser({ timeout: DELAI_MS }), cliquerTexte('Changer la photo')])
    await selecteur.accept([fichier])
    await page.waitForFunction(
      () => (JSON.parse(localStorage.getItem('smartroam.session') || '{}').utilisateur?.avatar_url || '').startsWith('/api/medias/avatars/'),
      { timeout: DELAI_MS }
    )
    await page.waitForSelector('img[src*="/api/medias/avatars/"]', { timeout: DELAI_MS })
    await capture('08d-photo-profil')
    const session = JSON.parse(await page.evaluate(() => localStorage.getItem('smartroam.session')))
    const photo = await fetch(`${urlApi}${session.utilisateur.avatar_url}`)
    verifier(photo.status === 200 && photo.headers.get('content-type') === 'image/png', `photo servie : HTTP ${photo.status}`)
  })

  await etape('Double authentification activée, reconnexion avec le code, puis désactivée par PIN', async () => {
    await cliquerTexte('Activer la double authentification')
    await attendreTexte('Ou saisissez cette clé')
    const secret = await page.evaluate(() => document.body.innerText.split('\n').map((ligne) => ligne.trim()).find((ligne) => /^([A-Z2-7]{4} ){7}[A-Z2-7]{4}$/.test(ligne)))
    verifier(secret, 'clé de double authentification non affichée')
    await page.type('input[aria-label="Code à 6 chiffres"]', codeTOTP(secret))
    await cliquerLibelle('Activer')
    await attendreTexte('Désactiver (PIN demandé)')
    await capture('08e-double-authentification')

    await cliquerTexte('Se déconnecter')
    await attendreTexte('Créer un compte')
    await cliquerTexte('Se connecter')
    await attendreTexte('Bon retour, Awa')
    await page.type('input[aria-label="Code PIN"]', '2580')
    await cliquerTexte('Se connecter')
    await page.waitForSelector('input[aria-label="Code de l’application d’authentification"]', { visible: true, timeout: DELAI_MS })
    await capture('08f-connexion-code')
    await page.type('input[aria-label="Code de l’application d’authentification"]', codeTOTP(secret))
    await cliquerTexte('Se connecter')
    await attendreTexte('Bonjour Awa')

    await ouvrir('/profil')
    await cliquerTexte('Désactiver (PIN demandé)')
    await page.waitForSelector('input[aria-label="Votre code PIN"]', { visible: true, timeout: DELAI_MS })
    await page.type('input[aria-label="Votre code PIN"]', '2580')
    await cliquerLibelle('Confirmer')
    await attendreTexte('Activer la double authentification')
  })

  await etape('Pays visités, puis bandeau hors connexion', async () => {
    await ouvrir('/voyages')
    await attendreTexte('Pays visités')
    await attendreTexte('Arrivée détectée')
    await page.setOfflineMode(true)
    await attendreTexte('Hors connexion')
    await capture('09-hors-connexion')
    await page.setOfflineMode(false)
    await page.waitForFunction(() => !document.body.innerText.includes('Hors connexion'), { timeout: DELAI_MS })
  })

  await etape('Thème sombre (préférence du téléphone)', async () => {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
    await ouvrir('/')
    await attendreTexte('Bonjour Awa')
    await capture('10-theme-sombre')
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }])
  })

  await etape('Suppression du compte confirmée par PIN, reconnexion refusée', async () => {
    await ouvrir('/profil')
    await cliquerTexte('Supprimer mon compte')
    await attendreTexte('Votre compte sera fermé')
    await cliquerTexte('Confirmer avec mon PIN')
    await page.waitForFunction(
      () => document.body.innerText.includes('Votre compte a été supprimé') || Boolean(document.querySelector('input[aria-label="Votre code PIN"]')),
      { timeout: DELAI_MS }
    )
    if (await page.$('input[aria-label="Votre code PIN"]')) {
      await page.type('input[aria-label="Votre code PIN"]', '2580')
      await cliquerLibelle('Confirmer')
    }
    await attendreTexte('Votre compte a été supprimé')
    await capture('11-compte-supprime')
    const retenu = await page.evaluate(() => localStorage.getItem('smartroam.dernierCompte'))
    verifier(retenu === null, `compte supprimé encore proposé à la connexion : ${retenu}`)
    const reconnexion = await api('/api/auth/login', { methode: 'POST', corps: { phoneNumber: '+237690000001', pin: '2580' } })
    verifier(reconnexion.statut === 401, `reconnexion après suppression : HTTP ${reconnexion.statut} au lieu de 401`)
  })

  // ── Support Orange (administrateur) ──────────────────────
  await etape('Préparation : téléphone de Moussa volé (fraude bloquée), puis compte verrouillé', async () => {
    const voleur = await api('/api/auth/login', { methode: 'POST', corps: { phoneNumber: '+221770000002', pin: '3691', deviceId: 'appareil-inconnu' } })
    const pin = await api('/api/security/pin/verify', { methode: 'POST', jeton: voleur.json.tokens.access_token, corps: { pin: '3691' } })
    const fraude = await api('/api/currency/confirm', { methode: 'POST', jeton: pin.json.jetonSensible.access_token, corps: { deviseSource: 'XOF', deviseCible: 'EUR', montant: 1500000 } })
    verifier(fraude.statut === 403, `fraude non bloquée (HTTP ${fraude.statut})`)
    for (let essai = 0; essai < 5; essai++) await api('/api/auth/login', { methode: 'POST', corps: { phoneNumber: '+221770000002', pin: '0000' } })
  })

  await etape('Support : connexion, recherche, alertes de fraude et stocks', async () => {
    await page.evaluate(() => localStorage.removeItem('smartroam.session'))
    await ouvrir('/bienvenue')
    await cliquerLibelle('Se connecter en tant que Support Orange (démo)')
    await attendreTexte('Espace support Orange')
    await ouvrir('/support')
    await attendreTexte('Rechercher un client')
    await attendreTexte('Ouvrir la fiche du client')
    await attendreTexte('numéros libres')
    await capture('12-support')
  })

  await etape('Support : analyse des stocks, commande juste-à-temps passée', async () => {
    await cliquerTexte("Lancer l'analyse des stocks")
    await attendreTexte('commande de')
    await capture('13-analyse-stocks')
  })

  await etape('Support : fiche client ouverte depuis l’alerte, compte débloqué, ligne rétablie, identité revalidée', async () => {
    await cliquerTexte('Ouvrir la fiche du client')
    await attendreTexte('Verrouillé après des échecs de PIN')
    await capture('14-fiche-client')
    await cliquerTexte('Débloquer le compte')
    await attendreTexte('Aucun échec de connexion récent')
    await cliquerTexte('Lever la suspension')
    await attendreTexte('Suspension levée')
    await cliquerTexte('Remettre en vérification')
    await attendreTexte('Identité à vérifier')
    await cliquerTexte("Valider l'identité")
    await attendreTexte('Vérifiée le')
    const retour = await api('/api/auth/login', { methode: 'POST', corps: { phoneNumber: '+221770000002', pin: '3691' } })
    verifier(retour.statut === 200, `Moussa ne peut pas se reconnecter (HTTP ${retour.statut})`)
    const numeros = await api(`/api/users/${retour.json.user.user_id}/numbers`, { jeton: retour.json.tokens.access_token })
    verifier(numeros.json.numeros[0].status === 'ACTIVE', `numéro de Moussa : ${numeros.json.numeros[0].status}`)
  })

  await etape('Support : le numéro d’un compte supprimé est introuvable', async () => {
    await ouvrir('/support')
    await cliquerTexte('Awa Ngono')
    await cliquerLibelle('Ouvrir la fiche')
    await attendreTexte('Aucun client avec ce numéro')
    await capture('15-compte-supprime-introuvable')
  })

  await etape('Support : tableau de bord, pièces d’identité exigées en France', async () => {
    await attendreTexte('À traiter')
    await attendreTexte('à vérifier')
    await capture('15b-tableau-de-bord')
    await cliquerChoix('Pays', 'France')
    await page.waitForSelector('textarea[aria-label="Pièces demandées (une par ligne)"]', { visible: true, timeout: DELAI_MS })
    await page.type('textarea[aria-label="Pièces demandées (une par ligne)"]', 'Passeport en cours de validité\nTitre de séjour')
    await cliquerTexte('Enregistrer')
    await attendreTexte('Pièces enregistrées.')
    await capture('15c-pieces-identite')
    const france = (await api('/api/pays')).json.pays.find((p) => p.code === 'FR')
    verifier(!france.piecesKycParDefaut && france.piecesKyc.length === 2, `pièces de la France : ${JSON.stringify(france.piecesKyc)}`)
  })

  // ── Nouvelle cliente ─────────────────────────────────────
  await etape('Inscription complète : informations, forfait, code SMS puis PIN, compte enregistré en une fois', async () => {
    await page.evaluate(() => localStorage.removeItem('smartroam.session'))
    await ouvrir('/inscription')
    await attendreTexte('Pays de résidence')
    await page.type('input[aria-label="Prénom et nom"]', 'Aya N’Guessan')
    await page.type('input[aria-label="Numéro de téléphone"]', '+2250700000011')
    await cliquerChoix('Pays de résidence', 'Côte d')
    await cliquerChoix('Statut de résidence', 'Étudiant')
    await cliquerChoix('Pays où vous vivez actuellement', 'France')
    await cliquerTexte('Utiliser mon numéro de téléphone')
    await capture('16-inscription-informations')
    await cliquerTexte('Continuer')
    await attendreTexte('Votre forfait')
    await cliquerTexte('Smart Roam Plus')
    await capture('17-inscription-forfait')
    await cliquerTexte('Recevoir le code par SMS')
    await attendreTexte('votre code est')
    await cliquerTexte('Continuer')
    await page.waitForSelector('input[aria-label="Nouveau PIN"]', { visible: true, timeout: DELAI_MS })
    await page.type('input[aria-label="Nouveau PIN"]', '7315')
    await page.type('input[aria-label="Confirmez le PIN"]', '7315')
    await attendreTexte('Pays de vie actuel')
    await capture('18-inscription-recapitulatif')
    await cliquerTexte('Créer mon compte')
    await attendreTexte('Bonjour Aya')

    // Côté serveur : compte complet (toutes les colonnes déclarées), PIN compris.
    const connexion = await api('/api/auth/login', { methode: 'POST', corps: { phoneNumber: '+2250700000011', pin: '7315' } })
    verifier(connexion.statut === 200, `connexion de la nouvelle cliente : HTTP ${connexion.statut}`)
    const { user } = (await api(`/api/users/${connexion.json.user.user_id}`, { jeton: connexion.json.tokens.access_token })).json
    const forfaits = (await api('/api/forfaits')).json.forfaits
    const attendu = {
      display_name: 'Aya N’Guessan',
      residence_status: 'STUDENT_ABROAD',
      current_residence_country: 'FR',
      orange_money_account_id: '+2250700000011',
      plan_id: forfaits.find((f) => f.nom === 'Smart Roam Plus').id,
      home_orange_affiliate: 'Orange Côte d\'Ivoire'
    }
    const ecarts = Object.entries(attendu).filter(([champ, valeur]) => user[champ] !== valeur)
    verifier(ecarts.length === 0, `informations enregistrées : ${JSON.stringify(ecarts.map(([champ]) => [champ, user[champ]]))}`)
  })

  await etape('Déconnexion par erreur : numéro retenu, retour avec le seul PIN', async () => {
    await ouvrir('/profil')
    await attendreTexte('Mes informations')
    await attendreTexte('Smart Roam Plus')
    await capture('19-profil-informations')
    await cliquerTexte('Se déconnecter')
    await attendreTexte('Créer un compte')
    await cliquerTexte('Se connecter')
    await attendreTexte('Bon retour, Aya')
    const numero = await page.$eval('input[aria-label="Numéro de téléphone"]', (champ) => champ.value)
    verifier(numero.replace(/\s/g, '') === '+2250700000011', `numéro proposé : ${numero}`)
    await page.type('input[aria-label="Code PIN"]', '7315')
    await capture('20-reconnexion-pin')
    await cliquerTexte('Se connecter')
    await attendreTexte('Bonjour Aya')
  })

  const connecterApi = async (phoneNumber, pin) => {
    const reponse = await api('/api/auth/login', { methode: 'POST', corps: { phoneNumber, pin } })
    verifier(reponse.statut === 200, `connexion de ${phoneNumber} : HTTP ${reponse.statut}`)
    return reponse.json
  }

  await etape('Forfait changé, puis retour au pays de résidence déclaré', async () => {
    await ouvrir('/profil')
    await attendreTexte('Mon forfait')
    await attendreTexte('Vérification locale à faire')
    await capture('21-profil-forfait')
    await cliquerTexte('Changer de forfait')
    await attendreTexte('aucun débit réel')
    await cliquerTexte('Pack Mobilité Essentiel')
    await capture('22-changer-forfait')
    await cliquerTexte('Choisir ce forfait')
    await page.waitForFunction(() => !document.body.innerText.includes('Choisir ce forfait'), { timeout: DELAI_MS })

    await cliquerTexte('Déclarer un changement de lieu de vie')
    await attendreTexte('Pays de résidence :')
    await cliquerChoix('Statut de résidence', 'Résident')
    await capture('23-lieu-de-vie')
    await cliquerTexte('Enregistrer mon lieu de vie')
    await page.waitForFunction(() => !document.body.innerText.includes('Enregistrer mon lieu de vie'), { timeout: DELAI_MS })

    // Côté serveur : nouvel abonnement par voyage, client de nouveau résident.
    const { user, tokens } = await connecterApi('+2250700000011', '7315')
    const { forfait, abonnement } = (await api(`/api/users/${user.user_id}/abonnement`, { jeton: tokens.access_token })).json
    verifier(forfait.nom === 'Pack Mobilité Essentiel' && abonnement.billing_cycle === 'PER_TRIP', `abonnement : ${JSON.stringify({ forfait, abonnement })}`)
    const residence = (await api(`/api/users/${user.user_id}/residence`, { jeton: tokens.access_token })).json
    verifier(residence.statut === 'RESIDENT' && residence.paysVie === 'CI', `lieu de vie : ${JSON.stringify(residence)}`)
  })

  await etape('Support : alerte de fraude traitée, installation à l’étranger vérifiée', async () => {
    await page.evaluate(() => localStorage.removeItem('smartroam.session'))
    await ouvrir('/bienvenue')
    await cliquerLibelle('Se connecter en tant que Support Orange (démo)')
    await attendreTexte('Espace support Orange')
    await ouvrir('/support')
    await cliquerTexte('Marquer comme traitée')
    await attendreTexte('Traitée le')
    await page.type('input[aria-label="Numéro de téléphone du client"]', '+2250700000011')
    await cliquerLibelle('Ouvrir la fiche')
    await attendreTexte('Installation à l’étranger')
    await attendreTexte('Vérification locale à faire')
    await cliquerTexte('Identité vérifiée')
    await attendreTexte('Identité vérifiée sur place')
    await capture('24-support-installation')

    const { tokens } = await connecterApi('+237690000099', '1470')
    const { user } = (await api('/api/users?telephone=%2B2250700000011', { jeton: tokens.access_token })).json
    const { declarations } = (await api(`/api/users/${user.user_id}/residence`, { jeton: tokens.access_token })).json
    verifier(declarations[0]?.kyc_local_status === 'VERIFIED', `installation : ${JSON.stringify(declarations)}`)
    const { alertes } = (await api('/api/security/fraud-alerts?ouvertes=true', { jeton: tokens.access_token })).json
    verifier(alertes.length === 0, `alertes encore ouvertes : ${alertes.length}`)
  })
}
