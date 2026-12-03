'use strict'

const { describe, test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { preparer } = require('../helpers/contexte')

const MAINTENANT = new Date('2026-11-21T12:00:00Z')
const ilYa = (jours) => new Date(MAINTENANT.getTime() - jours * 86400000)

const { faux, requerir } = preparer()
const maintenance = requerir('src/taches/maintenance')
const planificateur = requerir('src/taches/planificateur')
const { verifierSchema, verifierTable, analyserCleSupabase } = requerir('src/outils/verificationSchema')
const { SCHEMA_ATTENDU } = requerir('src/outils/schemaAttendu')
const { creerFauxSupabase } = require('../helpers/fauxSupabase')

describe('maintenance — sessions et planificateur', () => {
  beforeEach(() => faux.reinitialiser({
    trip_declaration: [],
    virtual_number: [],
    esim_profile: [],
    session: [
      { refresh_token_hash: 's1', expires_at: ilYa(1).toISOString() },
      { refresh_token_hash: 's2', expires_at: new Date(MAINTENANT.getTime() + 86400000).toISOString() }
    ],
    local_vault: [],
    subscription: [],
    audit_log: []
  }))

  test('sessions expirées purgées ; table absente tolérée', async () => {
    assert.equal(await maintenance.purgerSessionsExpirees(MAINTENANT), 1)
    assert.deepEqual(faux.tables.session.map((s) => s.refresh_token_hash), ['s2'])
    faux.forcerErreur('session', { code: 'PGRST205', message: 'Could not find the table' })
    assert.equal(await maintenance.purgerSessionsExpirees(MAINTENANT), 0)
  })

  test('une étape en échec n\'empêche pas les suivantes ; voyages et eSIM relèvent du nettoyage (algo 23)', async () => {
    faux.forcerErreur('subscription', { code: 'XX000', message: 'panne' })
    const rapport = await maintenance.executerMaintenance({ maintenant: MAINTENANT })
    assert.deepEqual(Object.keys(rapport), ['sessionsPurgees', 'abonnements', 'coffresPurges'])
    assert.equal(rapport.abonnements, null)
    assert.equal(rapport.sessionsPurgees, 1)
  })

  test('planificateur : exécutions sans chevauchement, désactivé par défaut en test', async () => {
    const [premiere, seconde] = await Promise.all([planificateur.executerMaintenance(), planificateur.executerMaintenance()])
    assert.ok(premiere)
    assert.equal(seconde, null)
    const [nettoyage, doublon] = await Promise.all([planificateur.executerNettoyage(), planificateur.executerNettoyage()])
    assert.ok(nettoyage)
    assert.equal(doublon, null)
    assert.equal(planificateur.demarrerTachesPlanifiees(), false)
  })
})

describe('vérification du schéma réel', () => {
  // Schéma complet attendu, moins quelques éléments retirés pour le test.
  const colonnesDe = (table) => Object.keys(SCHEMA_ATTENDU.find((t) => t.table === table).colonnes)
  const schemaReel = Object.fromEntries(SCHEMA_ATTENDU.map(({ table }) => [table, colonnesDe(table)]))

  test('base conforme', async () => {
    const client = creerFauxSupabase({}, { schemas: schemaReel })
    const rapport = await verifierSchema(client)
    assert.equal(rapport.conforme, true)
    assert.ok(rapport.tables.every((t) => t.statut === 'OK'))
  })

  test('colonne indispensable manquante → bloquant ; colonne optionnelle → avertissement', async () => {
    const schemas = {
      ...schemaReel,
      users: colonnesDe('users').filter((c) => c !== 'deleted_at' && c !== 'role'),
      trip_declaration: colonnesDe('trip_declaration').filter((c) => c !== 'has_own_esim')
    }
    const client = creerFauxSupabase({}, { schemas })
    const rapport = await verifierSchema(client)
    assert.equal(rapport.conforme, false)
    assert.deepEqual(rapport.bloquants, ['users'])
    const users = rapport.tables.find((t) => t.table === 'users')
    assert.deepEqual(users.colonnesManquantes.map(({ nom, obligatoire }) => ({ nom, obligatoire })), [
      { nom: 'deleted_at', obligatoire: true },
      { nom: 'role', obligatoire: false }
    ])
    assert.equal(users.colonnesManquantes[0].impact, null)
    assert.match(users.colonnesManquantes[1].impact, /ADMIN_USER_IDS/) // impact expliqué
    assert.equal(rapport.tables.find((t) => t.table === 'trip_declaration').statut, 'INCOMPLETE')
  })

  test('table optionnelle absente : signalée sans bloquer ; table indispensable absente : bloquante', async () => {
    const client = creerFauxSupabase({}, { schemas: schemaReel })
    client.forcerErreur('session', { code: 'PGRST205', message: 'Could not find the table' })
    client.forcerErreur('currency_transaction', { code: '42P01', message: 'relation does not exist' })
    const rapport = await verifierSchema(client)
    const session = rapport.tables.find((t) => t.table === 'session')
    assert.deepEqual([session.statut, session.optionnelle], ['ABSENTE', true])
    assert.deepEqual(rapport.bloquants, ['currency_transaction'])
  })

  test('accès refusé (RLS / droits) signalé', async () => {
    const client = creerFauxSupabase({}, { schemas: schemaReel })
    client.forcerErreur('users', { code: '42501', message: 'permission denied' })
    const resultat = await verifierTable(client, SCHEMA_ATTENDU.find((t) => t.table === 'users'))
    assert.equal(resultat.statut, 'ACCES_REFUSE')
  })

  test('aucune écriture ni lecture de lignes (SELECT … LIMIT 0 uniquement)', async () => {
    const client = creerFauxSupabase({ users: [{ user_id: 'x', phone_number: '+33600000000' }] }, { schemas: schemaReel })
    await verifierSchema(client)
    assert.ok(client.journal.every((appel) => appel.operation === 'select'))
  })

  test('type de clé Supabase détecté sans l\'afficher', () => {
    const jwt = (role) => `entete.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.signature`
    assert.equal(analyserCleSupabase(jwt('service_role')).adapteeAuServeur, true)
    assert.equal(analyserCleSupabase(jwt('anon')).adapteeAuServeur, false)
    assert.equal(analyserCleSupabase('sb_secret_abc').type, 'secret')
    assert.equal(analyserCleSupabase('sb_publishable_abc').adapteeAuServeur, false)
    assert.equal(analyserCleSupabase('n-importe-quoi').type, 'inconnu')
  })
})
