'use strict'

// ════════════════════════════════════════════════════════════
// Base RÉELLE : structure et règles de la base Supabase de production
// (database/schema_reel.json : colonnes, valeurs autorisées, champs
// obligatoires, identifiants uuid, unicités, valeurs par défaut) et son
// référentiel (pays, forfaits, partenaires, stocks, couloirs de change).
// Chaque parcours du serveur y est rejoué : une écriture que la vraie base
// refuserait est refusée ici aussi, et le test le voit.
// ════════════════════════════════════════════════════════════

const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { preparer, demarrerApp, CLE_SERVICE } = require('../helpers/contexte')
const { tables: photographie } = require('../../database/schema_reel.json')
const { referentielReel, ID_REFERENTIEL: REF } = require('../fixtures/referentielReel')

const { faux, requerir } = preparer({ photographie, tables: referentielReel(), env: { TRUST_PROXY: 'true' } })
const { verifierSchema } = requerir('src/outils/verificationSchema')
const { SCHEMA_ATTENDU } = requerir('src/outils/schemaAttendu')

const TELEPHONE = '+237699200001'
const PIN = '4826'
const valeursAdmises = (table, colonne) => photographie[table].valeurs[colonne]

let app
let moi
let jeton
let numeroFR
before(async () => { app = await demarrerApp(requerir) })
after(() => app.arreter())

const demain = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10)
const connecter = async (corps = {}) => {
  const reponse = await app.appel('POST', '/api/auth/login', { corps: { phoneNumber: TELEPHONE, pin: PIN, deviceId: 'app-telephone-1', platform: 'ios', ...corps } })
  assert.equal(reponse.statut, 200, JSON.stringify(reponse.json))
  return reponse.json.tokens.access_token
}

describe('base réelle du 02/12/2026', () => {
  test('structure : chaque colonne utilisée par le serveur existe dans la base', async () => {
    for (const { table, colonnes } of SCHEMA_ATTENDU) {
      assert.ok(photographie[table], `table ${table} absente de la base réelle`)
      for (const colonne of Object.keys(colonnes)) {
        assert.ok(colonne in photographie[table].colonnes, `colonne ${table}.${colonne} absente de la base réelle`)
      }
    }
    const rapport = await verifierSchema(faux)
    assert.deepEqual([rapport.conforme, rapport.bloquants], [true, []])
    assert.deepEqual(rapport.tables.filter((t) => t.statut !== 'OK').map((t) => t.table), [])
  })

  test('référentiel : pays (monnaie, eSIM) et forfaits proposés à l\'inscription', async () => {
    const pays = (await app.appel('GET', '/api/pays')).json.pays
    const { PIECES_KYC_PAR_DEFAUT } = requerir('src/controllers/paysControllers')
    // kyc_requirements vaut {} dans la base réelle : liste générique, signalée comme telle.
    assert.deepEqual(pays.find((p) => p.code === 'CM'), {
      code: 'CM', nom: 'Cameroun', numerosDisponibles: true, zoneRoaming: null, devise: 'XAF', esimDisponible: true,
      regulateur: 'ARTAC', piecesKyc: [...PIECES_KYC_PAR_DEFAUT], piecesKycParDefaut: true, remarquesKyc: null
    })
    const forfaits = (await app.appel('GET', '/api/forfaits')).json.forfaits
    assert.deepEqual(forfaits.map((f) => [f.nom, f.prix, f.facturation]), [
      ['Smart Roam Free', 0, 'FREE'],
      ['Smart Roam Résidence', 0, 'MONTHLY'],
      ['Smart Roam Plus', 2500, 'MONTHLY'],
      ['Pack Mobilité Essentiel', 4500, 'PER_TRIP'],
      ['Smart Roam Premium', 6000, 'MONTHLY'],
      ['Pack Mobilité Famille', 9000, 'MONTHLY'],
      ['Pack Mobilité Business', 12000, 'MONTHLY']
    ])
  })

  test('inscription complète : chaque information déclarée est enregistrée', async () => {
    const inscription = await app.appel('POST', '/api/users/register', {
      corps: {
        phoneNumber: TELEPHONE,
        countryResidence: 'CM',
        displayName: 'Ruth Essomba',
        residenceStatus: 'EXPAT_PERMANENT',
        currentResidenceCountry: 'FR',
        orangeMoneyAccountId: TELEPHONE,
        planId: REF.forfaitPlus,
        pin: PIN
      }
    })
    assert.equal(inscription.statut, 201, JSON.stringify(inscription.json))
    moi = inscription.json.user.user_id
    const ligne = faux.tables.users.find((u) => u.user_id === moi)
    assert.deepEqual(
      [ligne.display_name, ligne.residence_status, ligne.current_residence_country, ligne.orange_money_account_id, ligne.plan_id],
      ['Ruth Essomba', 'EXPAT_PERMANENT', 'FR', TELEPHONE, REF.forfaitPlus]
    )
    assert.deepEqual([ligne.home_orange_affiliate, ligne.data_region, ligne.user_origin_type], ['Orange Cameroun', 'af-south-1', 'ORANGE_NATIVE'])
    // Valeurs par défaut de la base et profil de fraude relié.
    assert.deepEqual([ligne.kyc_status, ligne.role, ligne.global_identity_status], ['PENDING', 'USER', 'PENDING_SYNC'])
    assert.ok(ligne.updated_at)
    assert.equal(ligne.behavior_profile_id, faux.tables.fraud_profile.find((p) => p.user_id === moi).profile_id)
    assert.match(ligne.pin_hash, /^scrypt\$/)

    // Abonnement au forfait choisi (mensuel : un mois, renouvelé automatiquement).
    const abonnement = faux.tables.subscription.find((s) => s.user_id === moi)
    assert.deepEqual([abonnement.plan_id, abonnement.status, abonnement.billing_cycle, abonnement.auto_renew], [REF.forfaitPlus, 'ACTIVE', 'MONTHLY', true])
    const jours = (Date.parse(abonnement.current_period_end) - Date.parse(abonnement.current_period_start)) / 86400000
    assert.ok(jours >= 28 && jours <= 31)
    // Installation hors du pays de résidence : déclaration suivie par le support.
    const residence = faux.tables.residence_declaration.find((d) => d.user_id === moi)
    assert.deepEqual(
      [residence.origin_country, residence.destination_country, residence.residence_type, residence.kyc_local_status, residence.billing_transferred],
      ['CM', 'FR', 'PERMANENT', 'NOT_STARTED', false]
    )
  })

  test('connexion : appareil enregistré par son empreinte et sa plateforme', async () => {
    await connecter() // appareil inconnu à la première connexion
    jeton = await connecter() // reconnu ensuite : la règle anti-fraude DEVICE ne joue plus
    const appareils = faux.tables.device.filter((d) => d.user_id === moi)
    assert.equal(appareils.length, 1)
    assert.match(appareils[0].device_id, /^[0-9a-f-]{36}$/)
    assert.deepEqual([appareils[0].device_fingerprint, appareils[0].platform], ['app-telephone-1', 'IOS'])
  })

  test('voyage : numéro réservé à la déclaration, arrivée détectée par les signaux', async () => {
    const declaration = await app.appel('POST', '/api/declarations/new', { jeton, corps: { paysISO: 'FR', dateDepart: demain() } })
    assert.equal(declaration.statut, 201, JSON.stringify(declaration.json))
    numeroFR = declaration.json.numeroVirtuel.number_id
    const numero = faux.tables.virtual_number.find((n) => n.number_id === numeroFR)
    assert.deepEqual([numero.status, numero.did_number.startsWith('+3370000')], ['AWAITING_ARRIVAL', true])
    // L'historique n'est pas daté d'une arrivée tant qu'elle n'a pas eu lieu.
    const avant = faux.tables.travel_history.find((h) => h.user_id === moi)
    assert.deepEqual([avant.arrival_detected_at, avant.detection_method], [null, 'MANUAL'])

    assert.equal((await app.appel('POST', '/api/geolocalisation/cellid', { jeton, corps: { cellId: 'CM-624-02-1' } })).statut, 200)
    const arrivee = await app.appel('POST', '/api/geolocalisation/arrivee', {
      jeton, corps: { mcc: '208', mnc: '01', ssid: 'CDG_WIFI', cellId: 4242, cellIdConfirmation: 4242, paysIP: 'fr' }
    })
    assert.deepEqual([arrivee.json.decision, arrivee.json.scoreConfiance], ['ARRIVEE_CONFIRMEE', 100])
    const apres = faux.tables.travel_history.find((h) => h.user_id === moi)
    assert.ok(apres.arrival_detected_at)
    assert.ok(valeursAdmises('travel_history', 'detection_method').includes(apres.detection_method))
    assert.notEqual(apres.detection_method, 'MANUAL')
    assert.deepEqual([apres.confidence_score, apres.number_activated], [100, numeroFR])
    assert.equal(faux.tables.virtual_number.find((n) => n.number_id === numeroFR).activation_mode, 'AUTO')
  })

  test('eSIM : fournie par Orange France (SM-DP+ simulé)', async () => {
    const esim = await app.appel('POST', '/api/esim/provision', { jeton, corps: { numberId: numeroFR, paysISO: 'FR' } })
    assert.equal(esim.statut, 201, JSON.stringify(esim.json))
    const profil = faux.tables.esim_profile.find((e) => e.number_id === numeroFR)
    assert.match(profil.iccid, /^89\d{17}$/)
    assert.equal(profil.provider_id, REF.partenaireFR)
    // Échéance du forfait enregistrée (forfait d'une semaine par défaut).
    assert.equal(Date.parse(profil.expires_at) - Date.parse(profil.activated_at), 7 * 86400000)
  })

  test('eSIM personnelle déclarée avec le voyage (BYOE) : aucune ligne sans ICCID', async () => {
    const declaration = await app.appel('POST', '/api/declarations/new', {
      jeton, corps: { paysISO: 'BE', dateDepart: demain(), esimPersonnelle: true, fournisseurEsim: 'Airalo' }
    })
    assert.equal(declaration.statut, 201, JSON.stringify(declaration.json))
    assert.deepEqual([declaration.json.declaration.has_own_esim, declaration.json.declaration.own_esim_provider], [true, 'Airalo'])
    const numeroBE = declaration.json.numeroVirtuel.number_id
    const avant = faux.tables.esim_profile.length
    const byoe = await app.appel('POST', '/api/esim/provision', { jeton, corps: { numberId: numeroBE, paysISO: 'BE' } })
    assert.deepEqual([byoe.statut, byoe.json.esim], [201, null])
    assert.equal(faux.tables.esim_profile.length, avant)
  })

  test('change : transaction enregistrée (parité BEAC), alerte statistique d\'un type admis', async () => {
    const confirmer = async (montant) => {
      const verification = await app.appel('POST', '/api/security/pin/verify', { jeton, corps: { pin: PIN } })
      return app.appel('POST', '/api/currency/confirm', {
        jeton: verification.json.jetonSensible.access_token,
        corps: { deviseSource: 'XAF', deviseCible: 'EUR', montant }
      })
    }
    const premiere = await confirmer(100000)
    assert.equal(premiere.statut, 201, JSON.stringify(premiere.json))
    assert.deepEqual(faux.tables.currency_transaction.map((t) => [t.rate_source, t.status]), [['BEAC', 'CONFIRMED']])

    // Montant très au-dessus des habitudes, sans règle déclenchée : score statistique.
    Object.assign(faux.tables.fraud_profile.find((p) => p.user_id === moi), { avg_transaction_amount: 1000, avg_daily_transactions: 1 })
    const atypique = await confirmer(3000)
    assert.deepEqual([atypique.statut, atypique.json.controleFraude.statut], [201, 'ALERTE'])
    const alerte = faux.tables.fraud_alert.find((a) => a.user_id === moi)
    assert.deepEqual([alerte.alert_type, alerte.action_taken, alerte.triggered_by.origine], ['AMOUNT', 'ALERT_ONLY', 'STATISTIQUE'])
    // Transaction signalée pour la lutte contre le blanchiment.
    assert.deepEqual(faux.tables.currency_transaction.map((t) => t.aml_flagged), [false, true])
  })

  test('change : commission et plafonds propres au corridor', async () => {
    const corridor = faux.tables.currency_exchange_corridor.find((c) => c.source_currency === 'XAF' && c.target_currency === 'EUR')
    Object.assign(corridor, { commission_rate: 0.02, max_amount_xaf: 50000 })
    const devis = await app.appel('POST', '/api/currency/preview', { jeton, corps: { deviseSource: 'XAF', deviseCible: 'EUR', montant: 10000 } })
    assert.deepEqual([devis.json.montantBrut, devis.json.commission], [15.24, 0.3])
    const tropEleve = await app.appel('POST', '/api/currency/preview', { jeton, corps: { deviseSource: 'XAF', deviseCible: 'EUR', montant: 60000 } })
    assert.equal(tropEleve.statut, 400)
    Object.assign(corridor, { commission_rate: 0.015, max_amount_xaf: 10000000 })
  })

  test('alerte de fraude traitée par le support', async () => {
    const alerte = faux.tables.fraud_alert.find((a) => a.user_id === moi)
    const traitee = await app.appel('PUT', `/api/security/fraud-alerts/${alerte.alert_id}/resolve`, { cle: CLE_SERVICE })
    assert.equal(traitee.statut, 200)
    assert.ok(alerte.resolved_at)
    const ouvertes = await app.appel('GET', `/api/security/fraud-alerts?ouvertes=true&userId=${moi}`, { cle: CLE_SERVICE })
    assert.equal(ouvertes.json.alertes.length, 0)
  })

  test('consentement : retrait daté, accord redonné', async () => {
    const retrait = await app.appel('POST', '/api/mirror/consent', { jeton, corps: { paysDestination: 'FR', dataType: 'PROFILE', isGranted: false } })
    assert.equal(retrait.statut, 200, JSON.stringify(retrait.json))
    const ligne = faux.tables.data_sovereignty_consent.find((c) => c.user_id === moi && c.data_type === 'PROFILE')
    assert.deepEqual([ligne.destination_country, ligne.is_granted, ligne.legal_basis], ['FR', false, 'RGPD_CONSENT'])
    assert.ok(ligne.revoked_at)
    await app.appel('POST', '/api/mirror/consent', { jeton, corps: { paysDestination: 'FR', dataType: 'PROFILE', isGranted: true } })
    assert.deepEqual([ligne.is_granted, ligne.revoked_at], [true, null])
  })

  test('appel reçu : date de dernière utilisation du numéro', async () => {
    const numero = faux.tables.virtual_number.find((n) => n.number_id === numeroFR)
    const appel = await app.appel('POST', '/api/forwarding/evaluate', { cle: CLE_SERVICE, corps: { numeroAppele: numero.did_number, numeroAppelant: '+237699000000' } })
    assert.equal(appel.statut, 200, JSON.stringify(appel.json))
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.ok(numero.last_used_at)
  })

  test('forfait gratuit : un seul numéro local, le suivant est refusé', async () => {
    const changement = await app.appel('PUT', `/api/users/${moi}/abonnement`, { jeton, corps: { planId: REF.forfaitFree } })
    assert.equal(changement.statut, 200, JSON.stringify(changement.json))
    assert.deepEqual([changement.json.abonnement.billing_cycle, changement.json.abonnement.auto_renew], [null, false])
    const refus = await app.appel('POST', '/api/declarations/new', { jeton, corps: { paysISO: 'SN', dateDepart: demain() } })
    assert.deepEqual([refus.statut, refus.json.code, refus.json.maximum], [403, 'LIMITE_FORFAIT', 1])
    // Un pays déjà doté d'un numéro reste accessible.
    const retourFR = await app.appel('POST', '/api/declarations/new', { jeton, corps: { paysISO: 'FR', dateDepart: demain() } })
    assert.equal(retourFR.statut, 200)
  })

  test('retour au pays : départ daté dans l\'historique, numéro en parking', async () => {
    // Voyage en Belgique annulé : le voyage actif redevient celui de France, en cours.
    const voyageBE = faux.tables.trip_declaration.find((d) => d.user_id === moi && d.destination_country === 'BE')
    assert.equal((await app.appel('PUT', `/api/declarations/${voyageBE.declaration_id}/cancel`, { jeton })).statut, 200)
    const retour = await app.appel('POST', '/api/geolocalisation/arrivee', {
      jeton, corps: { mcc: '624', mnc: '02', cellId: 5151, cellIdConfirmation: 5151, paysIP: 'cm' }
    })
    assert.equal(retour.json.decision, 'RETOUR_DETECTE', JSON.stringify(retour.json))
    const historique = faux.tables.travel_history.find((h) => h.user_id === moi && h.country_iso === 'FR')
    assert.ok(historique.departure_detected_at)
    assert.equal(faux.tables.virtual_number.find((n) => n.number_id === numeroFR).status, 'PARKED')
  })

  test('stocks : dernier numéro attribué, pool épuisé puis réactivé à la livraison', async () => {
    const { attribuerNumeroDID } = requerir('src/algorithms/algo15_attributionDID')
    const pool = faux.tables.did_pool.find((p) => p.pool_id === REF.poolCI)
    Object.assign(pool, { allocated_count: 9999, reorder_status: 'REORDER_PENDING' })
    assert.equal((await attribuerNumeroDID(moi, 'CI')).did_number, '+225070009999')
    assert.equal(pool.status, 'EXHAUSTED')
    const livraison = await app.appel('PUT', `/api/stock/reorder/${REF.poolCI}`, { cle: CLE_SERVICE, corps: { quantite: 10000 } })
    assert.equal(livraison.statut, 200, JSON.stringify(livraison.json))
    assert.deepEqual([pool.status, pool.reorder_status], ['ACTIVE', 'REORDER_CONFIRMED'])
  })

  test('eSIM : pays sans eSIM locale → indisponible', async () => {
    faux.tables.country.find((c) => c.country_iso === 'CI').esim_enabled = false
    const numeroCI = faux.tables.virtual_number.find((n) => n.user_id === moi && n.country_iso === 'CI')
    const refus = await app.appel('POST', '/api/esim/provision', { jeton, corps: { numberId: numeroCI.number_id, paysISO: 'CI' } })
    assert.equal(refus.statut, 503)
    faux.tables.country.find((c) => c.country_iso === 'CI').esim_enabled = true
  })

  test('stock : commande au seuil propre au pool, puis livraison confirmée', async () => {
    const pool = faux.tables.did_pool.find((p) => p.pool_id === REF.poolSN)
    // Seuil d'alerte du pool à 50 % : une occupation de 60 % déclenche la commande.
    Object.assign(pool, { allocated_count: 6000, alert_threshold_pct: 50 })
    assert.equal((await app.appel('POST', '/api/stock/jit/run', { cle: CLE_SERVICE })).statut, 200)
    assert.equal(pool.reorder_status, 'REORDER_PENDING')
    const livraison = await app.appel('PUT', `/api/stock/reorder/${REF.poolSN}`, { cle: CLE_SERVICE, corps: { quantite: 10000 } })
    assert.equal(livraison.statut, 200, JSON.stringify(livraison.json))
    assert.deepEqual([pool.reorder_status, pool.total_numbers], ['REORDER_CONFIRMED', 20000])
  })

  test('audit : chaque événement porte un type d\'acteur admis', async () => {
    const echec = await app.appel('POST', '/api/auth/login', { corps: { phoneNumber: TELEPHONE, pin: '9173' } })
    assert.equal(echec.statut, 401)
    const admis = valeursAdmises('audit_log', 'actor_type')
    assert.ok(faux.tables.audit_log.length > 0)
    assert.deepEqual(faux.tables.audit_log.filter((l) => !admis.includes(l.actor_type)).map((l) => l.actor_type), [])
    const actions = faux.tables.audit_log.map((l) => l.action)
    assert.ok(actions.includes('COMPTE_CREE') && actions.includes('CONNEXION_ECHOUEE'))
    const anonyme = faux.tables.audit_log.find((l) => l.action === 'CONNEXION_ECHOUEE')
    assert.deepEqual([anonyme.actor_type, anonyme.details.acteur], ['USER', 'ANONYME'])
  })
})
