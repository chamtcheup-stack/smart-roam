'use strict'

// ════════════════════════════════════════════════════════════
// ALGO 01 — Fusion multi-signaux (géofencing d'arrivée / de retour)
//
// À partir des signaux envoyés par l'application (MCC/MNC, Cell-ID,
// Wi-Fi, IP), scorés par l'algo 08 :
//   - arrivée dans le pays déclaré (score ≥ 70)  → numéro virtuel activé
//   - retour dans le pays d'origine (score ≥ 70) → mode parking
//   - encore dans le pays d'origine avant départ → attente du départ
//   - score intermédiaire (50–69) de l'évènement
//     attendu (arrivée ou retour)                 → attente d'un signal
//   - autre pays                                  → escale ignorée
// Le voyage actif est la dernière déclaration PENDING (arrivée attendue)
// ou CONFIRMED (voyageur sur place, retour attendu).
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const logger = require('../utils/logger')
const { donnees, executerSansEchec, estColonneAbsente } = require('../utils/db')
const { journaliserAudit } = require('../utils/audit')
const { notifier } = require('../utils/notifications')
const { parquerNumeros } = require('../utils/cycleNumeros')
const {
  SEUIL_HAUTE,
  SEUIL_MOYENNE,
  normaliserSignaux,
  calculerScore,
  determinerPaysCandidat
} = require('./algo08_scoringConfiance')

const DUREE_ATTENTE_SECONDES = 5

const lireVoyageActif = async (userId) => donnees(
  await supabase
    .from('trip_declaration')
    .select('*')
    .eq('user_id', userId)
    .in('status', ['PENDING', 'CONFIRMED'])
    .order('declaration_time', { ascending: false })
    .limit(1)
    .maybeSingle(),
  'lecture du voyage actif'
)

const lirePaysOrigine = async (userId) => {
  const utilisateur = donnees(
    await supabase.from('users').select('country_of_residence').eq('user_id', userId).maybeSingle(),
    'lecture du pays d\'origine'
  )
  return utilisateur ? utilisateur.country_of_residence : null
}

// Méthode de détection enregistrée dans l'historique (detection_method :
// CELL_ID, MCC_MNC, WIFI, IP ou MANUAL) : le signal qui a le plus pesé.
const METHODES_DETECTION = Object.freeze({ cellId: 'CELL_ID', mccMnc: 'MCC_MNC', wifi: 'WIFI', ip: 'IP' })
const methodeDominante = (contributions = {}) => {
  const [nom, valeur] = Object.entries(contributions).sort(([, a], [, b]) => (Number(b) || 0) - (Number(a) || 0))[0] || []
  return Number(valeur) > 0 ? METHODES_DETECTION[nom] || 'MANUAL' : 'MANUAL'
}

// ── Procédures ──────────────────────────────────────────────
// detection : { methode, score } du signal qui a confirmé l'arrivée.
const activerNumeroVirtuel = async (userId, paysDestination, { methode = 'MANUAL', score = null } = {}) => {
  const maintenant = new Date().toISOString()

  const voyagesConfirmes = donnees(
    await supabase
      .from('trip_declaration')
      .update({ status: 'CONFIRMED', arrival_confirmed_at: maintenant })
      .eq('user_id', userId)
      .eq('destination_country', paysDestination)
      .eq('status', 'PENDING')
      .select('declaration_id'),
    'confirmation de l\'arrivée'
  ) || []

  const numeros = donnees(
    await supabase
      .from('virtual_number')
      .update({ status: 'ACTIVE', activated_at: maintenant })
      .eq('user_id', userId)
      .eq('country_iso', paysDestination)
      .eq('status', 'AWAITING_ARRIVAL')
      .select('number_id'),
    'activation du numéro virtuel'
  )

  // Mode d'activation (virtual_number.activation_mode) : automatique, sauf
  // numéro préparé depuis une prédiction acceptée (PREDICTIVE, algo 06).
  const activesIds = (numeros || []).map((numero) => numero.number_id)
  if (activesIds.length > 0) {
    await executerSansEchec(
      supabase.from('virtual_number').update({ activation_mode: 'AUTO' }).in('number_id', activesIds).neq('activation_mode', 'PREDICTIVE'),
      'mode d\'activation du numéro'
    )
  }

  // Historique : date d'arrivée réelle (alimente la prédiction, algo 06),
  // signal décisif, score de confiance et numéro activé. Ces deux derniers
  // champs sont facultatifs : une base qui ne les a pas garde la date.
  const numeroActive = activesIds[0] || null
  const majHistorique = (champs) => supabase
    .from('travel_history')
    .update(champs)
    .eq('user_id', userId)
    .eq('country_iso', paysDestination)
    .is('arrival_detected_at', null)
  const arrivee = { arrival_detected_at: maintenant, detection_method: methode }
  const complements = {
    ...(Number.isFinite(score) ? { confidence_score: Math.round(score) } : {}),
    ...(numeroActive ? { number_activated: numeroActive } : {})
  }
  let error = null
  try {
    ({ error } = await majHistorique({ ...arrivee, ...complements }))
  } catch (erreur) {
    error = erreur
  }
  if (error && estColonneAbsente(error)) await executerSansEchec(majHistorique(arrivee), 'historique d\'arrivée')
  else if (error) logger.warn('Opération secondaire échouée : historique d\'arrivée', { code: error.code, message: error.message })

  logger.info('Arrivée confirmée : numéro virtuel activé', { userId, paysDestination, numeros: (numeros || []).length })
  if (voyagesConfirmes.length > 0 || activesIds.length > 0) {
    await notifier(userId, {
      type: 'ARRIVAL',
      titre: 'Bienvenue à destination',
      message: activesIds.length > 0
        ? 'Votre numéro local est actif : vos appels et SMS vous suivent.'
        : 'Votre arrivée est confirmée.',
      donnees: { pays: paysDestination, numberId: numeroActive }
    })
  }
  return (numeros || []).length
}

const activerModeParking = async (userId, paysOrigine) => {
  const maintenant = new Date().toISOString()

  // parked_at : début du délai de conservation (règle hybride, algo 23).
  const numeros = await parquerNumeros(
    (requete) => requete.eq('user_id', userId).eq('status', 'ACTIVE').neq('country_iso', paysOrigine),
    { maintenant: new Date(maintenant), contexte: 'mise en parking des numéros' }
  )

  const voyagesClos = donnees(
    await supabase
      .from('trip_declaration')
      .update({ status: 'COMPLETED', return_confirmed_at: maintenant })
      .eq('user_id', userId)
      .eq('status', 'CONFIRMED')
      .select('declaration_id'),
    'clôture du voyage'
  ) || []

  // Historique : date de départ du pays visité (travel_history.departure_detected_at).
  await executerSansEchec(
    supabase
      .from('travel_history')
      .update({ departure_detected_at: maintenant })
      .eq('user_id', userId)
      .neq('country_iso', paysOrigine)
      .not('arrival_detected_at', 'is', null)
      .is('departure_detected_at', null),
    'historique de départ'
  )

  logger.info('Retour détecté : mode parking activé', { userId, numeros: (numeros || []).length })
  if (voyagesClos.length > 0) {
    await notifier(userId, {
      type: 'RETURN',
      titre: 'Bon retour',
      message: 'Votre voyage est terminé : votre numéro local est mis en veille et reste à vous pour le prochain séjour.',
      donnees: { numeros: (numeros || []).length }
    })
  }
  return (numeros || []).length
}

// ── Traitement principal ────────────────────────────────────
const fusionMultiSignaux = async (userId, signaux) => {
  const voyage = await lireVoyageActif(userId)
  if (!voyage) {
    return { decision: 'SURVEILLANCE', raison: 'AUCUN_VOYAGE_ACTIF', scoreConfiance: 0 }
  }

  const paysDestination = voyage.destination_country
  const paysOrigine = await lirePaysOrigine(userId)
  const signauxNormalises = normaliserSignaux(signaux)
  const paysDetecte = determinerPaysCandidat(signauxNormalises)

  const scoreDestination = calculerScore(signauxNormalises, paysDestination)
  const scoreOrigine = paysOrigine ? calculerScore(signauxNormalises, paysOrigine) : { scoreFinal: 0 }
  const enVoyage = voyage.status === 'CONFIRMED'

  const contexte = { paysDestination, paysOrigine, paysDetecte, statutVoyage: voyage.status }
  const journaliser = (decision, score) => void journaliserAudit({
    userId,
    entite: 'GEOFENCING',
    action: `${decision}_SCORE_${score}_PAYS_${paysDetecte || 'INCONNU'}`
  })

  // 1. Arrivée dans le pays déclaré
  if (!enVoyage && paysDetecte === paysDestination && scoreDestination.scoreFinal >= SEUIL_HAUTE) {
    const numerosActives = await activerNumeroVirtuel(userId, paysDestination, {
      methode: methodeDominante(scoreDestination.contributions),
      score: scoreDestination.scoreFinal
    })
    journaliser('ARRIVEE_CONFIRMEE', scoreDestination.scoreFinal)
    return { decision: 'ARRIVEE_CONFIRMEE', scoreConfiance: scoreDestination.scoreFinal, numerosActives, ...contexte }
  }

  // 2. Retour dans le pays d'origine
  if (enVoyage && paysOrigine && paysDetecte === paysOrigine && scoreOrigine.scoreFinal >= SEUIL_HAUTE) {
    const numerosParkes = await activerModeParking(userId, paysOrigine)
    journaliser('RETOUR_DETECTE', scoreOrigine.scoreFinal)
    return { decision: 'RETOUR_DETECTE', scoreConfiance: scoreOrigine.scoreFinal, numerosParkes, ...contexte }
  }

  // Voyageur déjà arrivé qui renvoie des signaux depuis la destination : rien à faire.
  if (enVoyage && paysDetecte === paysDestination) {
    return { decision: 'DEJA_SUR_PLACE', scoreConfiance: scoreDestination.scoreFinal, ...contexte }
  }

  // Voyage déclaré, voyageur encore dans son pays d'origine : le numéro attend
  // l'arrivée (ni « signaux insuffisants », ni nouvel essai inutile).
  if (!enVoyage && paysOrigine && paysDetecte === paysOrigine) {
    return { decision: 'PAS_ENCORE_PARTI', scoreConfiance: scoreOrigine.scoreFinal, ...contexte }
  }

  // Score de l'évènement attendu : l'arrivée (voyage déclaré) ou le retour (sur place).
  const scoreAttendu = enVoyage ? scoreOrigine.scoreFinal : scoreDestination.scoreFinal

  // 3. Score intermédiaire : le client renvoie ses signaux quelques secondes plus tard
  if (scoreAttendu >= SEUIL_MOYENNE && scoreAttendu < SEUIL_HAUTE) {
    return { decision: 'ATTENTE_SIGNAL_SUPPLEMENTAIRE', scoreConfiance: scoreAttendu, reessayerDansSecondes: DUREE_ATTENTE_SECONDES, ...contexte }
  }

  // 4. Pays sans rapport avec le voyage (escale probable)
  if (paysDetecte && paysDetecte !== paysDestination && paysDetecte !== paysOrigine) {
    logger.debug('Signal ignoré : pays non pertinent (escale probable)', { userId, paysDetecte })
    return { decision: 'ESCALE_IGNOREE', scoreConfiance: scoreAttendu, ...contexte }
  }

  // 5. Score trop faible
  return { decision: 'SCORE_INSUFFISANT', scoreConfiance: scoreAttendu, ...contexte }
}

module.exports = {
  fusionMultiSignaux,
  lireVoyageActif,
  activerNumeroVirtuel,
  activerModeParking
}
