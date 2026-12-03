'use strict'

// Algo 23 (nettoyage automatique, règle hybride) et algo 15 (attribution :
// numéro possédé, puis recyclé, puis nouveau), sur la base simulée.

const { describe, test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { preparer } = require('../helpers/contexte')

const MAINTENANT = new Date('2026-11-21T12:00:00Z')
const JOUR = 86400000
const ilYa = (jours) => new Date(MAINTENANT.getTime() - jours * JOUR)
const jour = (jours) => ilYa(jours).toISOString().slice(0, 10)

const { faux, requerir } = preparer()
const a23 = requerir('src/algorithms/algo23_nettoyageAutomatique')
const a15 = requerir('src/algorithms/algo15_attributionDID')

const statut = (table, cle, id) => faux.tables[table].find((ligne) => ligne[cle] === id).status
const numero = (id) => faux.tables.virtual_number.find((n) => n.number_id === id)

describe('algo 23 — étape 1 : voyages échus (délai de grâce de 3 jours)', () => {
  beforeEach(() => faux.reinitialiser({
    trip_declaration: [
      // retour dépassé de 4 jours, arrivé : clôturé
      { declaration_id: 'v1', user_id: 'u', status: 'CONFIRMED', return_date: jour(4), number_id: 'n1' },
      // retour il y a 3 jours : encore dans le délai de grâce
      { declaration_id: 'v2', user_id: 'u', status: 'CONFIRMED', return_date: jour(3), number_id: 'n2' },
      // jamais arrivé, retour dépassé : annulé
      { declaration_id: 'v3', user_id: 'u', status: 'PENDING', return_date: jour(5), number_id: 'n3' },
      // jamais arrivé, sans date de retour, départ il y a 40 jours : annulé
      { declaration_id: 'v4', user_id: 'u', status: 'PENDING', return_date: null, departure_date: jour(40), number_id: 'n4' },
      // départ il y a 10 jours, sans retour : conservé
      { declaration_id: 'v5', user_id: 'u', status: 'PENDING', return_date: null, departure_date: jour(10), number_id: 'n5' },
      // autre voyage actif utilisant le numéro n3 : n3 ne doit pas être parqué
      { declaration_id: 'v6', user_id: 'u', status: 'PENDING', return_date: null, departure_date: jour(2), number_id: 'n3' },
      // voyage terminé auparavant : ignoré
      { declaration_id: 'v7', user_id: 'u', status: 'COMPLETED', return_date: jour(90), number_id: 'n7' }
    ],
    virtual_number: ['n1', 'n2', 'n3', 'n4', 'n5', 'n7'].map((id) => ({
      number_id: id, user_id: 'u', status: id === 'n1' ? 'ACTIVE' : 'AWAITING_ARRIVAL'
    })),
    esim_profile: [],
    users: [],
    subscription_plan: [],
    audit_log: []
  }))

  test('clôture, annulation, délai de grâce ; numéros parqués et datés', async () => {
    const bilan = await a23.nettoyageAutomatique({ maintenant: MAINTENANT })
    assert.deepEqual([bilan.voyagesClotures, bilan.voyagesAnnules, bilan.numerosParques, bilan.erreurs], [1, 2, 2, 0])
    assert.deepEqual(['v1', 'v2', 'v3', 'v4', 'v5', 'v7'].map((id) => statut('trip_declaration', 'declaration_id', id)),
      ['COMPLETED', 'CONFIRMED', 'CANCELLED', 'CANCELLED', 'PENDING', 'COMPLETED'])
    assert.deepEqual([numero('n1').status, numero('n1').parked_at], ['PARKED', MAINTENANT.toISOString()])
    assert.equal(numero('n4').status, 'PARKED')
    assert.equal(numero('n3').status, 'AWAITING_ARRIVAL') // utilisé par v6
    assert.equal(numero('n2').status, 'AWAITING_ARRIVAL')
    // Chaque action est tracée (journal d'audit, élément concerné).
    assert.deepEqual(faux.tables.audit_log.filter((l) => l.entity_type === 'NETTOYAGE_AUTO').map((l) => `${l.action}:${l.entity_id}`).sort(),
      ['VOYAGE_ANNULE:v3', 'VOYAGE_ANNULE:v4', 'VOYAGE_CLOTURE:v1'])
  })

  test('idempotent : une seconde exécution ne change rien', async () => {
    await a23.nettoyageAutomatique({ maintenant: MAINTENANT })
    const bilan = await a23.nettoyageAutomatique({ maintenant: MAINTENANT })
    assert.deepEqual([bilan.voyagesClotures, bilan.voyagesAnnules, bilan.numerosParques], [0, 0, 0])
  })
})

describe('algo 23 — étape 2 : eSIM échues', () => {
  beforeEach(() => faux.reinitialiser({
    trip_declaration: [],
    virtual_number: [],
    esim_profile: [
      { esim_id: 'e1', status: 'ACTIVE', plan_type: 'DAY', activated_at: ilYa(2).toISOString() },
      { esim_id: 'e2', status: 'ACTIVE', plan_type: 'WEEK', activated_at: ilYa(3).toISOString() },
      { esim_id: 'e3', status: 'ACTIVE', plan_type: 'WEEK', activated_at: ilYa(8).toISOString() },
      { esim_id: 'e4', status: 'ACTIVE', plan_type: 'MONTH', activated_at: ilYa(29).toISOString() },
      { esim_id: 'e5', status: 'ACTIVE', plan_type: 'BYOE', activated_at: ilYa(400).toISOString() },
      // échéance enregistrée dépassée (forfait prolongé ou daté par le partenaire)
      { esim_id: 'e6', status: 'ACTIVE', plan_type: 'MONTH', activated_at: ilYa(5).toISOString(), expires_at: ilYa(1).toISOString() }
    ],
    users: [],
    subscription_plan: [],
    audit_log: []
  }))

  test('échéance dépassée ou durée du forfait écoulée → EXPIRED ; BYOE jamais', async () => {
    const bilan = await a23.nettoyageAutomatique({ maintenant: MAINTENANT })
    assert.equal(bilan.esimExpirees, 3)
    const statuts = Object.fromEntries(faux.tables.esim_profile.map((e) => [e.esim_id, e.status]))
    assert.deepEqual(statuts, { e1: 'EXPIRED', e2: 'ACTIVE', e3: 'EXPIRED', e4: 'ACTIVE', e5: 'ACTIVE', e6: 'EXPIRED' })
  })
})

describe('algo 23 — décision pour un numéro parqué', () => {
  const parque = (jours, champs = {}) => ({ parked_at: ilYa(jours).toISOString(), ...champs })
  const free = { user_id: 'u', deleted_at: null }
  const decider = (num, utilisateur, typePlan) => a23.decider(num, utilisateur, typePlan, MAINTENANT)

  test('utilisateur Free : rappels aux jours 120 et 165, libéré au jour 180', () => {
    assert.equal(decider(parque(119), free, 'FREE'), 'GARDER')
    assert.equal(decider(parque(120), free, 'FREE'), 'RAPPEL_1')
    assert.equal(decider(parque(150, { warning_1_sent_at: ilYa(30).toISOString() }), free, 'FREE'), 'GARDER')
    assert.equal(decider(parque(165, { warning_1_sent_at: ilYa(45).toISOString() }), free, 'FREE'), 'RAPPEL_2')
    assert.equal(decider(parque(170, { warning_1_sent_at: 'x', warning_2_sent_at: 'x' }), free, 'FREE'), 'GARDER')
    assert.equal(decider(parque(180, { warning_1_sent_at: 'x', warning_2_sent_at: 'x' }), free, 'FREE'), 'LIBERER')
  })

  test('abonné payant ou keep_forever : gardé à vie', () => {
    assert.equal(decider(parque(2000), free, 'MONTHLY'), 'GARDER')
    assert.equal(decider(parque(2000), free, 'PER_TRIP'), 'GARDER')
    assert.equal(decider(parque(2000, { keep_forever: true }), free, 'FREE'), 'GARDER')
  })

  test('compte supprimé : libéré après 730 jours, quel que soit le forfait', () => {
    const supprime = { user_id: 'u', deleted_at: ilYa(10).toISOString() }
    assert.equal(decider(parque(729), supprime, 'MONTHLY'), 'GARDER')
    assert.equal(decider(parque(730), supprime, 'MONTHLY'), 'LIBERER')
    assert.equal(decider(parque(730, { keep_forever: true }), supprime, 'FREE'), 'GARDER')
  })

  test('sans date de parking : gardé ; à défaut de parked_at, suspended_at sert de départ', () => {
    assert.equal(decider({}, free, 'FREE'), 'GARDER')
    assert.equal(decider({ suspended_at: ilYa(181).toISOString() }, free, 'FREE'), 'LIBERER')
    assert.equal(a23.calculerJoursEcoules(ilYa(3).toISOString(), MAINTENANT), 3)
  })
})

describe('algo 23 — étapes 3 et 4 : rappels, quarantaine, remise en circulation', () => {
  const PLAN_FREE = 'p-free'
  const PLAN_PAYANT = 'p-plus'
  const numeroParque = (id, userId, jours, champs = {}) => ({
    number_id: id, user_id: userId, did_number: `+3370000${id.slice(-4)}`, country_iso: 'FR', status: 'PARKED',
    parked_at: jours === null ? null : ilYa(jours).toISOString(), ...champs
  })

  beforeEach(() => faux.reinitialiser({
    trip_declaration: [],
    esim_profile: [{ esim_id: 'e-old', user_id: 'u-free', number_id: 'nq-fini', status: 'ACTIVE', plan_type: 'BYOE', activated_at: ilYa(400).toISOString() }],
    subscription_plan: [
      { plan_id: PLAN_FREE, billing_type: 'FREE' },
      { plan_id: PLAN_PAYANT, billing_type: 'MONTHLY' }
    ],
    users: [
      { user_id: 'u-free', plan_id: PLAN_FREE, deleted_at: null },
      { user_id: 'u-sans-forfait', plan_id: null, deleted_at: null },
      { user_id: 'u-payant', plan_id: PLAN_PAYANT, deleted_at: null },
      { user_id: 'u-supprime', plan_id: PLAN_PAYANT, deleted_at: ilYa(800).toISOString() }
    ],
    virtual_number: [
      numeroParque('n-0119', 'u-free', 119),
      numeroParque('n-0121', 'u-free', 121),
      numeroParque('n-0170', 'u-sans-forfait', 170),
      numeroParque('n-0181', 'u-free', 181, { warning_1_sent_at: ilYa(61).toISOString(), warning_2_sent_at: ilYa(16).toISOString() }),
      numeroParque('n-0400', 'u-payant', 400),
      numeroParque('n-keep', 'u-free', 900, { keep_forever: true }),
      numeroParque('n-0731', 'u-supprime', 731),
      numeroParque('n-date', 'u-free', null),
      {
        number_id: 'nq-fini', user_id: 'u-free', did_number: '+33700009999', country_iso: 'FR', status: 'QUARANTINE',
        released_at: ilYa(31).toISOString(), quarantine_until: ilYa(1).toISOString(),
        mirror_display_name: 'Ancien Titulaire', mirror_avatar_url: '/api/medias/avatars/u-free/a.jpg', mirror_synced_at: ilYa(300).toISOString(), last_used_at: ilYa(250).toISOString()
      },
      { number_id: 'nq-cours', user_id: 'u-free', did_number: '+33700009998', country_iso: 'FR', status: 'QUARANTINE', quarantine_until: new Date(MAINTENANT.getTime() + 5 * JOUR).toISOString() }
    ],
    forwarding_rule: [
      { rule_id: 'r-old', user_id: 'u-free', number_id: 'nq-fini', trigger_condition: 'BUSY', action: 'FORWARD', target_number: '+237699000001', is_active: true },
      { rule_id: 'r-autre', user_id: 'u-free', number_id: 'n-0119', trigger_condition: 'BUSY', action: 'VOICEMAIL', is_active: true }
    ],
    notification: [],
    device: [],
    audit_log: []
  }))

  const notificationsDe = (userId) => faux.tables.notification.filter((n) => n.user_id === userId)

  test('rappels, quarantaine et remise en circulation selon la règle hybride', async () => {
    const bilan = await a23.nettoyageAutomatique({ maintenant: MAINTENANT })
    assert.deepEqual(
      [bilan.regleHybride, bilan.rappels, bilan.misEnQuarantaine, bilan.rendusReutilisables, bilan.parkingsDates, bilan.erreurs],
      ['ACTIVE', 2, 2, 1, 1, 0]
    )

    // Free, jour 119 : rien ; jour 121 : rappel 1 ; sans forfait (Free), jour 170 sans rappel : rappel 2 (vaut aussi rappel 1).
    assert.equal(numero('n-0119').warning_1_sent_at, undefined)
    assert.equal(numero('n-0121').warning_1_sent_at, MAINTENANT.toISOString())
    assert.deepEqual([numero('n-0170').warning_1_sent_at, numero('n-0170').warning_2_sent_at], [MAINTENANT.toISOString(), MAINTENANT.toISOString()])
    const [rappel] = notificationsDe('u-sans-forfait')
    assert.equal(rappel.type, 'PLAN')
    assert.equal(rappel.data.motif, 'NUMERO_A_LIBERER')
    assert.match(rappel.body, /sera libéré dans 10 jours/)

    // Free, jour 181 : quarantaine de 30 jours, propriétaire prévenu.
    const libere = numero('n-0181')
    assert.deepEqual([libere.status, libere.user_id, libere.released_at], ['QUARANTINE', 'u-free', MAINTENANT.toISOString()])
    assert.equal(libere.quarantine_until, new Date(MAINTENANT.getTime() + 30 * JOUR).toISOString())
    assert.ok(notificationsDe('u-free').some((n) => n.data && n.data.motif === 'NUMERO_LIBERE'))

    // Payant ou keep_forever : gardés ; compte supprimé : libéré après 730 jours, sans notification.
    assert.equal(numero('n-0400').status, 'PARKED')
    assert.equal(numero('n-keep').status, 'PARKED')
    assert.equal(numero('n-0731').status, 'QUARANTINE')
    assert.equal(notificationsDe('u-supprime').length, 0)

    // Parqué sans date (avant la règle) : le délai commence aujourd'hui.
    assert.equal(numero('n-date').parked_at, MAINTENANT.toISOString())

    // Fin de quarantaine : sans propriétaire, rien de l'ancien titulaire ne suit le numéro.
    const recycle = numero('nq-fini')
    assert.deepEqual(
      [recycle.status, recycle.user_id, recycle.quarantine_until, recycle.mirror_display_name, recycle.mirror_avatar_url, recycle.last_used_at],
      ['EXPIRED', null, null, null, null, null]
    )
    assert.deepEqual(faux.tables.forwarding_rule.map((r) => r.rule_id), ['r-autre'])
    assert.equal(faux.tables.esim_profile[0].status, 'EXPIRED')
    assert.equal(numero('nq-cours').status, 'QUARANTINE') // quarantaine en cours

    assert.ok(faux.tables.audit_log.some((l) => l.action === 'NUMERO_REUTILISABLE' && l.entity_id === 'nq-fini' && l.user_id === 'u-free'))
  })

  test('idempotent : aucun rappel ni libération en double', async () => {
    await a23.nettoyageAutomatique({ maintenant: MAINTENANT })
    const notifications = faux.tables.notification.length
    const bilan = await a23.nettoyageAutomatique({ maintenant: MAINTENANT })
    assert.deepEqual([bilan.rappels, bilan.misEnQuarantaine, bilan.rendusReutilisables], [0, 0, 0])
    assert.equal(faux.tables.notification.length, notifications)
  })

  test('lecture des propriétaires en échec : aucun numéro libéré « par défaut »', async () => {
    faux.forcerErreur('users', { code: 'XX000', message: 'panne' })
    const bilan = await a23.nettoyageAutomatique({ maintenant: MAINTENANT })
    assert.deepEqual([bilan.misEnQuarantaine, bilan.erreurs], [0, 1])
    assert.equal(numero('n-0181').status, 'PARKED')
  })
})

describe('algo 15 — numéro possédé, puis recyclé, puis nouveau', () => {
  const POOL = 'pool-fr'
  beforeEach(() => faux.reinitialiser({
    did_pool: [{ pool_id: POOL, country_iso: 'FR', status: 'ACTIVE', range_start: '+33700000000', range_end: '+33700000099', total_numbers: 100, allocated_count: 10, reorder_status: 'NONE', reserved_for: 'SMART_ROAM', is_exclusive: true }],
    virtual_number: [
      // Numéro d'Awa en quarantaine (libéré il y a 5 jours) : elle peut le récupérer.
      { number_id: 'n-awa', user_id: 'awa', did_number: '+33700000001', country_iso: 'FR', status: 'QUARANTINE', released_at: ilYa(5).toISOString(), quarantine_until: ilYa(-25).toISOString(), parked_at: ilYa(185).toISOString(), warning_1_sent_at: ilYa(65).toISOString(), warning_2_sent_at: ilYa(20).toISOString() },
      // Numéro recyclé (fin de quarantaine), encore marqué du profil miroir d'un ancien titulaire.
      { number_id: 'n-recycle', user_id: null, did_number: '+33700000002', country_iso: 'FR', status: 'EXPIRED', mirror_display_name: 'Ancien Titulaire', created_at: ilYa(500).toISOString() },
      // Ancien numéro EXPIRED d'Awa encore rattaché à elle : ignoré (hors EXPIRED seulement).
      { number_id: 'n-awa-be', user_id: 'awa', did_number: '+32460000001', country_iso: 'BE', status: 'EXPIRED' }
    ],
    forwarding_rule: [{ rule_id: 'r-ancien', user_id: 'ancien', number_id: 'n-recycle', trigger_condition: 'ALWAYS', action: 'REJECT', is_active: true }],
    mvno_partner: []
  }))

  test('1. son propre numéro, même en quarantaine : récupéré, marqueurs effacés', async () => {
    const repris = await a15.attribuerNumeroDID('awa', 'FR')
    assert.equal(repris.number_id, 'n-awa')
    assert.deepEqual(
      [repris.status, repris.parked_at, repris.released_at, repris.quarantine_until, repris.warning_1_sent_at, repris.warning_2_sent_at, repris.activated_at],
      ['AWAITING_ARRIVAL', null, null, null, null, null, undefined]
    )
  })

  test('2. sinon un numéro recyclé, sans rien de l\'ancien titulaire ; compteur du pool inchangé', async () => {
    const attribue = await a15.attribuerNumeroDID('moussa', 'FR')
    assert.deepEqual([attribue.number_id, attribue.user_id, attribue.status, attribue.mirror_display_name], ['n-recycle', 'moussa', 'AWAITING_ARRIVAL', null])
    assert.equal(faux.tables.did_pool[0].allocated_count, 10)
    assert.deepEqual(faux.tables.forwarding_rule, [])
  })

  test('3. sinon un nouveau numéro du pool ; un numéro EXPIRED encore rattaché n\'est pas « possédé »', async () => {
    await a15.attribuerNumeroDID('moussa', 'FR') // prend le recyclé
    const nouveau = await a15.attribuerNumeroDID('fatou', 'FR')
    assert.equal(nouveau.did_number, '+33700000010')
    assert.equal(faux.tables.did_pool[0].allocated_count, 11)
    faux.tables.did_pool.push({ pool_id: 'pool-be', country_iso: 'BE', status: 'ACTIVE', range_start: '+32460000000', range_end: '+32460000099', total_numbers: 100, allocated_count: 5, reorder_status: 'NONE', reserved_for: 'SMART_ROAM', is_exclusive: true })
    assert.equal((await a15.attribuerNumeroDID('awa', 'BE')).did_number, '+32460000005')
  })

  test('demandes simultanées : un seul obtient le numéro recyclé, l\'autre un nouveau', async () => {
    const [a, b] = await Promise.all([a15.attribuerNumeroDID('u1', 'FR'), a15.attribuerNumeroDID('u2', 'FR')])
    const numeros = [a.number_id, b.number_id]
    assert.equal(numeros.filter((id) => id === 'n-recycle').length, 1)
    assert.notEqual(a.did_number, b.did_number)
  })

  test('numéro suspendu pour fraude : toujours refusé', async () => {
    Object.assign(faux.tables.virtual_number[0], { status: 'SUSPENDED' })
    await assert.rejects(a15.attribuerNumeroDID('awa', 'FR'), (erreur) => erreur.statut === 409)
  })
})
