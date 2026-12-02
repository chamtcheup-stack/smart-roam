'use strict'

const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { preparer, demarrerApp, CLE_SERVICE, ADMIN_ID } = require('../helpers/contexte')

const AUTRE = 'b0000000-0000-4000-8000-000000000002'
const REGLE_AUTRE = 'c0000000-0000-4000-8000-000000000003'

// TRUST_PROXY : chaque test présente sa propre IP (X-Forwarded-For),
// les limiteurs par adresse restent indépendants d'un test à l'autre.
const { faux, requerir } = preparer({
  env: { TRUST_PROXY: 'true', LIMITE_ECHECS_CONNEXION_IP_15MIN: '8' },
  tables: {
    country: [
      { country_iso: 'CM', name_fr: 'Cameroun', data_region: 'af-south-1', did_enabled: true },
      { country_iso: 'FR', name_fr: 'France', data_region: 'eu-west-1', did_enabled: true }
    ],
    subscription_plan: [
      { plan_id: 'd1000000-0000-4000-8000-000000000001', name: 'Smart Roam Free', price_xaf: 0, billing_type: 'FREE', max_virtual_numbers: 1, includes_esim: false, is_active: true },
      { plan_id: 'd1000000-0000-4000-8000-000000000002', name: 'Ancien forfait', price_xaf: 1000, billing_type: 'MONTHLY', max_virtual_numbers: 1, includes_esim: false, is_active: false }
    ],
    users: [
      { user_id: ADMIN_ID, phone_number: '+33600000001', country_of_residence: 'FR', kyc_status: 'VERIFIED' },
      { user_id: AUTRE, phone_number: '+33600000002', country_of_residence: 'FR', kyc_status: 'PENDING' }
    ],
    session: [],
    device: [],
    fraud_profile: [],
    audit_log: [],
    forwarding_rule: [{ rule_id: REGLE_AUTRE, user_id: AUTRE, number_id: null, trigger_condition: 'ALWAYS', action: 'RING', is_active: true, priority: 1 }],
    did_pool: []
  },
  contraintesUniques: { users: ['phone_number'] }
})
const { genererTokens, verifierToken } = requerir('src/algorithms/algo10_zeroTrustJWT')

let app
let ipSuivante = 10
const depuis = (options = {}) => ({ ...options, entetes: { 'x-forwarded-for': `198.51.100.${ipSuivante}`, ...options.entetes } })
const nouvelleIP = () => { ipSuivante += 1 }

const TELEPHONE = '+237699111222'
let moi
let jetonInscription

before(async () => {
  app = await demarrerApp(requerir)
  const inscription = await app.appel('POST', '/api/users/register', depuis({ corps: { phoneNumber: TELEPHONE, countryResidence: 'cm' } }))
  assert.equal(inscription.statut, 201)
  moi = inscription.json.user.user_id
  jetonInscription = inscription.json.tokens.access_token
  const pin = await app.appel('POST', '/api/security/pin/create', depuis({ jeton: jetonInscription, corps: { pin: '4821' } }))
  assert.equal(pin.statut, 200)
})
after(() => app.arreter())

const connexion = async (pin = '4821', telephone = TELEPHONE) =>
  app.appel('POST', '/api/auth/login', depuis({ corps: { phoneNumber: telephone, pin, deviceId: 'iphone-1' } }))

describe('inscription et PIN', () => {
  test('inscription : jetons fournis, doublon refusé, profil de fraude créé', async () => {
    nouvelleIP()
    assert.ok(jetonInscription)
    const doublon = await app.appel('POST', '/api/users/register', depuis({ corps: { phoneNumber: '237 699 111 222', countryResidence: 'CM' } }))
    assert.equal(doublon.statut, 409)
    assert.equal(faux.tables.fraud_profile.length, 1)
  })

  test('PIN stocké en scrypt poivré, jamais en clair', () => {
    const utilisateur = faux.tables.users.find((u) => u.user_id === moi)
    assert.match(utilisateur.pin_hash, /^scrypt\$v=1\$N=32768,r=8,p=3\$poivre=1\$/)
    assert.doesNotMatch(utilisateur.pin_hash, /4821/)
  })

  test('changement de PIN : ancien PIN exigé et vérifié, PIN identique refusé', async () => {
    nouvelleIP()
    const { json } = await connexion()
    const jeton = json.tokens.access_token
    assert.equal((await app.appel('POST', '/api/security/pin/create', depuis({ jeton, corps: { pin: '5937' } }))).statut, 400)
    assert.equal((await app.appel('POST', '/api/security/pin/create', depuis({ jeton, corps: { pin: '5937', ancienPin: '0001' } }))).statut, 403)
    assert.equal((await app.appel('POST', '/api/security/pin/create', depuis({ jeton, corps: { pin: '4821', ancienPin: '4821' } }))).statut, 400)
  })
})

describe('connexion et cycle de vie des jetons', () => {
  test('connexion réussie (numéro saisi avec espaces) ; compte inconnu → message générique', async () => {
    nouvelleIP()
    const reussie = await app.appel('POST', '/api/auth/login', depuis({ corps: { phoneNumber: '+237 699 111 222', pin: '4821' } }))
    assert.equal(reussie.statut, 200)
    assert.equal(reussie.json.user.user_id, moi)
    const inconnu = await connexion('4821', '+237699999999')
    assert.deepEqual([inconnu.statut, inconnu.json.erreur], [401, 'Numéro de téléphone ou PIN incorrect'])
  })

  test('refresh : rotation, puis réutilisation détectée → toutes les sessions révoquées', async () => {
    nouvelleIP()
    const { json } = await connexion()
    const rotation = await app.appel('POST', '/api/auth/refresh', depuis({ corps: { refreshToken: json.tokens.refresh_token } }))
    assert.equal(rotation.statut, 200)
    assert.notEqual(rotation.json.tokens.refresh_token, json.tokens.refresh_token)
    const reutilisation = await app.appel('POST', '/api/auth/refresh', depuis({ corps: { refreshToken: json.tokens.refresh_token } }))
    assert.equal(reutilisation.statut, 401)
    const apres = await app.appel('GET', `/api/users/${moi}`, depuis({ jeton: rotation.json.tokens.access_token }))
    assert.deepEqual([apres.statut, apres.json.code], [401, 'TOKENS_REVOQUES'])
  })

  test('logout : le jeton de la session est révoqué immédiatement', async () => {
    nouvelleIP()
    await new Promise((resolve) => setTimeout(resolve, 5))
    const { json } = await connexion()
    const jeton = json.tokens.access_token
    assert.equal((await app.appel('POST', '/api/auth/logout', depuis({ jeton, corps: { refreshToken: json.tokens.refresh_token } }))).statut, 200)
    const apres = await app.appel('GET', `/api/users/${moi}`, depuis({ jeton }))
    assert.deepEqual([apres.statut, apres.json.code], [401, 'SESSION_REVOQUEE'])
  })

  test('verrouillage après 5 échecs (429 + Retry-After) et audit', async () => {
    nouvelleIP()
    let derniere
    for (let i = 0; i < 6; i++) derniere = await connexion('1357', '+33600000002')
    assert.equal(derniere.statut, 429)
    assert.ok(Number(derniere.entetes.get('retry-after')) > 0)
    const actions = faux.tables.audit_log.map((ligne) => ligne.action)
    assert.ok(actions.includes('CONNEXION_ECHOUEE') && actions.includes('COMPTE_VERROUILLE') && actions.includes('CONNEXION_REUSSIE'))
  })

  test('IP partagée (CGNAT) : seuls les échecs sont comptés, les réussites restent possibles', async () => {
    nouvelleIP()
    for (let i = 0; i < 3; i++) assert.equal((await connexion()).statut, 200)
    const echecs = []
    for (let i = 0; i < 9; i++) echecs.push(await connexion('1357', `+2376990000${10 + i}`))
    assert.equal(echecs[7].statut, 401) // 8 échecs, sur 8 comptes différents
    assert.equal(echecs[8].statut, 429) // seuil d'échecs de cette IP atteint
    assert.match(echecs[8].json.erreur, /échecs de connexion depuis cette adresse/)
    nouvelleIP()
    assert.equal((await connexion()).statut, 200) // une autre IP n'est pas affectée
  })

  test('appareil enregistré à la connexion : nouveau, puis connu (règle anti-fraude DEVICE)', async () => {
    nouvelleIP()
    const appel = () => app.appel('POST', '/api/auth/login', depuis({ corps: { phoneNumber: TELEPHONE, pin: '4821', deviceId: 'pixel-neuf', platform: 'android' } }))
    assert.equal(verifierToken((await appel()).json.tokens.access_token).appareilConnu, false)
    assert.equal(verifierToken((await appel()).json.tokens.access_token).appareilConnu, true)
    // Identifiant de l'application : empreinte de l'appareil ; une seule ligne, plateforme conservée.
    const appareils = faux.tables.device.filter((ligne) => ligne.user_id === moi && ligne.device_fingerprint === 'pixel-neuf')
    assert.deepEqual(appareils.map((ligne) => ligne.platform), ['ANDROID'])
  })

  test('verrou progressif partagé entre vérification du PIN et connexion ; déverrouillage administrateur', async () => {
    nouvelleIP()
    const admin = (await genererTokens({ userId: ADMIN_ID, role: 'ADMIN' })).access_token
    const deverrouillage = await app.appel('POST', '/api/security/pin/unlock', depuis({ jeton: admin, corps: { userId: AUTRE } }))
    assert.equal(deverrouillage.json.etaitVerrouille, true) // verrouillé par le test précédent

    const jetonAutre = (await genererTokens({ userId: AUTRE, role: 'USER' })).access_token
    for (let i = 0; i < 3; i++) {
      const verification = await app.appel('POST', '/api/security/pin/verify', depuis({ jeton: jetonAutre, corps: { pin: '1357' } }))
      assert.equal(verification.json.valide, false)
    }
    assert.equal((await connexion('1357', '+33600000002')).statut, 401)
    assert.equal((await connexion('1357', '+33600000002')).statut, 429) // 3 + 2 échecs cumulés

    const utilisateurRefuse = await app.appel('POST', '/api/security/pin/unlock', depuis({ jeton: jetonAutre, corps: { userId: AUTRE } }))
    assert.equal(utilisateurRefuse.statut, 403)
    assert.equal((await app.appel('POST', '/api/security/pin/unlock', depuis({ cle: CLE_SERVICE, corps: { userId: AUTRE } }))).json.etaitVerrouille, true)
    assert.equal((await connexion('1357', '+33600000002')).statut, 401) // de nouveau autorisé à essayer
  })

  test('changement de PIN valide → anciennes sessions révoquées', async () => {
    nouvelleIP()
    const { json } = await connexion()
    const jeton = json.tokens.access_token
    const changement = await app.appel('POST', '/api/security/pin/create', depuis({ jeton, corps: { pin: '5937', ancienPin: '4821' } }))
    assert.equal(changement.statut, 200)
    assert.equal((await app.appel('GET', `/api/users/${moi}`, depuis({ jeton }))).statut, 401)
    assert.equal((await connexion('5937')).statut, 200)
  })
})

describe('autorisations (IDOR et rôles)', () => {
  let jeton
  before(async () => {
    jeton = (await genererTokens({ userId: moi, role: 'USER' })).access_token
  })

  test('sans jeton ou jeton falsifié → 401', async () => {
    nouvelleIP()
    assert.equal((await app.appel('GET', `/api/users/${moi}`, depuis())).statut, 401)
    assert.equal((await app.appel('GET', `/api/users/${moi}`, depuis({ jeton: 'abc.def.ghi' }))).json.code, 'TOKEN_INVALIDE')
  })

  test('données d\'un autre compte inaccessibles', async () => {
    nouvelleIP()
    assert.equal((await app.appel('GET', `/api/users/${moi}`, depuis({ jeton }))).statut, 200)
    assert.equal((await app.appel('GET', `/api/users/${AUTRE}`, depuis({ jeton }))).statut, 403)
    assert.equal((await app.appel('GET', `/api/forwarding/rules/${AUTRE}`, depuis({ jeton }))).statut, 403)
    assert.equal((await app.appel('DELETE', `/api/forwarding/rules/${REGLE_AUTRE}`, depuis({ jeton }))).statut, 404)
    assert.equal((await app.appel('POST', '/api/prediction/suggest', depuis({ jeton, corps: { userId: AUTRE } }))).statut, 403)
  })

  test('opérations privilégiées refusées à un utilisateur', async () => {
    nouvelleIP()
    assert.equal((await app.appel('PUT', `/api/users/${moi}/kyc`, depuis({ jeton, corps: { kycStatus: 'VERIFIED' } }))).statut, 403)
    assert.equal((await app.appel('GET', '/api/stock/pools', depuis({ jeton }))).statut, 403)
    assert.equal((await app.appel('POST', '/api/forwarding/evaluate', depuis({ jeton, corps: { numeroAppele: '+33700000000', numeroAppelant: '+33611111111' } }))).statut, 403)
    assert.equal((await app.appel('POST', '/api/security/waf/analyze', depuis({ jeton }))).statut, 403)
  })

  test('clé de service et administrateur', async () => {
    nouvelleIP()
    assert.equal((await app.appel('GET', '/api/stock/pools', depuis({ cle: 'mauvaise-cle' }))).statut, 401)
    assert.equal((await app.appel('GET', '/api/stock/pools', depuis({ cle: CLE_SERVICE }))).statut, 200)
    const admin = (await genererTokens({ userId: ADMIN_ID, role: 'ADMIN' })).access_token
    const kyc = await app.appel('PUT', `/api/users/${moi}/kyc`, depuis({ jeton: admin, corps: { kycStatus: 'VERIFIED' } }))
    assert.deepEqual([kyc.statut, kyc.json.kyc_status], [200, 'VERIFIED'])
    const analyse = await app.appel('POST', '/api/security/waf/analyze', depuis({ cle: CLE_SERVICE, corps: { payload: "x' OR '1'='1" } }))
    assert.equal(analyse.json.decision, 'BLOCK') // simulation : l'appelant n'est pas bloqué
    assert.equal((await app.appel('GET', '/api/health', depuis())).statut, 200)
  })

  test('suppression du compte : confirmation par PIN exigée, sessions révoquées', async () => {
    nouvelleIP()
    const { json } = await connexion('5937')
    const jetonSuppression = json.tokens.access_token
    const sansPIN = await app.appel('DELETE', `/api/users/${moi}`, depuis({ jeton: jetonSuppression }))
    assert.deepEqual([sansPIN.statut, sansPIN.json.code], [401, 'CONFIRMATION_PIN_REQUISE'])

    const verification = await app.appel('POST', '/api/security/pin/verify', depuis({ jeton: jetonSuppression, corps: { pin: '5937' } }))
    const sensible = verification.json.jetonSensible
    assert.equal(sensible.expires_in, 300)
    assert.equal(verifierToken(sensible.access_token).sensible, true)

    assert.equal((await app.appel('DELETE', `/api/users/${moi}`, depuis({ jeton: sensible.access_token }))).statut, 200)
    assert.equal((await app.appel('GET', `/api/users/${moi}`, depuis({ jeton: jetonSuppression }))).statut, 401)
    const admin = (await genererTokens({ userId: ADMIN_ID, role: 'ADMIN' })).access_token
    assert.equal((await app.appel('GET', `/api/users/${moi}`, depuis({ jeton: admin }))).statut, 404)

    // Données personnelles anonymisées : le numéro peut servir à une nouvelle inscription.
    const supprime = faux.tables.users.find((u) => u.user_id === moi)
    assert.deepEqual([supprime.phone_number, supprime.pin_hash], [`supprime-${moi}`, null])
    const reinscription = await app.appel('POST', '/api/users/register', depuis({ corps: { phoneNumber: TELEPHONE, countryResidence: 'CM' } }))
    assert.equal(reinscription.statut, 201)
    assert.notEqual(reinscription.json.user.user_id, moi)
  })
})

describe('inscription complète (informations du client et PIN en une fois)', () => {
  test('compte enregistré complet : reconnexion avec le seul numéro et le PIN', async () => {
    nouvelleIP()
    const inscription = await app.appel('POST', '/api/users/register', depuis({
      corps: {
        phoneNumber: '+237 699 111 333',
        countryResidence: 'CM',
        displayName: '  Ndèye   N’Diaye ',
        residenceStatus: 'student_abroad',
        currentResidenceCountry: 'fr',
        orangeMoneyAccountId: '+237 699 111 333',
        planId: 'd1000000-0000-4000-8000-000000000001',
        pin: '5826'
      }
    }))
    assert.equal(inscription.statut, 201)
    const { user } = inscription.json
    assert.deepEqual(
      [user.display_name, user.residence_status, user.current_residence_country, user.orange_money_account_id, user.plan_id],
      ['Ndèye N’Diaye', 'STUDENT_ABROAD', 'FR', '+237699111333', 'd1000000-0000-4000-8000-000000000001']
    )
    assert.deepEqual([user.home_orange_affiliate, user.kyc_status, user.role], ['Orange Cameroun', 'PENDING', 'USER'])
    const ligne = faux.tables.users.find((u) => u.user_id === user.user_id)
    assert.equal(ligne.user_origin_type, 'ORANGE_NATIVE')
    // Profil de fraude créé et relié au compte.
    const profil = faux.tables.fraud_profile.find((p) => p.user_id === user.user_id)
    assert.equal(ligne.behavior_profile_id, profil.profile_id)
    assert.match(ligne.pin_hash, /^scrypt\$/)
    assert.doesNotMatch(ligne.pin_hash, /5826/)
    assert.ok(faux.tables.audit_log.some((entree) => entree.user_id === user.user_id && entree.action === 'COMPTE_CREE'))

    // Déconnexion par erreur : aucune nouvelle inscription, le PIN suffit.
    const retour = await connexion('5826', '+237699111333')
    assert.equal(retour.statut, 200)
    assert.equal(retour.json.user.display_name, 'Ndèye N’Diaye')
  })

  test('saisie invalide : refusée avant toute création de compte', async () => {
    nouvelleIP()
    const avant = faux.tables.users.length
    const cas = [
      [{ pin: '1111' }, 'pin'],
      [{ pin: '12a4' }, 'pin'],
      [{ displayName: 'Awa 2' }, 'displayName'],
      [{ displayName: 'A' }, 'displayName'],
      [{ residenceStatus: 'TOURISTE' }, 'residenceStatus'],
      [{ residenceStatus: 'NON_RESIDENT' }, 'residenceStatus'],
      [{ residenceStatus: 'EXPAT_PERMANENT', currentResidenceCountry: 'ZZ' }, 'currentResidenceCountry'],
      [{ orangeMoneyAccountId: 'abc' }, 'orangeMoneyAccountId'],
      [{ planId: 'd1000000-0000-4000-8000-000000000099' }, 'planId'],
      [{ planId: 'd1000000-0000-4000-8000-000000000002' }, 'planId'] // forfait plus proposé
    ]
    for (const [champs, champ] of cas) {
      const reponse = await app.appel('POST', '/api/users/register', depuis({ corps: { phoneNumber: '+237699111444', countryResidence: 'CM', ...champs } }))
      assert.deepEqual([reponse.statut, reponse.json.champ], [400, champ], JSON.stringify(champs))
    }
    assert.equal(faux.tables.users.length, avant)
  })

  test('résident : le pays de vie actuel est le pays de résidence', async () => {
    nouvelleIP()
    const inscription = await app.appel('POST', '/api/users/register', depuis({
      corps: { phoneNumber: '+237699111666', countryResidence: 'CM', residenceStatus: 'RESIDENT', currentResidenceCountry: 'FR', pin: '5826' }
    }))
    assert.deepEqual([inscription.statut, inscription.json.user.current_residence_country], [201, 'CM'])
  })

  test('forfaits proposés : actifs seulement, du moins cher au plus cher', async () => {
    const { statut, json } = await app.appel('GET', '/api/forfaits')
    assert.equal(statut, 200)
    assert.deepEqual(json.forfaits.map((f) => [f.nom, f.prix, f.facturation]), [['Smart Roam Free', 0, 'FREE']])
  })

  test('développement : le code SMS est signalé comme écrit dans le journal du serveur', async () => {
    nouvelleIP()
    const sms = await app.appel('POST', '/api/auth/otp', depuis({ corps: { phoneNumber: '+237699111555', motif: 'INSCRIPTION' } }))
    assert.equal(sms.statut, 200)
    assert.equal(sms.json.codeDansJournalServeur, true)
    assert.equal('codeDemo' in sms.json, false)
  })
})
