'use strict'

// ════════════════════════════════════════════════════════════
// Notifications du client :
//   - enregistrées dans la table notification (centre de notifications de
//     l'application, lues ou non) ;
//   - envoyées en push aux appareils qui ont fourni un jeton
//     (device.push_token) : service Expo (gratuit) ou simulation
//     (PUSH_PROVIDER=simule : journal seulement).
// Ne lèvent jamais d'erreur : une notification ne bloque pas le métier.
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const config = require('../config')
const logger = require('./logger')
const { estTableAbsente, estColonneAbsente } = require('./db')

const TYPES_NOTIFICATION = Object.freeze([
  'ARRIVAL', 'RETURN', 'FRAUD', 'NUMBER_SUSPENDED', 'NUMBER_RESTORED',
  'PLAN', 'PLAN_RENEWAL', 'PAYMENT', 'RESIDENCE', 'KYC', 'SECURITY'
])
const URL_PUSH_EXPO = 'https://exp.host/--/api/v2/push/send'
const DELAI_PUSH_MS = 5000

let tableAbsenteSignalee = false

// Montant lisible dans un message : « 100 000 XAF », « 150,16 EUR ».
const formatMontant = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 })
const montantLisible = (montant, devise) => `${formatMontant.format(Number(montant) || 0)} ${devise}`

const jetonsPush = async (userId) => {
  const { data, error } = await supabase.from('device').select('push_token').eq('user_id', userId).not('push_token', 'is', null)
  if (error) return []
  return [...new Set((data || []).map((appareil) => appareil.push_token).filter(Boolean))]
}

// Envoi push : true si au moins un appareil a été visé.
const envoyerPush = async (userId, { titre, message, donnees }) => {
  const jetons = await jetonsPush(userId)
  if (jetons.length === 0) return false
  if (config.push.fournisseur === 'simule') {
    logger.info('Notification push simulée', { userId, appareils: jetons.length, titre })
    return true
  }
  const reponse = await fetch(URL_PUSH_EXPO, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(jetons.map((to) => ({ to, title: titre, body: message, data: donnees || {}, sound: 'default' }))),
    signal: AbortSignal.timeout(DELAI_PUSH_MS)
  })
  if (!reponse.ok) throw new Error(`service push Expo : HTTP ${reponse.status}`)
  return true
}

const notifier = async (userId, { type, titre, message, donnees = null }) => {
  if (!userId || !TYPES_NOTIFICATION.includes(type)) return null
  try {
    const { data, error } = await supabase.from('notification')
      .insert([{ user_id: userId, type, title: titre, body: message, data: donnees }]).select().single()
    if (error) {
      if (estTableAbsente(error) || estColonneAbsente(error)) {
        if (!tableAbsenteSignalee) logger.warn('Table notification absente : notifications non conservées (migration 003)')
        tableAbsenteSignalee = true
      } else {
        logger.warn('Enregistrement de la notification impossible', { code: error.code })
      }
    }
    let pousse = false
    try {
      pousse = await envoyerPush(userId, { titre, message, donnees })
    } catch (erreur) {
      logger.warn('Notification push impossible', { message: erreur.message })
    }
    if (pousse && data) {
      await supabase.from('notification').update({ pushed_at: new Date().toISOString() }).eq('notification_id', data.notification_id)
    }
    return data || null
  } catch (erreur) {
    logger.warn('Notification impossible', erreur)
    return null
  }
}

module.exports = { TYPES_NOTIFICATION, notifier, envoyerPush, montantLisible }
