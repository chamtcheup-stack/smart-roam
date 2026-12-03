'use strict'

// ════════════════════════════════════════════════════════════
// ALGO 15 — Attribution d'un numéro virtuel (DID) pour un pays (version hybride)
// Ordre : 1) numéro déjà possédé  2) numéro recyclé  3) nouveau numéro du pool
//
//   1. Numéro de l'utilisateur dans ce pays (tout statut sauf EXPIRED) :
//        ACTIVE / AWAITING_ARRIVAL     → conservé tel quel
//        PARKED / QUARANTINE / RESERVED → remis en attente d'arrivée,
//                                         marqueurs du parking effacés
//                                         (même en quarantaine, il le récupère)
//        SUSPENDED (fraude)            → refus (le support doit lever la suspension)
//   2. Sinon, un numéro recyclé du pays : EXPIRED et sans propriétaire (sorti
//      de quarantaine, algo 23). Le compteur du pool ne change pas : le numéro
//      y est déjà compté.
//   3. Sinon, réservation ATOMIQUE du rang suivant dans un pool actif réservé
//      à Smart Roam (compare-and-swap sur allocated_count : deux requêtes
//      simultanées ne peuvent jamais obtenir le même numéro), puis création du
//      numéro. Pool plein : statut EXHAUSTED.
//   4. Au seuil d'alerte du pool (alert_threshold_pct, 90 % par défaut) :
//      commande de réapprovisionnement lancée en arrière-plan (algo 19).
// Ancienne version (sans recyclage) : archives/algo15_attributionDID.avant-regle-hybride.js
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const logger = require('../utils/logger')
const { conflit } = require('../utils/http')
const { donnees, estViolationUnicite, executerSansEchec, mettreAJourAvecColonnesOptionnelles, ErreurBase } = require('../utils/db')
const { decalerNumero, comparerNumeros } = require('../utils/numeros')
const { COLONNES_CYCLE, MARQUEURS_PARKING_EFFACES } = require('../utils/cycleNumeros')
const { JITStockManager, seuilOccupation, estPoolSmartRoam } = require('./algo19_jitStockManager')

const STATUT_COMMANDE_EN_COURS = 'REORDER_PENDING'
const MAX_ESSAIS_RESERVATION = 5
const STATUTS_CONSERVES = new Set(['ACTIVE', 'AWAITING_ARRIVAL'])
const STATUT_SUSPENDU = 'SUSPENDED'
// Colonnes facultatives d'une remise en service (absentes d'une base ancienne).
const COLONNES_REMISE_EN_SERVICE = [...COLONNES_CYCLE, 'activation_mode', 'last_used_at', 'is_offline_mode']

// ════════════════════════════════════════════
// FONCTIONS
// ════════════════════════════════════════════

// Numéro de cet utilisateur dans ce pays, hors EXPIRED : AWAITING_ARRIVAL,
// ACTIVE, SUSPENDED, PARKED, QUARANTINE (ou RESERVED).
const chercherNumeroPersistant = async (userId, paysISO) => {
  const numeros = donnees(
    await supabase
      .from('virtual_number')
      .select('*')
      .eq('user_id', userId)
      .eq('country_iso', paysISO)
      .neq('status', 'EXPIRED')
      .order('created_at', { ascending: false })
      .limit(1),
    'recherche du numéro persistant'
  )
  return (numeros && numeros[0]) || null
}

// Numéros recyclés du pays : EXPIRED, sans propriétaire (ils n'arrivent à
// EXPIRED qu'après leur quarantaine, algo 23). Les plus anciens d'abord.
const chercherNumerosRecyclables = async (paysISO, nombre = MAX_ESSAIS_RESERVATION) => donnees(
  await supabase
    .from('virtual_number')
    .select('*')
    .eq('country_iso', paysISO)
    .eq('status', 'EXPIRED')
    .is('user_id', null)
    .order('created_at', { ascending: true })
    .limit(nombre),
  'recherche d\'un numéro recyclé'
) || []

const chercherNumeroRecyclable = async (paysISO) => (await chercherNumerosRecyclables(paysISO, 1))[0] || null

const relirePool = async (poolId) => donnees(
  await supabase.from('did_pool').select('*').eq('pool_id', poolId).maybeSingle(),
  'relecture du pool DID'
)

const chercherPoolDisponible = async (paysISO) => {
  const pools = donnees(
    await supabase.from('did_pool').select('*').eq('country_iso', paysISO).eq('status', 'ACTIVE'),
    'recherche du pool DID'
  )
  return (pools || []).find((pool) => estPoolSmartRoam(pool) && pool.allocated_count < pool.total_numbers) || null
}

// Numéro de rang « rang » dans la plage du pool (largeur et « + » conservés).
// null si la plage est dépassée (range_end) ou le format invalide.
const calculerProchainNumero = (rangeStart, rang, rangeEnd = null) => {
  const numero = decalerNumero(rangeStart, rang)
  if (!numero) return null
  if (rangeEnd && comparerNumeros(numero, rangeEnd) > 0) return null
  return numero
}

const calculerTauxOccupation = (allocatedCount, totalNumbers) =>
  (totalNumbers > 0 ? allocatedCount / totalNumbers : 1)

// ════════════════════════════════════════════
// PROCÉDURES
// ════════════════════════════════════════════

// Le propriétaire revient : numéro remis en service, marqueurs du parking et
// de la quarantaine effacés (le délai de conservation repartira de zéro).
// activated_at reste vide : il est daté à l'arrivée (algo 01).
// Conditionnel sur le statut lu : null si le numéro vient de changer (ex.
// sorti de quarantaine par le nettoyage au même instant).
const reactiverNumeroPersistant = async (numero) => {
  if (numero.status === STATUT_SUSPENDU) {
    throw conflit('Votre numéro virtuel pour ce pays est suspendu par sécurité : contactez le support Orange')
  }
  if (STATUTS_CONSERVES.has(numero.status)) return numero

  const { data, error } = await mettreAJourAvecColonnesOptionnelles(
    supabase, 'virtual_number', { status: 'AWAITING_ARRIVAL', ...MARQUEURS_PARKING_EFFACES }, COLONNES_CYCLE,
    (requete) => requete.eq('number_id', numero.number_id).eq('status', numero.status).eq('user_id', numero.user_id)
  )
  if (error) throw new ErreurBase('réactivation du numéro persistant', error)
  const repris = (data && data[0]) || null
  if (repris) logger.info('Numéro persistant réactivé', { numberId: numero.number_id, depuis: numero.status })
  return repris
}

// Donne un numéro recyclé à un nouvel utilisateur. Rien de l'ancien
// propriétaire ne le suit (profil miroir, règles de renvoi, mode hors
// connexion). Conditionnel : null si une autre demande l'a pris entre-temps.
// Le compteur du pool n'est PAS modifié : le numéro y était déjà compté.
const attribuerNumeroRecycle = async (numero, userId) => {
  const { data, error } = await mettreAJourAvecColonnesOptionnelles(supabase, 'virtual_number', {
    user_id: userId,
    status: 'AWAITING_ARRIVAL',
    is_permanent_owner: true,
    activated_at: null,
    suspended_at: null,
    mirror_display_name: null,
    mirror_avatar_url: null,
    mirror_synced_at: null,
    activation_mode: 'MANUAL',
    last_used_at: null,
    is_offline_mode: false,
    keep_forever: false,
    ...MARQUEURS_PARKING_EFFACES
  }, COLONNES_REMISE_EN_SERVICE, (requete) => requete
    .eq('number_id', numero.number_id).eq('status', 'EXPIRED').is('user_id', null))
  if (error) throw new ErreurBase('attribution d\'un numéro recyclé', error)
  const attribue = (data && data[0]) || null
  if (!attribue) return null

  await executerSansEchec(
    supabase.from('forwarding_rule').delete().eq('number_id', numero.number_id).neq('user_id', userId),
    'suppression des règles de renvoi d\'un ancien propriétaire'
  )
  logger.info('Numéro recyclé attribué', { numberId: numero.number_id, paysISO: numero.country_iso })
  return attribue
}

// Premier numéro recyclé disponible (concurrence : le suivant si pris).
const attribuerPremierRecyclable = async (userId, paysISO) => {
  for (const candidat of await chercherNumerosRecyclables(paysISO)) {
    const attribue = await attribuerNumeroRecycle(candidat, userId)
    if (attribue) return attribue
  }
  return null
}

// Dernier numéro attribué : le pool passe EXHAUSTED (le réapprovisionnement
// le remet ACTIVE). Conditionnel : sans effet si un numéro a été rendu entre-temps.
const marquerPoolEpuise = (pool) => executerSansEchec(
  supabase.from('did_pool').update({ status: 'EXHAUSTED' })
    .eq('pool_id', pool.pool_id).eq('status', 'ACTIVE').eq('allocated_count', pool.total_numbers),
  'marquage du pool épuisé'
)

// Réserve un rang par compare-and-swap (incrément du compteur du pool) ;
// réessaie si un autre processus a modifié le pool.
const reserverRang = async (poolInitial) => {
  let pool = poolInitial
  for (let essai = 1; essai <= MAX_ESSAIS_RESERVATION; essai++) {
    if (!pool || pool.status !== 'ACTIVE' || pool.allocated_count >= pool.total_numbers) return null
    const rang = pool.allocated_count
    const misAJour = donnees(
      await supabase
        .from('did_pool')
        .update({ allocated_count: rang + 1 })
        .eq('pool_id', pool.pool_id)
        .eq('allocated_count', rang)
        .select(),
      'réservation d\'un numéro dans le pool'
    )
    if (Array.isArray(misAJour) && misAJour.length === 1) return { rang, pool: misAJour[0] }
    pool = await relirePool(pool.pool_id)
  }
  throw conflit('Forte demande sur ce pool de numéros : réessayez dans quelques instants')
}

// Rend un rang réservé mais inutilisé (seulement si personne n'a réservé depuis).
const libererRang = (pool, rang) => executerSansEchec(
  supabase.from('did_pool').update({ allocated_count: rang }).eq('pool_id', pool.pool_id).eq('allocated_count', rang + 1),
  'libération d\'un rang réservé'
)

const creerNouveauNumero = (userId, didNumber, paysISO, poolId) => supabase
  .from('virtual_number')
  .insert([{
    user_id: userId,
    did_number: didNumber,
    country_iso: paysISO,
    did_pool_id: poolId,
    status: 'AWAITING_ARRIVAL', // activated_at sera renseigné à l'arrivée (algo 01)
    is_permanent_owner: true
  }])
  .select()
  .single()

// Seuil d'alerte franchi : le JIT Stock Manager (algo 19) passe la commande au
// partenaire en arrière-plan (marquage atomique REORDER_PENDING : aucune double
// commande ; en cas d'échec, nouvel essai au prochain passage planifié). La
// déclaration du voyage n'attend pas la réponse du partenaire.
const reapprovisionnementsEnCours = new Set()

const declencherReapprovisionnement = async (pool) => {
  if (pool.reorder_status === STATUT_COMMANDE_EN_COURS) return
  logger.warn('Stock DID critique : réapprovisionnement lancé', { poolId: pool.pool_id, paysISO: pool.country_iso })
  const analyse = JITStockManager({ paysISO: pool.country_iso })
    .catch((erreur) => logger.error('Réapprovisionnement automatique impossible', erreur))
    .finally(() => reapprovisionnementsEnCours.delete(analyse))
  reapprovisionnementsEnCours.add(analyse)
}

// Attend la fin des commandes lancées en arrière-plan (tests, arrêt propre).
const attendreReapprovisionnements = () => Promise.allSettled(reapprovisionnementsEnCours)

// Nouveau numéro du pool (étapes 3 et 4).
const attribuerNouveauNumero = async (userId, paysISO) => {
  let pool = await chercherPoolDisponible(paysISO)
  for (let essai = 1; pool && essai <= MAX_ESSAIS_RESERVATION; essai++) {
    const reservation = await reserverRang(pool)
    if (!reservation) break

    const didNumber = calculerProchainNumero(reservation.pool.range_start, reservation.rang, reservation.pool.range_end)
    if (!didNumber) {
      await libererRang(reservation.pool, reservation.rang)
      logger.error('Plage DID incohérente (range_start / range_end / total_numbers)', { poolId: reservation.pool.pool_id })
      return null
    }

    const { data, error } = await creerNouveauNumero(userId, didNumber, paysISO, reservation.pool.pool_id)
    if (!error) {
      if (reservation.pool.allocated_count >= reservation.pool.total_numbers) await marquerPoolEpuise(reservation.pool)
      // ── ÉTAPE 4 : niveau du stock
      if (calculerTauxOccupation(reservation.pool.allocated_count, reservation.pool.total_numbers) >= seuilOccupation(reservation.pool)) {
        await declencherReapprovisionnement(reservation.pool)
      }
      return data
    }
    if (!estViolationUnicite(error)) {
      await libererRang(reservation.pool, reservation.rang)
      throw new ErreurBase('création du numéro virtuel', error)
    }
    // Numéro déjà présent (donnée historique) : rang suivant.
    logger.warn('Numéro DID déjà existant : passage au rang suivant', { poolId: reservation.pool.pool_id })
    pool = reservation.pool
  }
  return null
}

// ════════════════════════════════════════════
// ALGORITHME PRINCIPAL
// ════════════════════════════════════════════
const attribuerNumeroDID = async (userId, paysISO) => {
  // ── ÉTAPE 1 : l'utilisateur a-t-il déjà un numéro ici ? (même parqué ou en quarantaine)
  const numeroExistant = await chercherNumeroPersistant(userId, paysISO)
  if (numeroExistant) {
    const repris = await reactiverNumeroPersistant(numeroExistant)
    if (repris) return repris
    // Sorti de quarantaine à l'instant même : il ne lui appartient plus.
  }

  // ── ÉTAPE 2 : un numéro recyclé (sorti de quarantaine) est-il libre ?
  const recycle = await attribuerPremierRecyclable(userId, paysISO)
  if (recycle) return recycle

  // ── ÉTAPES 3 et 4 : sinon, un nouveau numéro du pool
  const nouveau = await attribuerNouveauNumero(userId, paysISO)
  if (!nouveau) logger.warn('Aucun numéro disponible', { paysISO })
  return nouveau
}

module.exports = {
  attendreReapprovisionnements,
  attribuerNumeroDID,
  calculerProchainNumero,
  calculerTauxOccupation,
  chercherPoolDisponible,
  chercherNumeroPersistant,
  chercherNumeroRecyclable,
  reserverRang
}
