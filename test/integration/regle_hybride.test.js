'use strict'

// ════════════════════════════════════════════════════════════
// Règle hybride de conservation des numéros (algo 23) et attribution
// (algo 15 : numéro possédé, puis recyclé, puis nouveau), rejouées par l'API
// sur la structure de la base RÉELLE (colonnes du cycle, statut QUARANTINE,
// identifiants uuid) : une écriture que la vraie base refuserait est
// refusée ici aussi. Le temps est avancé en passant « maintenant » au
// nettoyage automatique.
// ════════════════════════════════════════════════════════════

const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { preparer, demarrerApp, CLE_SERVICE } = require('../helpers/contexte')
const { tables: photographie } = require('../../database/schema_reel.json')
const { referentielReel, ID_REFERENTIEL: REF } = require('../fixtures/referentielReel')

const { faux, requerir } = preparer({ photographie, tables: referentielReel(), env: { TRUST_PROXY: 'true' } })
const { nettoyageAutomatique } = requerir('src/algorithms/algo23_nettoyageAutomatique')

const JOUR = 86400000
const dansJours = (jours) => new Date(Date.now() + jours * JOUR)
const demain = () => dansJours(1).toISOString().slice(0, 10)

let app
before(async () => { app = await demarrerApp(requerir) })
after(() => app.arreter())

const inscrire = async (telephone, planId, pin) => {
  const inscription = await app.appel('POST', '/api/users/register', {
    corps: { phoneNumber: telephone, countryResidence: 'CM', planId, pin, ...(planId === REF.forfaitPlus ? { orangeMoneyAccountId: telephone } : {}) }
  })
  assert.equal(inscription.statut, 201, JSON.stringify(inscription.json))
  return { userId: inscription.json.user.user_id, jeton: inscription.json.tokens.access_token }
}
const declarerFrance = async ({ userId, jeton }) => {
  const reponse = await app.appel('POST', '/api/declarations/new', { jeton, corps: { userId, paysISO: 'FR', dateDepart: demain() } })
  assert.equal(reponse.statut, 201, JSON.stringify(reponse.json))
  return reponse.json
}
const ligneNumero = (numberId) => faux.tables.virtual_number.find((n) => n.number_id === numberId)
const poolFR = () => faux.tables.did_pool.find((p) => p.pool_id === REF.poolFR)

describe('règle hybride sur la base réelle', () => {
  let fatou
  let ruth
  let numeroFatou

  test('voyage annulé : numéro parqué et daté ; abonné payant gardé à vie', async () => {
    fatou = await inscrire('+237699400001', REF.forfaitFree, '4826')
    ruth = await inscrire('+237699400002', REF.forfaitPlus, '3691')
    const voyage = await declarerFrance(fatou)
    numeroFatou = voyage.numeroVirtuel
    const voyageRuth = await declarerFrance(ruth)
    for (const { jeton, declaration } of [{ ...fatou, declaration: voyage.declaration }, { ...ruth, declaration: voyageRuth.declaration }]) {
      assert.equal((await app.appel('PUT', `/api/declarations/${declaration.declaration_id}/cancel`, { jeton })).statut, 200)
    }
    assert.equal(ligneNumero(numeroFatou.number_id).status, 'PARKED')
    assert.ok(ligneNumero(numeroFatou.number_id).parked_at)

    const bilan = await nettoyageAutomatique({ maintenant: dansJours(400) })
    assert.equal(bilan.regleHybride, 'ACTIVE')
    assert.equal(ligneNumero(voyageRuth.numeroVirtuel.number_id).status, 'PARKED') // forfait payant : à vie
    assert.equal(ligneNumero(numeroFatou.number_id).status, 'QUARANTINE') // Free, jour 400 : libéré
  })

  test('rappels des jours 120 et 165 visibles dans le centre de notifications', async () => {
    const numero = ligneNumero(numeroFatou.number_id)
    Object.assign(numero, { status: 'PARKED', parked_at: new Date().toISOString(), released_at: null, quarantine_until: null })
    assert.equal((await nettoyageAutomatique({ maintenant: dansJours(121) })).rappels, 1)
    assert.equal((await nettoyageAutomatique({ maintenant: dansJours(166) })).rappels, 1)
    const { notifications } = (await app.appel('GET', `/api/users/${fatou.userId}/notifications`, { jeton: fatou.jeton })).json
    const rappels = notifications.filter((n) => n.donnees && n.donnees.motif === 'NUMERO_A_LIBERER')
    assert.deepEqual(rappels.map((n) => n.donnees.rappel).sort(), [1, 2])
    assert.match(rappels.find((n) => n.donnees.rappel === 2).message, /sera libéré dans 14 jours/)
  })

  test('jour 181 : quarantaine ; son propriétaire le récupère en déclarant un voyage', async () => {
    assert.equal((await nettoyageAutomatique({ maintenant: dansJours(181) })).misEnQuarantaine, 1)
    const numeros = (await app.appel('GET', `/api/users/${fatou.userId}/numbers`, { jeton: fatou.jeton })).json.numeros
    assert.equal(numeros[0].status, 'QUARANTINE')

    const voyage = await declarerFrance(fatou)
    assert.equal(voyage.numeroVirtuel.did_number, numeroFatou.did_number)
    const repris = ligneNumero(numeroFatou.number_id)
    assert.deepEqual([repris.status, repris.parked_at, repris.quarantine_until, repris.warning_1_sent_at, repris.warning_2_sent_at],
      ['AWAITING_ARRIVAL', null, null, null, null])
    assert.equal((await app.appel('PUT', `/api/declarations/${voyage.declaration.declaration_id}/cancel`, { jeton: fatou.jeton })).statut, 200)
  })

  test('fin de quarantaine : numéro remis en circulation, puis donné à une nouvelle cliente', async () => {
    ligneNumero(numeroFatou.number_id).mirror_display_name = 'Fatou Ndiaye'
    assert.equal((await nettoyageAutomatique({ maintenant: dansJours(181) })).misEnQuarantaine, 1)
    const bilan = await nettoyageAutomatique({ maintenant: dansJours(212) })
    assert.equal(bilan.rendusReutilisables, 1)
    const recycle = ligneNumero(numeroFatou.number_id)
    assert.deepEqual([recycle.status, recycle.user_id, recycle.mirror_display_name], ['EXPIRED', null, null])
    assert.deepEqual((await app.appel('GET', `/api/users/${fatou.userId}/numbers`, { jeton: fatou.jeton })).json.numeros, [])

    // Tableau de bord du support : le numéro est recyclable.
    const tableau = (await app.appel('GET', '/api/support/tableau-de-bord', { cle: CLE_SERVICE })).json
    assert.deepEqual([tableau.numeros.recyclables, tableau.numeros.enQuarantaine], [1, 0])

    const alloues = poolFR().allocated_count
    const awa = await inscrire('+237699400003', REF.forfaitFree, '2580')
    const voyage = await declarerFrance(awa)
    assert.equal(voyage.numeroVirtuel.did_number, numeroFatou.did_number)
    assert.deepEqual([voyage.numeroVirtuel.user_id, voyage.numeroVirtuel.mirror_display_name], [awa.userId, null])
    assert.equal(poolFR().allocated_count, alloues) // déjà compté dans le pool

    // Traçabilité : chaque étape du cycle est dans le journal d'audit.
    const actions = faux.tables.audit_log.filter((l) => l.entity_id === numeroFatou.number_id).map((l) => l.action)
    for (const action of ['RAPPEL_1_ENVOYE', 'RAPPEL_2_ENVOYE', 'NUMERO_MIS_EN_QUARANTAINE', 'NUMERO_REUTILISABLE']) {
      assert.ok(actions.includes(action), `${action} absent du journal`)
    }
  })
})
