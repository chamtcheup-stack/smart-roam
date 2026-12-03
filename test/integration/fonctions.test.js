'use strict'

// ════════════════════════════════════════════════════════════
// Fonctions ajoutées, rejouées sur la structure de la base RÉELLE
// (database/schema_reel.json, migration 003 comprise) : une écriture que la
// vraie base refuserait est refusée ici aussi.
//   Orange Money (simulé), coffre hors connexion, double authentification,
//   notifications et push (simulé), photo de profil, pièces d'identité par
//   pays, tableau de bord du support, renouvellement des forfaits.
// ════════════════════════════════════════════════════════════

const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { preparer, demarrerApp, CLE_SERVICE } = require('../helpers/contexte')
const { tables: photographie } = require('../../database/schema_reel.json')
const { referentielReel, ID_REFERENTIEL: REF } = require('../fixtures/referentielReel')

const { faux, requerir } = preparer({ photographie, tables: referentielReel(), env: { TRUST_PROXY: 'true' } })
const { codeTOTP } = requerir('src/utils/totp')
const { dechiffrerAuRepos, depuisBytea } = requerir('src/utils/chiffrementRepos')
const { notifier } = requerir('src/utils/notifications')
const { renouvelerAbonnements } = requerir('src/utils/forfaits')

const TELEPHONE = '+237699300001'
const TELEPHONE_AUTRE = '+237699300002'
const PIN = '4826'
const APPAREIL = 'telephone-fonctions-1'
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

let app
let moi
let jeton
let autre
let jetonAutre
let voyage
let secretMfa

before(async () => { app = await demarrerApp(requerir) })
after(() => app.arreter())

const demain = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10)
const connexion = (corps = {}) => app.appel('POST', '/api/auth/login', { corps: { phoneNumber: TELEPHONE, pin: PIN, deviceId: APPAREIL, platform: 'android', ...corps } })
const notificationsDe = (userId, type) => faux.tables.notification.filter((n) => n.user_id === userId && (!type || n.type === type))
const audits = (userId) => faux.tables.audit_log.filter((l) => l.user_id === userId).map((l) => l.action)

describe('Orange Money (simulé) : forfaits et voyages', () => {
  test('forfait payant sans numéro Orange Money : inscription refusée, aucun compte créé', async () => {
    const refus = await app.appel('POST', '/api/users/register', { corps: { phoneNumber: TELEPHONE, countryResidence: 'CM', planId: REF.forfaitPlus, pin: PIN } })
    assert.deepEqual([refus.statut, refus.json.code, refus.json.champ], [400, 'ORANGE_MONEY_REQUIS', 'orangeMoneyAccountId'])
    assert.equal((faux.tables.users || []).some((u) => u.phone_number === TELEPHONE), false)
  })

  test('forfait mensuel : mandat créé, premier mois payé, client notifié', async () => {
    const inscription = await app.appel('POST', '/api/users/register', {
      corps: { phoneNumber: TELEPHONE, countryResidence: 'CM', planId: REF.forfaitPlus, orangeMoneyAccountId: TELEPHONE, displayName: 'Ruth Essomba', pin: PIN }
    })
    assert.equal(inscription.statut, 201, JSON.stringify(inscription.json))
    moi = inscription.json.user.user_id
    assert.equal(inscription.json.user.mfa_active, false)
    const abonnement = faux.tables.subscription.find((s) => s.user_id === moi)
    assert.match(abonnement.orange_money_mandate_id, /^OM-MANDAT-SIMULE-/)
    const [plan] = notificationsDe(moi, 'PLAN')
    assert.match(plan.body, /^2\s500 XAF payés par Orange Money \(référence OM-PAIEMENT-SIMULE-/) // montant à la française
    jeton = (await connexion()).json.tokens.access_token
  })

  test('forfait gratuit : ni mandat ni paiement', async () => {
    const changement = await app.appel('PUT', `/api/users/${moi}/abonnement`, { jeton, corps: { planId: REF.forfaitFree } })
    assert.deepEqual([changement.statut, changement.json.paiement], [200, null])
    assert.equal(changement.json.abonnement.orange_money_mandate_id, null)
  })

  test('forfait par voyage : chaque voyage déclaré est prélevé, une seule fois', async () => {
    const changement = await app.appel('PUT', `/api/users/${moi}/abonnement`, { jeton, corps: { planId: REF.forfaitEssentiel } })
    assert.deepEqual([changement.statut, changement.json.paiement, changement.json.abonnement.billing_cycle], [200, null, 'PER_TRIP'])
    assert.match(changement.json.abonnement.orange_money_mandate_id, /^OM-MANDAT-SIMULE-/)

    const declaration = await app.appel('POST', '/api/declarations/new', { jeton, corps: { userId: moi, paysISO: 'FR', dateDepart: demain() } })
    assert.equal(declaration.statut, 201, JSON.stringify(declaration.json))
    assert.deepEqual([declaration.json.paiement.montant, declaration.json.paiement.devise, declaration.json.paiement.simulation], [4500, 'XAF', true])
    voyage = declaration.json.declaration
    const repetition = await app.appel('POST', '/api/declarations/new', { jeton, corps: { userId: moi, paysISO: 'FR', dateDepart: demain() } })
    assert.equal(repetition.statut, 200)
    assert.equal(notificationsDe(moi, 'PAYMENT').length, 1)
  })

  test('numéro Orange Money ajouté plus tard au profil (PUT /api/users/:id)', async () => {
    const inscription = await app.appel('POST', '/api/users/register', { corps: { phoneNumber: TELEPHONE_AUTRE, countryResidence: 'SN', pin: '3691' } })
    autre = inscription.json.user.user_id
    jetonAutre = inscription.json.tokens.access_token
    const refus = await app.appel('PUT', `/api/users/${autre}/abonnement`, { jeton: jetonAutre, corps: { planId: REF.forfaitEssentiel } })
    assert.deepEqual([refus.statut, refus.json.code], [400, 'ORANGE_MONEY_REQUIS'])
    assert.equal((await app.appel('PUT', `/api/users/${autre}`, { jeton: jetonAutre, corps: {} })).statut, 400)
    const profil = await app.appel('PUT', `/api/users/${autre}`, { jeton: jetonAutre, corps: { orangeMoneyAccountId: '221 76 000 00 02' } })
    assert.deepEqual([profil.statut, profil.json.user.orange_money_account_id], [200, '+221760000002'])
    assert.equal((await app.appel('PUT', `/api/users/${autre}/abonnement`, { jeton: jetonAutre, corps: { planId: REF.forfaitEssentiel } })).statut, 200)
  })
})

describe('coffre hors connexion', () => {
  test('préparé, chiffré en base, voyage et numéro marqués', async () => {
    const coffre = await app.appel('POST', `/api/declarations/${voyage.declaration_id}/coffre`, { jeton, corps: {} })
    assert.equal(coffre.statut, 201, JSON.stringify(coffre.json))
    const { contenu } = coffre.json
    assert.equal(contenu.pays, 'FR')
    assert.equal(contenu.nomAffiche, 'Ruth Essomba')
    assert.equal(coffre.json.coffre.appareilLie, true) // appareil de la connexion

    const ligne = faux.tables.local_vault.find((c) => c.vault_id === coffre.json.coffre.vaultId)
    assert.match(ligne.virtual_number_encrypted, /^\\x[0-9a-f]+$/)
    assert.equal(depuisBytea(ligne.virtual_number_encrypted).includes(contenu.numero.didNumber), false)
    assert.deepEqual(JSON.parse(dechiffrerAuRepos(depuisBytea(ligne.virtual_number_encrypted), moi)), contenu.numero)
    assert.equal(faux.tables.trip_declaration.find((d) => d.declaration_id === voyage.declaration_id).vault_prepared, true)
    assert.equal(faux.tables.virtual_number.find((n) => n.number_id === contenu.numero.numberId).is_offline_mode, true)
  })

  test('nouvelle préparation : version suivante, un seul coffre ; voyage d\'un autre compte introuvable', async () => {
    const coffre = await app.appel('POST', `/api/declarations/${voyage.declaration_id}/coffre`, { jeton, corps: { deviceId: 'appareil-inconnu' } })
    assert.deepEqual([coffre.json.coffre.version, coffre.json.coffre.appareilLie], [2, false])
    assert.equal(faux.tables.local_vault.filter((c) => c.user_id === moi).length, 1)
    assert.equal((await app.appel('POST', `/api/declarations/${voyage.declaration_id}/coffre`, { jeton: jetonAutre, corps: {} })).statut, 404)
  })
})

describe('double authentification', () => {
  test('activation : code faux refusé, secret chiffré en base', async () => {
    assert.equal((await app.appel('POST', '/api/security/mfa/activer', { jeton, corps: { code: '123456' } })).json.code, 'MFA_A_PREPARER')
    const preparation = await app.appel('POST', '/api/security/mfa/preparer', { jeton })
    assert.equal(preparation.statut, 200)
    secretMfa = preparation.json.secret
    assert.equal((await app.appel('POST', '/api/security/mfa/activer', { jeton, corps: { code: '000000' } })).statut, 400)
    const activation = await app.appel('POST', '/api/security/mfa/activer', { jeton, corps: { code: codeTOTP(secretMfa) } })
    assert.deepEqual([activation.statut, activation.json.mfaActive], [200, true])
    const ligne = faux.tables.users.find((u) => u.user_id === moi)
    assert.match(ligne.mfa_secret, /^jwt:/)
    assert.equal(ligne.mfa_secret.includes(secretMfa), false)
    assert.equal((await app.appel('GET', `/api/users/${moi}`, { jeton })).json.user.mfa_active, true)
    assert.equal((await app.appel('POST', '/api/security/mfa/preparer', { jeton })).statut, 409)
    assert.ok(notificationsDe(moi, 'SECURITY').length >= 1)
  })

  test('connexion : code demandé, code faux compté comme un échec, bon code accepté', async () => {
    const sansCode = await connexion()
    assert.deepEqual([sansCode.statut, sansCode.json.code, sansCode.json.champ], [401, 'MFA_REQUIS', 'codeMfa'])
    const codeFaux = await connexion({ codeMfa: '000000' })
    assert.deepEqual([codeFaux.statut, codeFaux.json.code], [401, 'MFA_INVALIDE'])
    assert.ok(audits(moi).includes('MFA_ECHOUEE'))
    const pinFaux = await connexion({ pin: '9999', codeMfa: codeTOTP(secretMfa) })
    assert.equal(pinFaux.statut, 401)
    const reussie = await connexion({ codeMfa: codeTOTP(secretMfa) })
    assert.deepEqual([reussie.statut, reussie.json.user.mfa_active], [200, true])
    jeton = reussie.json.tokens.access_token
  })

  test('désactivation : PIN confirmé exigé ; retrait par le support', async () => {
    assert.equal((await app.appel('POST', '/api/security/mfa/desactiver', { jeton })).json.code, 'CONFIRMATION_PIN_REQUISE')
    const sensible = (await app.appel('POST', '/api/security/pin/verify', { jeton, corps: { pin: PIN } })).json.jetonSensible.access_token
    assert.equal((await app.appel('POST', '/api/security/mfa/desactiver', { jeton: sensible })).json.mfaActive, false)
    assert.equal(faux.tables.users.find((u) => u.user_id === moi).mfa_secret, null)
    assert.equal((await connexion()).statut, 200)

    assert.equal((await app.appel('POST', '/api/security/mfa/reinitialiser', { jeton, corps: { userId: moi } })).statut, 403)
    assert.equal((await app.appel('POST', '/api/security/mfa/reinitialiser', { cle: CLE_SERVICE, corps: { userId: moi } })).statut, 200)
  })
})

describe('notifications', () => {
  test('centre : non lues, marquage ciblé puis global', async () => {
    const centre = await app.appel('GET', `/api/users/${moi}/notifications`, { jeton })
    assert.equal(centre.statut, 200)
    assert.ok(centre.json.nonLues >= 3)
    assert.equal(centre.json.notifications[0].lue, false)
    const premiere = centre.json.notifications[0].id
    const cible = await app.appel('PUT', `/api/users/${moi}/notifications/lues`, { jeton, corps: { ids: [premiere] } })
    assert.deepEqual([cible.json.marquees, cible.json.nonLues], [1, centre.json.nonLues - 1])
    assert.equal((await app.appel('PUT', `/api/users/${moi}/notifications/lues`, { jeton, corps: { ids: 'tout' } })).statut, 400)
    assert.equal((await app.appel('PUT', `/api/users/${moi}/notifications/lues`, { jeton, corps: {} })).json.nonLues, 0)
    assert.equal((await app.appel('GET', `/api/users/${moi}/notifications?nonLues=true`, { jeton })).json.total, 0)
    assert.equal((await app.appel('GET', `/api/users/${moi}/notifications`, { jeton: jetonAutre })).statut, 403)
  })

  test('jeton push : enregistré sur l\'appareil, push simulé, jeton repris par un autre compte', async () => {
    const jetonPush = 'ExponentPushToken[fonctions-test-0001]'
    assert.equal((await app.appel('PUT', `/api/users/${moi}/push-token`, { jeton, corps: { pushToken: jetonPush } })).json.pushActif, true)
    assert.equal(faux.tables.device.find((d) => d.user_id === moi && d.device_fingerprint === APPAREIL).push_token, jetonPush)
    const notification = await notifier(moi, { type: 'SECURITY', titre: 'Test', message: 'Push simulé' })
    assert.ok(faux.tables.notification.find((n) => n.notification_id === notification.notification_id).pushed_at)
    assert.equal(await notifier(moi, { type: 'INCONNU', titre: 'x', message: 'y' }), null)

    // Même téléphone, autre compte : le jeton ne vise plus que le nouveau titulaire.
    assert.equal((await app.appel('PUT', `/api/users/${autre}/push-token`, { jeton: jetonAutre, corps: { pushToken: jetonPush, deviceId: 'telephone-partage' } })).statut, 200)
    assert.equal(faux.tables.device.filter((d) => d.push_token === jetonPush).map((d) => d.user_id).join(), autre)
    assert.equal((await app.appel('PUT', `/api/users/${moi}/push-token`, { jeton, corps: { pushToken: null } })).json.pushActif, false)
  })
})

describe('photo de profil', () => {
  test('envoi vérifié, servie par l\'API, remplacée puis retirée', async () => {
    const envoi = await app.appel('PUT', `/api/users/${moi}/photo`, { jeton, corps: { image: PNG_1PX } })
    assert.equal(envoi.statut, 200, JSON.stringify(envoi.json))
    assert.match(envoi.json.avatarUrl, new RegExp(`^/api/medias/avatars/${moi}/[a-f0-9]{32}\\.png$`))
    assert.equal(faux.tables.users.find((u) => u.user_id === moi).avatar_url, envoi.json.avatarUrl)
    const image = await app.appel('GET', envoi.json.avatarUrl)
    assert.deepEqual([image.statut, image.entetes.get('content-type'), image.entetes.get('x-content-type-options')], [200, 'image/png', 'nosniff'])

    const remplacement = await app.appel('PUT', `/api/users/${moi}/photo`, { jeton, corps: { image: `data:image/png;base64,${PNG_1PX}` } })
    assert.notEqual(remplacement.json.avatarUrl, envoi.json.avatarUrl)
    assert.equal((await app.appel('GET', envoi.json.avatarUrl)).statut, 404) // ancienne photo effacée

    assert.equal((await app.appel('PUT', `/api/users/${moi}/photo`, { jeton, corps: { image: Buffer.from('<svg onload=alert(1)>').toString('base64') } })).statut, 400)
    assert.equal((await app.appel('PUT', `/api/users/${moi}/photo`, { jeton, corps: { image: 'pas du base64 !' } })).statut, 400)
    const tropLourde = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(2 * 1024 * 1024)]).toString('base64')
    assert.equal((await app.appel('PUT', `/api/users/${moi}/photo`, { jeton, corps: { image: tropLourde } })).statut, 400)
    assert.equal((await app.appel('PUT', `/api/users/${autre}/photo`, { jeton, corps: { image: PNG_1PX } })).statut, 403)
    assert.equal((await app.appel('GET', `/api/medias/avatars/${moi}/..%2F..%2Fsecret.png`)).statut, 404)

    const retrait = await app.appel('DELETE', `/api/users/${moi}/photo`, { jeton })
    assert.deepEqual([retrait.statut, retrait.json.user.avatar_url], [200, null])
    assert.equal((await app.appel('GET', remplacement.json.avatarUrl)).statut, 404)
  })

  test('les autres routes gardent la limite de 100 ko', async () => {
    const enorme = await app.appel('PUT', `/api/users/${moi}`, { jeton, corps: { displayName: 'A'.repeat(200 * 1024) } })
    assert.equal(enorme.statut, 413)
  })
})

describe('support : pièces d\'identité par pays et tableau de bord', () => {
  test('pièces d\'identité : liste générique, puis celles du pays', async () => {
    const avant = (await app.appel('GET', '/api/pays')).json.pays.find((p) => p.code === 'SN')
    assert.equal(avant.piecesKycParDefaut, true)
    assert.equal((await app.appel('PUT', '/api/pays/SN/kyc', { jeton, corps: { documents: ['Passeport'] } })).statut, 403)
    assert.equal((await app.appel('PUT', '/api/pays/SN/kyc', { cle: CLE_SERVICE, corps: { documents: [] } })).statut, 400)
    assert.equal((await app.appel('PUT', '/api/pays/ZZ/kyc', { cle: CLE_SERVICE, corps: { documents: ['Passeport'] } })).statut, 404)
    const maj = await app.appel('PUT', '/api/pays/SN/kyc', { cle: CLE_SERVICE, corps: { documents: ['Carte nationale d\'identité CEDEAO', 'Passeport'], remarques: 'Exemple de test' } })
    assert.equal(maj.statut, 200)
    const apres = (await app.appel('GET', '/api/pays')).json.pays.find((p) => p.code === 'SN')
    assert.deepEqual([apres.piecesKyc, apres.piecesKycParDefaut, apres.remarquesKyc], [['Carte nationale d\'identité CEDEAO', 'Passeport'], false, 'Exemple de test'])
  })

  test('tableau de bord : réservé au support, indicateurs cohérents', async () => {
    assert.equal((await app.appel('GET', '/api/support/tableau-de-bord', { jeton })).statut, 403)
    const tableau = await app.appel('GET', '/api/support/tableau-de-bord', { cle: CLE_SERVICE })
    assert.equal(tableau.statut, 200)
    assert.deepEqual([tableau.json.clients.total, tableau.json.clients.kycEnAttente], [2, 2])
    assert.deepEqual([tableau.json.forfaits.abonnementsActifs, tableau.json.forfaits.parVoyage], [2, 2])
    assert.equal(tableau.json.voyages.aVenir, 1)
    assert.deepEqual(tableau.json.aTraiter.stocksCritiques, [])
  })
})

describe('maintenance : forfaits mensuels échus', () => {
  test('renouvelé par Orange Money si demandé, sinon expiré et retour au forfait gratuit', async () => {
    assert.equal((await app.appel('PUT', `/api/users/${moi}/abonnement`, { jeton, corps: { planId: REF.forfaitPlus } })).statut, 200)
    assert.equal((await app.appel('PUT', `/api/users/${autre}/abonnement`, { jeton: jetonAutre, corps: { planId: REF.forfaitPremium, autoRenew: false } })).statut, 200)
    const hier = new Date(Date.now() - 86400000).toISOString()
    for (const abonnement of faux.tables.subscription) abonnement.current_period_end = hier

    assert.deepEqual(await renouvelerAbonnements(new Date()), { renouveles: 1, expires: 1 })
    const renouvele = faux.tables.subscription.find((s) => s.user_id === moi)
    assert.equal(renouvele.status, 'ACTIVE')
    assert.ok(Date.parse(renouvele.current_period_end) > Date.now())
    assert.equal(notificationsDe(moi, 'PLAN_RENEWAL').length, 1)

    assert.equal(faux.tables.subscription.find((s) => s.user_id === autre).status, 'EXPIRED')
    assert.equal(faux.tables.users.find((u) => u.user_id === autre).plan_id, REF.forfaitFree)
    assert.deepEqual(await renouvelerAbonnements(new Date()), { renouveles: 0, expires: 0 })
  })
})
