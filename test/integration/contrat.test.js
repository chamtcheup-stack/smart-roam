'use strict'

// ════════════════════════════════════════════════════════════
// Contrat API ⇄ docs/openapi.yaml : le scénario de démo complet et des
// appels complémentaires passent par un vérificateur qui confronte chaque
// réponse au schéma de la spécification. L'application mobile génère ses
// types depuis cette même spécification : backend, documentation et
// application ne peuvent plus diverger sans qu'un test échoue.
// ════════════════════════════════════════════════════════════

const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { preparerDemo, demarrerApp, RACINE } = require('../helpers/contexte')
const { creerVerificateurContrat } = require('../helpers/contrat')

const { requerir } = preparerDemo()
const { initialiserDemo } = requerir('src/demo/pilotageDemo')
const { executerScenario } = requerir('src/demo/scenario')
const { COMPTES_DEMO, ID } = requerir('src/demo/donneesDemo')

const contrat = creerVerificateurContrat(RACINE)
const compte = (cle) => COMPTES_DEMO.find((c) => c.cle === cle)
const demain = new Date(Date.now() + 86400000).toISOString().slice(0, 10)

let app
let appel // appel HTTP dont la réponse est vérifiée

before(async () => {
  await initialiserDemo()
  app = await demarrerApp(requerir)
  appel = async (methode, chemin, options = {}) => {
    const reponse = await app.appel(methode, chemin, options)
    contrat.verifier(methode, chemin, reponse.statut, reponse.json)
    return reponse
  }
})
after(() => app.arreter())

const connecter = async (cle, deviceId = compte(cle).deviceId) => {
  const { telephone, pin } = compte(cle)
  const reponse = await appel('POST', '/api/auth/login', { corps: { phoneNumber: telephone, pin, deviceId } })
  assert.equal(reponse.statut, 200)
  return reponse.json.tokens
}

// PNG de 1 × 1 pixel.
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const verifierFonctionsAjoutees = async (support) => {
  const { codeTOTP } = requerir('src/utils/totp')
  const { access_token: jeton } = await connecter('awa')

  // Photo de profil : envoi, lecture publique, retrait.
  const photo = await appel('PUT', `/api/users/${ID.awa}/photo`, { jeton, corps: { image: `data:image/png;base64,${PNG_1PX}` } })
  assert.equal(photo.statut, 200)
  const image = await app.appel('GET', photo.json.avatarUrl)
  assert.deepEqual([image.statut, image.entetes.get('content-type')], [200, 'image/png'])
  assert.equal((await appel('PUT', `/api/users/${ID.awa}/photo`, { jeton, corps: { image: 'PHN2Zz48L3N2Zz4=' } })).statut, 400) // SVG refusé
  assert.equal((await appel('DELETE', `/api/users/${ID.awa}/photo`, { jeton })).json.avatarUrl, null)
  assert.equal((await app.appel('GET', photo.json.avatarUrl)).statut, 404)

  // Notifications : centre, lecture, jeton push.
  const notifications = await appel('GET', `/api/users/${ID.awa}/notifications`, { jeton })
  assert.ok(notifications.json.notifications.length > 0)
  assert.equal((await appel('GET', `/api/users/${ID.awa}/notifications?nonLues=true&limit=5`, { jeton })).statut, 200)
  assert.equal((await appel('PUT', `/api/users/${ID.awa}/notifications/lues`, { jeton, corps: {} })).json.nonLues, 0)
  assert.equal((await appel('PUT', `/api/users/${ID.awa}/push-token`, { jeton, corps: { pushToken: 'ExponentPushToken[abcdefghijklmnopqrstuv]' } })).json.pushActif, true)
  assert.equal((await appel('PUT', `/api/users/${ID.awa}/push-token`, { jeton, corps: { pushToken: 'pas-un-jeton' } })).statut, 400)

  // Coffre hors connexion d'un nouveau voyage.
  const voyage = await appel('POST', '/api/declarations/new', { jeton, corps: { paysISO: 'BE', dateDepart: demain } })
  const coffre = await appel('POST', `/api/declarations/${voyage.json.declaration.declaration_id}/coffre`, { jeton, corps: {} })
  assert.deepEqual([coffre.statut, coffre.json.contenu.pays], [201, 'BE'])

  // Pièces d'identité par pays et tableau de bord (support).
  const kyc = await appel('PUT', '/api/pays/FR/kyc', { jeton: support, corps: { documents: ['Passeport en cours de validité'] } })
  assert.deepEqual([kyc.statut, kyc.json.pays.piecesKycParDefaut], [200, false])
  assert.equal((await appel('PUT', '/api/pays/FR/kyc', { jeton, corps: { documents: ['Passeport'] } })).statut, 403)
  assert.equal((await appel('GET', '/api/support/tableau-de-bord', { jeton: support })).statut, 200)

  // Double authentification : activation, connexion avec code, désactivation (PIN).
  const preparation = await appel('POST', '/api/security/mfa/preparer', { jeton })
  assert.match(preparation.json.lien, /^otpauth:\/\/totp\//)
  assert.equal((await appel('POST', '/api/security/mfa/activer', { jeton, corps: { code: codeTOTP(preparation.json.secret) } })).json.mfaActive, true)
  const { telephone, pin } = compte('awa')
  const sansCode = await appel('POST', '/api/auth/login', { corps: { phoneNumber: telephone, pin } })
  assert.deepEqual([sansCode.statut, sansCode.json.code], [401, 'MFA_REQUIS'])
  const avecCode = await appel('POST', '/api/auth/login', { corps: { phoneNumber: telephone, pin, codeMfa: codeTOTP(preparation.json.secret) } })
  assert.deepEqual([avecCode.statut, avecCode.json.user.mfa_active], [200, true])
  const sensible = await appel('POST', '/api/security/pin/verify', { jeton: avecCode.json.tokens.access_token, corps: { pin } })
  assert.equal((await appel('POST', '/api/security/mfa/desactiver', { jeton: sensible.json.jetonSensible.access_token })).json.mfaActive, false)
  assert.equal((await appel('POST', '/api/security/mfa/reinitialiser', { jeton: support, corps: { userId: ID.moussa } })).statut, 200)
}

test('scénario de démo complet : réponses conformes à la spécification', async () => {
  const { reussi, rapport } = await executerScenario(appel)
  assert.equal(reussi, true, JSON.stringify(rapport.find((etape) => !etape.ok)))
})

test('opérations complémentaires (lectures, sessions, support, PIN oublié, suppression)', async () => {
  // Supervision et données publiques
  for (const chemin of ['/', '/api/health', '/api/ready', '/api/pays', '/api/demo']) assert.equal((await appel('GET', chemin)).statut, 200)

  // Compte et données d'Awa
  const { access_token: jeton } = await connecter('awa')
  const avecJeton = { jeton }
  assert.equal((await appel('GET', `/api/users/${ID.awa}`, avecJeton)).statut, 200)
  assert.equal((await appel('PUT', `/api/users/${ID.awa}`, { jeton, corps: { displayName: 'Awa Ngono' } })).statut, 200)
  assert.equal((await appel('GET', `/api/declarations/${ID.awa}`, avecJeton)).statut, 200)
  const regles = await appel('GET', `/api/forwarding/rules/${ID.awa}`, avecJeton)
  const regle = regles.json.regles[0]
  assert.equal((await appel('PUT', `/api/forwarding/rules/${regle.rule_id}`, { jeton, corps: { isActive: false } })).statut, 200)
  assert.equal((await appel('DELETE', `/api/forwarding/rules/${regle.rule_id}`, avecJeton)).statut, 200)
  assert.equal((await appel('GET', `/api/esim/${ID.awa}`, avecJeton)).statut, 200)
  assert.equal((await appel('POST', '/api/esim/provision', { jeton, corps: { numberId: ID.numeroAwaFR, paysISO: 'FR' } })).statut, 200) // eSIM déjà active
  assert.equal((await appel('GET', '/api/currency/corridors', avecJeton)).statut, 200)
  assert.equal((await appel('GET', `/api/currency/history/${ID.awa}`, avecJeton)).statut, 200)
  assert.equal((await appel('GET', `/api/mirror/${ID.awa}`, avecJeton)).statut, 200)
  assert.equal((await appel('GET', `/api/mirror/consents/${ID.awa}`, avecJeton)).statut, 200)
  assert.equal((await appel('POST', '/api/prediction/feedback', { jeton, corps: { paysISO: 'FR', acceptee: true } })).statut, 200)
  assert.equal((await appel('GET', `/api/prediction/history/${ID.awa}`, avecJeton)).statut, 200)

  // Déclaration : création, répétition (200), annulation
  const declaration = await appel('POST', '/api/declarations/new', { jeton, corps: { paysISO: 'BE', dateDepart: demain } })
  assert.equal(declaration.statut, 201)
  assert.equal((await appel('POST', '/api/declarations/new', { jeton, corps: { paysISO: 'BE', dateDepart: demain } })).statut, 200)
  assert.equal((await appel('PUT', `/api/declarations/${declaration.json.declaration.declaration_id}/cancel`, avecJeton)).statut, 200)

  // Sessions : renouvellement, déconnexion, déconnexion de tous les appareils
  const session = await connecter('awa')
  const renouvelee = await appel('POST', '/api/auth/refresh', { corps: { refreshToken: session.refresh_token } })
  assert.equal(renouvelee.statut, 200)
  assert.equal((await appel('POST', '/api/auth/logout', { jeton: renouvelee.json.tokens.access_token, corps: { refreshToken: renouvelee.json.tokens.refresh_token } })).statut, 200)
  assert.equal((await appel('POST', '/api/auth/logout-all', avecJeton)).statut, 200)

  // Support
  const { access_token: support } = await connecter('support')
  assert.equal((await appel('GET', `/api/users?telephone=${encodeURIComponent(compte('moussa').telephone)}`, { jeton: support })).statut, 200)
  assert.equal((await appel('PUT', `/api/users/${ID.moussa}/kyc`, { jeton: support, corps: { kycStatus: 'VERIFIED' } })).statut, 200)
  assert.equal((await appel('POST', '/api/security/pin/unlock', { jeton: support, corps: { userId: ID.moussa } })).statut, 200)
  assert.equal((await appel('POST', '/api/stock/check', { jeton: support, corps: { paysISO: 'FR' } })).statut, 200)

  // Catalogue des forfaits (choix à l'inscription)
  const forfaits = (await appel('GET', '/api/forfaits')).json.forfaits

  // Abonnement : lecture, changement de forfait, renouvellement automatique
  const { access_token: jetonAwa } = await connecter('awa')
  assert.ok((await appel('GET', `/api/users/${ID.awa}/abonnement`, { jeton: jetonAwa })).json.abonnement)
  const plus = forfaits.find((f) => f.nom === 'Smart Roam Plus')
  assert.equal((await appel('PUT', `/api/users/${ID.awa}/abonnement`, { jeton: jetonAwa, corps: { planId: plus.id } })).statut, 200)
  assert.equal((await appel('PUT', `/api/users/${ID.awa}/abonnement`, { jeton: jetonAwa, corps: { autoRenew: false } })).statut, 200)

  // Lieu de vie : déclaration d'installation à l'étranger, puis suivi par le support
  const demenagement = await appel('POST', `/api/users/${ID.awa}/residence`, {
    jeton: jetonAwa, corps: { residenceStatus: 'STUDENT_ABROAD', currentResidenceCountry: 'FR' }
  })
  assert.equal(demenagement.statut, 201)
  assert.equal((await appel('GET', `/api/users/${ID.awa}/residence`, { jeton: jetonAwa })).json.declarations.length, 1)
  const suivi = await appel('PUT', `/api/users/${ID.awa}/residence/${demenagement.json.declaration.declaration_id}`, {
    jeton: support, corps: { kycLocalStatus: 'IN_PROGRESS', billingTransferred: true }
  })
  assert.equal(suivi.statut, 200)

  // Alerte de fraude traitée par le support
  const alertes = (await appel('GET', '/api/security/fraud-alerts?ouvertes=true', { jeton: support })).json.alertes
  assert.ok(alertes.length > 0)
  assert.ok((await appel('PUT', `/api/security/fraud-alerts/${alertes[0].alert_id}/resolve`, { jeton: support })).json.alerte.resolved_at)

  // PIN oublié (code SMS affiché en démo)
  const telephoneMoussa = compte('moussa').telephone
  const sms = await appel('POST', '/api/auth/otp', { corps: { phoneNumber: telephoneMoussa, motif: 'PIN_OUBLIE' } })
  assert.equal((await appel('POST', '/api/auth/pin-oublie', { corps: { phoneNumber: telephoneMoussa, otpCode: sms.json.codeDemo, nouveauPin: '7391' } })).statut, 200)

  // Inscription par l'ancienne route, puis suppression du compte (confirmée par PIN)
  const telephone = '+2250700000055'
  const code = await appel('POST', '/api/auth/otp', { corps: { phoneNumber: telephone, motif: 'INSCRIPTION' } })
  const inscription = await appel('POST', '/api/users', { corps: { phoneNumber: telephone, countryResidence: 'CI', otpCode: code.json.codeDemo } })
  assert.equal(inscription.statut, 201)
  const jetonInscription = inscription.json.tokens.access_token
  assert.equal((await appel('POST', '/api/security/pin/create', { jeton: jetonInscription, corps: { pin: '4826' } })).statut, 200)
  const verification = await appel('POST', '/api/security/pin/verify', { jeton: jetonInscription, corps: { pin: '4826' } })
  assert.equal((await appel('DELETE', `/api/users/${inscription.json.user.user_id}`, { jeton: verification.json.jetonSensible.access_token })).statut, 200)

  // Idées mises en œuvre : photo, notifications, double authentification,
  // coffre hors connexion, pièces d'identité par pays, tableau de bord.
  await verifierFonctionsAjoutees(support)

  // Erreurs : corps standard { erreur, … }
  assert.equal((await appel('GET', '/api/route-inconnue')).statut, 404)
  assert.equal((await appel('POST', '/api/auth/login', { corps: {} })).statut, 400)
})

test('aucun écart entre les réponses réelles et la spécification', () => {
  assert.deepEqual(contrat.problemes, [])
})

test('le vérificateur détecte une réponse non conforme (contrôle du contrôle)', () => {
  const temoin = creerVerificateurContrat(RACINE)
  temoin.verifier('GET', '/api/pays', 200, { pays: [{ code: 'FR', nom: 'France', numerosDisponibles: 'oui' }], total: 1 })
  temoin.verifier('GET', `/api/users/${ID.awa}/numbers`, 200, { numeros: [], total: 0, limit: 50 }) // offset manquant
  temoin.verifier('POST', '/api/auth/login', 401, { message: 'sans champ erreur' })
  temoin.verifier('GET', '/api/inexistante', 200, {})
  assert.equal(temoin.problemes.length, 4, temoin.problemes.join('\n'))
  assert.match(temoin.problemes[0], /numerosDisponibles must be boolean/)
  assert.match(temoin.problemes[0], /zoneRoaming/)
})

test('chaque réponse documentée a été vérifiée au moins une fois', () => {
  const nonCouvertes = contrat.reponsesDocumentees.filter((reponse) => !contrat.couvertes.has(reponse))
  assert.deepEqual(nonCouvertes, [])
  assert.ok(contrat.reponsesDocumentees.length >= 55, `${contrat.reponsesDocumentees.length} réponses documentées`)
})
