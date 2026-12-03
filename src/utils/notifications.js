'use strict'

// ════════════════════════════════════════════════════════════
// Notifications du client :
//   - enregistrées dans la table notification (centre de notifications de
//     l'application, lues ou non) ;
//   - envoyées en push aux appareils qui ont fourni un jeton
//     (device.push_token) : service Expo (gratuit) ou simulation
//     (PUSH_PROVIDER=simule : journal seulement).
// Service Expo : en-tête Authorization si EXPO_ACCESS_TOKEN est défini
// (sécurité renforcée du projet EAS) ; un jeton d'appareil désinscrit
// (DeviceNotRegistered), signalé à l'envoi ou dans le reçu de livraison
// vérifié un quart d'heure plus tard, est oublié.
// Ne lèvent jamais d'erreur : une notification ne bloque pas le métier.
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const config = require('../config')
const logger = require('./logger')
const { estTableAbsente, estColonneAbsente, executerSansEchec } = require('./db')

const TYPES_NOTIFICATION = Object.freeze([
  'ARRIVAL', 'RETURN', 'FRAUD', 'NUMBER_SUSPENDED', 'NUMBER_RESTORED',
  'PLAN', 'PLAN_RENEWAL', 'PAYMENT', 'RESIDENCE', 'KYC', 'SECURITY'
])
const URL_PUSH_EXPO = 'https://exp.host/--/api/v2/push/send'
const URL_RECUS_EXPO = 'https://exp.host/--/api/v2/push/getReceipts'
const DELAI_PUSH_MS = 5000
const DELAI_AVANT_RECU_MS = 15 * 60 * 1000       // reçus disponibles après quelques minutes
const DUREE_MAX_RECU_MS = 23 * 60 * 60 * 1000    // effacés par Expo au bout de 24 h
const MAX_TICKETS_SUIVIS = 10000
const MAX_RECUS_PAR_REQUETE = 1000
const APPAREIL_DESINSCRIT = 'DeviceNotRegistered'

let tableAbsenteSignalee = false
// Tickets d'envoi acceptés, en attente de leur reçu : id → { jeton, envoyeLe }.
// En mémoire (un processus) : au pire, un jeton périmé est détecté au prochain envoi.
const ticketsEnAttente = new Map()

// Montant lisible dans un message : « 100 000 XAF », « 150,16 EUR ».
const formatMontant = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 })
const montantLisible = (montant, devise) => `${formatMontant.format(Number(montant) || 0)} ${devise}`

const entetesExpo = () => ({
  'content-type': 'application/json',
  accept: 'application/json',
  ...(config.push.jetonAcces ? { authorization: `Bearer ${config.push.jetonAcces}` } : {})
})

const jetonsPush = async (userId) => {
  const { data, error } = await supabase.from('device').select('push_token').eq('user_id', userId).not('push_token', 'is', null)
  if (error) return []
  return [...new Set((data || []).map((appareil) => appareil.push_token).filter(Boolean))]
}

// Application désinstallée ou jeton périmé : plus aucun envoi vers lui.
const oublierJetonPush = (jeton) => executerSansEchec(
  supabase.from('device').update({ push_token: null }).eq('push_token', jeton),
  'oubli d\'un jeton push périmé'
)

// Déconnexion : plus aucune notification push du compte vers cet appareil
// (empreinte donnée) ou vers tous ses appareils (sans empreinte).
const retirerJetonsPush = (userId, { empreinte = null } = {}) => {
  let requete = supabase.from('device').update({ push_token: null }).eq('user_id', userId)
  if (empreinte) requete = requete.eq('device_fingerprint', empreinte)
  return executerSansEchec(requete.not('push_token', 'is', null), 'retrait des jetons push à la déconnexion')
}

// Envoi push : true si au moins un appareil a accepté la notification.
const envoyerPush = async (userId, { titre, message, donnees }) => {
  const jetons = await jetonsPush(userId)
  if (jetons.length === 0) return false
  if (config.push.fournisseur === 'simule') {
    logger.info('Notification push simulée', { userId, appareils: jetons.length, titre })
    return true
  }
  const reponse = await fetch(URL_PUSH_EXPO, {
    method: 'POST',
    headers: entetesExpo(),
    body: JSON.stringify(jetons.map((to) => ({ to, title: titre, body: message, data: donnees || {}, sound: 'default' }))),
    signal: AbortSignal.timeout(DELAI_PUSH_MS)
  })
  if (!reponse.ok) throw new Error(`service push Expo : HTTP ${reponse.status}`)

  // Un ticket par message, dans l'ordre des jetons envoyés.
  const corps = await reponse.json().catch(() => null)
  const tickets = Array.isArray(corps && corps.data) ? corps.data : []
  let acceptes = 0
  for (const [index, ticket] of tickets.entries()) {
    const jeton = jetons[index]
    if (ticket && ticket.status === 'ok') {
      acceptes += 1
      if (ticket.id && ticketsEnAttente.size < MAX_TICKETS_SUIVIS) ticketsEnAttente.set(ticket.id, { jeton, envoyeLe: Date.now() })
    } else if (ticket && ticket.details && ticket.details.error === APPAREIL_DESINSCRIT) {
      await oublierJetonPush(jeton)
    } else {
      logger.warn('Notification push refusée par Expo', { erreur: (ticket && ticket.details && ticket.details.error) || (ticket && ticket.message) || 'inconnue' })
    }
  }
  return acceptes > 0
}

// Reçus de livraison (à vérifier ~15 minutes après l'envoi) : un appareil
// désinscrit entre-temps est oublié. Tâche planifiée toutes les 30 minutes.
const verifierRecusPush = async ({ maintenant = Date.now() } = {}) => {
  const bilan = { verifies: 0, jetonsOublies: 0 }
  if (config.push.fournisseur !== 'expo') return bilan
  for (const [id, ticket] of ticketsEnAttente) {
    if (maintenant - ticket.envoyeLe > DUREE_MAX_RECU_MS) ticketsEnAttente.delete(id)
  }
  const prets = [...ticketsEnAttente].filter(([, ticket]) => maintenant - ticket.envoyeLe >= DELAI_AVANT_RECU_MS)
  for (let debut = 0; debut < prets.length; debut += MAX_RECUS_PAR_REQUETE) {
    const lot = prets.slice(debut, debut + MAX_RECUS_PAR_REQUETE)
    const reponse = await fetch(URL_RECUS_EXPO, {
      method: 'POST',
      headers: entetesExpo(),
      body: JSON.stringify({ ids: lot.map(([id]) => id) }),
      signal: AbortSignal.timeout(DELAI_PUSH_MS)
    })
    if (!reponse.ok) throw new Error(`reçus push Expo : HTTP ${reponse.status}`)
    const recus = ((await reponse.json().catch(() => null)) || {}).data || {}
    for (const [id, { jeton }] of lot) {
      const recu = recus[id]
      if (!recu) continue // pas encore disponible : nouvel essai au prochain passage
      ticketsEnAttente.delete(id)
      bilan.verifies += 1
      if (recu.status === 'error' && recu.details && recu.details.error === APPAREIL_DESINSCRIT) {
        await oublierJetonPush(jeton)
        bilan.jetonsOublies += 1
      }
    }
  }
  return bilan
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

module.exports = { TYPES_NOTIFICATION, notifier, envoyerPush, verifierRecusPush, retirerJetonsPush, montantLisible, ticketsEnAttente }
