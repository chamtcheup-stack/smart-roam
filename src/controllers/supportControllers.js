'use strict'

// ════════════════════════════════════════════════════════════
// Tableau de bord du support (ADMIN / SERVICE) : ce qui demande une action
// (identités à vérifier, alertes de fraude ouvertes, numéros suspendus,
// installations à l'étranger à suivre, stocks de numéros critiques) et
// l'activité (clients, forfaits, voyages, conversions, prédictions).
// Chaque indicateur est indépendant : une table absente donne null.
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const logger = require('../utils/logger')

const MS_PAR_JOUR = 24 * 60 * 60 * 1000

// Nombre de lignes d'une table selon des filtres ; null si illisible.
const compter = async (table, filtrer = (requete) => requete) => {
  try {
    const { count, error } = await filtrer(supabase.from(table).select('*', { count: 'exact', head: true }))
    if (error) {
      logger.debug('Indicateur du tableau de bord indisponible', { table, code: error.code })
      return null
    }
    return count || 0
  } catch (erreur) {
    logger.debug('Indicateur du tableau de bord indisponible', { table, message: erreur.message })
    return null
  }
}

const taux = (part, total) => (Number.isInteger(part) && Number.isInteger(total) && total > 0 ? Math.round((part / total) * 1000) / 10 : null)

// Réserves de numéros dont le taux d'attribution atteint le seuil d'alerte.
const stocksCritiques = async () => {
  const { data, error } = await supabase.from('did_pool').select('*').eq('status', 'ACTIVE')
  if (error) return null
  return (data || [])
    .map((reserve) => ({
      poolId: reserve.pool_id,
      pays: reserve.country_iso,
      attribues: Number(reserve.allocated_count) || 0,
      total: Number(reserve.total_numbers) || 0,
      seuilPct: Number(reserve.alert_threshold_pct) || 80,
      reassort: reserve.reorder_status || 'NONE'
    }))
    .map((reserve) => ({ ...reserve, occupationPct: taux(reserve.attribues, reserve.total) }))
    .filter((reserve) => reserve.occupationPct !== null && reserve.occupationPct >= reserve.seuilPct)
    .sort((a, b) => b.occupationPct - a.occupationPct)
}

// ════════════════════════════════════════════
// GET /api/support/tableau-de-bord
// ════════════════════════════════════════════
const tableauDeBord = async (req, res) => {
  const depuis30Jours = new Date(Date.now() - 30 * MS_PAR_JOUR).toISOString()
  const actifs = (requete) => requete.is('deleted_at', null)

  const [
    clients, kycEnAttente, kycVerifies, kycRefuses,
    abonnementsActifs, mensuels, parVoyage,
    voyagesAVenir, voyagesEnCours,
    numerosActifs, numerosEnAttente, numerosSuspendus, numerosParking, numerosQuarantaine, numerosRecyclables,
    alertesOuvertes, installationsASuivre,
    predictions, predictionsReussies,
    conversions30j, conversionsSignalees30j,
    critiques
  ] = await Promise.all([
    compter('users', actifs),
    compter('users', (r) => actifs(r).eq('kyc_status', 'PENDING')),
    compter('users', (r) => actifs(r).eq('kyc_status', 'VERIFIED')),
    compter('users', (r) => actifs(r).eq('kyc_status', 'REJECTED')),
    compter('subscription', (r) => r.eq('status', 'ACTIVE')),
    compter('subscription', (r) => r.eq('status', 'ACTIVE').eq('billing_cycle', 'MONTHLY')),
    compter('subscription', (r) => r.eq('status', 'ACTIVE').eq('billing_cycle', 'PER_TRIP')),
    compter('trip_declaration', (r) => r.eq('status', 'PENDING')),
    compter('trip_declaration', (r) => r.eq('status', 'CONFIRMED')),
    compter('virtual_number', (r) => r.eq('status', 'ACTIVE')),
    compter('virtual_number', (r) => r.eq('status', 'AWAITING_ARRIVAL')),
    compter('virtual_number', (r) => r.eq('status', 'SUSPENDED')),
    compter('virtual_number', (r) => r.eq('status', 'PARKED')),
    compter('virtual_number', (r) => r.eq('status', 'QUARANTINE')),
    compter('virtual_number', (r) => r.eq('status', 'EXPIRED').is('user_id', null)),
    compter('fraud_alert', (r) => r.is('resolved_at', null)),
    compter('residence_declaration', (r) => r.in('kyc_local_status', ['NOT_STARTED', 'IN_PROGRESS'])),
    compter('travel_history', (r) => r.eq('was_predictive', true)),
    compter('travel_history', (r) => r.eq('was_predictive', true).not('arrival_detected_at', 'is', null)),
    compter('currency_transaction', (r) => r.gte('created_at', depuis30Jours)),
    compter('currency_transaction', (r) => r.gte('created_at', depuis30Jours).eq('aml_flagged', true)),
    stocksCritiques()
  ])

  return res.status(200).json({
    genereLe: new Date().toISOString(),
    aTraiter: {
      identitesAVerifier: kycEnAttente,
      alertesFraudeOuvertes: alertesOuvertes,
      numerosSuspendus,
      installationsASuivre,
      stocksCritiques: critiques
    },
    clients: { total: clients, kycVerifies, kycEnAttente, kycRefuses, tauxVerification: taux(kycVerifies, clients) },
    forfaits: { abonnementsActifs, mensuels, parVoyage },
    voyages: { aVenir: voyagesAVenir, enCours: voyagesEnCours },
    // enQuarantaine / recyclables : règle hybride (algo 23), numéros libérés puis réattribuables.
    numeros: {
      actifs: numerosActifs,
      enAttenteArrivee: numerosEnAttente,
      suspendus: numerosSuspendus,
      enParking: numerosParking,
      enQuarantaine: numerosQuarantaine,
      recyclables: numerosRecyclables
    },
    predictions: { total: predictions, confirmees: predictionsReussies, tauxReussite: taux(predictionsReussies, predictions) },
    conversions30Jours: { total: conversions30j, signalees: conversionsSignalees30j }
  })
}

module.exports = { tableauDeBord }
