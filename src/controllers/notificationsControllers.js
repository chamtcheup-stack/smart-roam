'use strict'

// ════════════════════════════════════════════════════════════
// Centre de notifications du client (table notification) et jeton push de
// l'appareil (device.push_token, service Expo).
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const v = require('../utils/validation')
const { requeteInvalide, indisponible } = require('../utils/http')
const { donnees, estTableAbsente, ErreurBase } = require('../utils/db')
const { auditerRequete } = require('../utils/audit')

// Jeton du service push Expo : ExponentPushToken[…] ou ExpoPushToken[…].
const REGEX_JETON_EXPO = /^Expo(nent)?PushToken\[[\w-]{10,200}\]$/

const notificationPublique = (ligne) => ({
  id: ligne.notification_id,
  type: ligne.type,
  titre: ligne.title,
  message: ligne.body,
  donnees: ligne.data || null,
  lue: Boolean(ligne.read_at),
  lueLe: ligne.read_at || null,
  envoyeeEnPush: Boolean(ligne.pushed_at),
  creeLe: ligne.created_at
})

const compterNonLues = async (userId) => {
  const { count, error } = await supabase.from('notification')
    .select('*', { count: 'exact', head: true }).eq('user_id', userId).is('read_at', null)
  if (error) throw new ErreurBase('comptage des notifications non lues', error)
  return count || 0
}

// ════════════════════════════════════════════
// GET /api/users/:userId/notifications?nonLues=true&limit=&offset=
// ════════════════════════════════════════════
const listerNotifications = async (req, res) => {
  const { userId } = req.params
  const page = v.pagination(req.query)
  const nonLuesSeulement = v.booleen(req.query.nonLues, 'nonLues', { optionnel: true, defaut: false })

  let requete = supabase.from('notification').select('*', { count: 'exact' })
    .eq('user_id', userId).order('created_at', { ascending: false })
  if (nonLuesSeulement) requete = requete.is('read_at', null)
  const { data, error, count } = await requete.range(page.offset, page.offset + page.limit - 1)
  if (error) {
    // Base sans la table (migration 003 non appliquée) : centre vide.
    if (estTableAbsente(error)) return res.status(200).json({ notifications: [], total: 0, nonLues: 0, ...page })
    throw new ErreurBase('lecture des notifications', error)
  }
  const lignes = data || []
  return res.status(200).json({
    notifications: lignes.map(notificationPublique),
    total: Number.isInteger(count) ? count : page.offset + lignes.length,
    nonLues: nonLuesSeulement && Number.isInteger(count) ? count : await compterNonLues(userId),
    ...page
  })
}

// ════════════════════════════════════════════
// PUT /api/users/:userId/notifications/lues   { ids? }
// Sans ids : toutes les notifications non lues.
// ════════════════════════════════════════════
const marquerNotificationsLues = async (req, res) => {
  const { userId } = req.params
  const ids = req.body.ids
  if (ids !== undefined && (!Array.isArray(ids) || ids.length === 0 || ids.length > 100)) {
    throw requeteInvalide('ids doit être une liste de 1 à 100 identifiants', { champ: 'ids' })
  }
  const identifiants = (ids || []).map((id, index) => v.identifiant(id, `ids[${index}]`))

  let requete = supabase.from('notification').update({ read_at: new Date().toISOString() })
    .eq('user_id', userId).is('read_at', null)
  if (identifiants.length > 0) requete = requete.in('notification_id', identifiants)
  const { data, error } = await requete.select('notification_id')
  if (error) {
    if (estTableAbsente(error)) throw indisponible('Notifications non prises en charge par la base actuelle (migration 003)')
    throw new ErreurBase('marquage des notifications lues', error)
  }
  return res.status(200).json({ message: 'Notifications marquées comme lues', marquees: (data || []).length, nonLues: await compterNonLues(userId) })
}

// ════════════════════════════════════════════
// PUT /api/users/:userId/push-token   { pushToken | null, deviceId? }
// Jeton push de l'appareil connecté (null : ne plus recevoir de push).
// ════════════════════════════════════════════
const enregistrerJetonPush = async (req, res) => {
  const { userId } = req.params
  const jeton = req.body.pushToken === null ? null : v.chaine(req.body.pushToken, 'pushToken', { max: 255 })
  if (jeton && !REGEX_JETON_EXPO.test(jeton)) {
    throw requeteInvalide('pushToken : jeton Expo attendu (ExponentPushToken[…])', { champ: 'pushToken' })
  }
  const empreinte = v.chaine(req.body.deviceId, 'deviceId', { optionnel: true, max: 128 }) || (req.auth && req.auth.deviceId) || null
  if (!empreinte) throw requeteInvalide('deviceId requis : identifiant de l\'appareil envoyé à la connexion', { champ: 'deviceId' })

  // Un jeton n'appartient qu'à un appareil : retiré des autres lignes (changement de compte).
  if (jeton) {
    await supabase.from('device').update({ push_token: null }).eq('push_token', jeton).neq('user_id', userId)
  }
  const lignes = donnees(
    await supabase.from('device').update({ push_token: jeton, last_seen_at: new Date().toISOString() })
      .eq('user_id', userId).eq('device_fingerprint', empreinte).select('device_id'),
    'enregistrement du jeton push'
  ) || []
  if (lignes.length === 0) {
    donnees(
      await supabase.from('device').insert([{ user_id: userId, device_fingerprint: empreinte, push_token: jeton }]).select('device_id'),
      'enregistrement de l\'appareil'
    )
  }
  void auditerRequete(req, { userId, entite: 'DEVICE', action: jeton ? 'PUSH_ACTIVE' : 'PUSH_DESACTIVE' })
  return res.status(200).json({ message: jeton ? 'Notifications push activées sur cet appareil' : 'Notifications push désactivées sur cet appareil', pushActif: Boolean(jeton) })
}

module.exports = { listerNotifications, marquerNotificationsLues, enregistrerJetonPush, notificationPublique }
