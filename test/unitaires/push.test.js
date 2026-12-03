'use strict'

// Notifications push par le service Expo (PUSH_PROVIDER=expo) : en-tête
// d'accès, tickets d'envoi, reçus de livraison, jetons d'appareils
// désinscrits oubliés. Le service Expo est remplacé par un faux fetch :
// aucun appel réseau.

const { describe, test, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const { preparer } = require('../helpers/contexte')

const { faux, requerir } = preparer({ env: { PUSH_PROVIDER: 'expo', EXPO_ACCESS_TOKEN: 'jeton-acces-test' } })
const { notifier, verifierRecusPush, retirerJetonsPush, ticketsEnAttente } = requerir('src/utils/notifications')

const JETON_A = 'ExponentPushToken[appareil-a]'
const JETON_B = 'ExponentPushToken[appareil-b]'
const fetchOriginal = globalThis.fetch
let requetes
let reponses

const repondre = (corps, statut = 200) => ({ ok: statut < 400, status: statut, json: async () => corps })

beforeEach(() => {
  faux.reinitialiser({
    notification: [],
    device: [
      { device_id: 'd-a', user_id: 'u', device_fingerprint: 'tel-a', push_token: JETON_A },
      { device_id: 'd-b', user_id: 'u', device_fingerprint: 'tel-b', push_token: JETON_B },
      { device_id: 'd-c', user_id: 'autre', device_fingerprint: 'tel-c', push_token: 'ExponentPushToken[appareil-c]' }
    ]
  })
  ticketsEnAttente.clear()
  requetes = []
  reponses = []
  globalThis.fetch = async (url, options) => {
    requetes.push({ url, entetes: options.headers, corps: JSON.parse(options.body) })
    return reponses.shift()
  }
})
afterEach(() => { globalThis.fetch = fetchOriginal })

const jeton = (deviceId) => faux.tables.device.find((d) => d.device_id === deviceId).push_token

describe('push Expo', () => {
  test('envoi : jeton d\'accès, un message par appareil, appareil désinscrit oublié', async () => {
    reponses.push(repondre({ data: [{ status: 'ok', id: 'ticket-a' }, { status: 'error', message: 'non inscrit', details: { error: 'DeviceNotRegistered' } }] }))
    const notification = await notifier('u', { type: 'SECURITY', titre: 'Test', message: 'Bonjour' })

    assert.equal(requetes[0].url, 'https://exp.host/--/api/v2/push/send')
    assert.equal(requetes[0].entetes.authorization, 'Bearer jeton-acces-test')
    assert.deepEqual(requetes[0].corps.map((m) => m.to), [JETON_A, JETON_B])
    assert.deepEqual([jeton('d-a'), jeton('d-b')], [JETON_A, null])
    assert.ok(faux.tables.notification.find((n) => n.notification_id === notification.notification_id).pushed_at)
    assert.ok(ticketsEnAttente.has('ticket-a'))
  })

  test('reçus vérifiés un quart d\'heure plus tard : appareil désinscrit entre-temps oublié', async () => {
    reponses.push(repondre({ data: [{ status: 'ok', id: 'ticket-a' }, { status: 'ok', id: 'ticket-b' }] }))
    await notifier('u', { type: 'SECURITY', titre: 'Test', message: 'Bonjour' })

    assert.deepEqual(await verifierRecusPush({ maintenant: Date.now() + 60 * 1000 }), { verifies: 0, jetonsOublies: 0 }) // trop tôt
    assert.equal(requetes.length, 1)

    reponses.push(repondre({ data: { 'ticket-a': { status: 'ok' }, 'ticket-b': { status: 'error', details: { error: 'DeviceNotRegistered' } } } }))
    const bilan = await verifierRecusPush({ maintenant: Date.now() + 16 * 60 * 1000 })
    assert.deepEqual(bilan, { verifies: 2, jetonsOublies: 1 })
    assert.equal(requetes[1].url, 'https://exp.host/--/api/v2/push/getReceipts')
    assert.deepEqual(requetes[1].corps, { ids: ['ticket-a', 'ticket-b'] })
    assert.deepEqual([jeton('d-a'), jeton('d-b')], [JETON_A, null])
    assert.equal(ticketsEnAttente.size, 0)
  })

  test('service Expo en panne : notification conservée, sans erreur ni date d\'envoi', async () => {
    reponses.push(repondre({ errors: [{ code: 'INTERNAL' }] }, 503))
    const notification = await notifier('u', { type: 'SECURITY', titre: 'Test', message: 'Bonjour' })
    assert.ok(notification)
    assert.equal(faux.tables.notification[0].pushed_at, undefined)
    assert.deepEqual([jeton('d-a'), jeton('d-b')], [JETON_A, JETON_B])
  })

  test('déconnexion : jeton de cet appareil retiré ; « tous mes appareils » : tous ceux du compte', async () => {
    await retirerJetonsPush('u', { empreinte: 'tel-a' })
    assert.deepEqual([jeton('d-a'), jeton('d-b')], [null, JETON_B])
    await retirerJetonsPush('u')
    assert.deepEqual([jeton('d-b'), jeton('d-c')], [null, 'ExponentPushToken[appareil-c]'])
  })
})
