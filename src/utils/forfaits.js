'use strict'

// ════════════════════════════════════════════════════════════
// Forfaits (subscription_plan) et abonnements (subscription) :
//   - le forfait choisi est noté sur le compte (users.plan_id) et ouvre un
//     abonnement (un par client) : cycle de facturation, période en cours,
//     renouvellement automatique ;
//   - le forfait borne le nombre de numéros locaux (max_virtual_numbers).
// Aucun paiement n'est prélevé tant qu'Orange Money n'est pas branché
// (subscription.orange_money_mandate_id reste vide).
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const { donnees, estTableAbsente, ErreurBase } = require('./db')

const ORDRE_FACTURATION = Object.freeze({ FREE: 0, PER_TRIP: 1, MONTHLY: 2 })

// Représentation publique d'un forfait (API /api/forfaits, abonnement).
const forfaitPublic = (forfait) => ({
  id: forfait.plan_id,
  nom: forfait.name,
  prix: Number(forfait.price_xaf) || 0,
  facturation: forfait.billing_type || 'FREE',
  numerosMax: Number(forfait.max_virtual_numbers) || 1,
  esimIncluse: forfait.includes_esim === true,
  cdaIncluse: forfait.includes_cda === true,
  mhnvIncluse: forfait.includes_mhnv === true
})

const comparerForfaits = (a, b) => a.prix - b.prix ||
  (ORDRE_FACTURATION[a.facturation] ?? 9) - (ORDRE_FACTURATION[b.facturation] ?? 9) ||
  a.nom.localeCompare(b.nom, 'fr')

// Forfait (ligne de subscription_plan), ou null : inconnu, identifiant mal
// formé ou table absente. actifSeulement : un forfait retiré est refusé.
const lireForfait = async (planId, { actifSeulement = true } = {}) => {
  if (!planId) return null
  const { data, error } = await supabase.from('subscription_plan').select('*').eq('plan_id', planId).maybeSingle()
  if (error) {
    if (estTableAbsente(error) || error.code === '22P02') return null
    throw new ErreurBase('lecture du forfait', error)
  }
  if (!data || (actifSeulement && data.is_active === false)) return null
  return data
}

const ajouterMois = (date, mois) => {
  const resultat = new Date(date)
  resultat.setUTCMonth(resultat.getUTCMonth() + mois)
  return resultat
}

// Période d'abonnement d'un forfait : mensuel → un mois renouvelable ;
// par voyage → sans échéance fixe ; gratuit → ni cycle ni échéance.
const periodeAbonnement = (forfait, debut = new Date()) => {
  const facturation = forfait.billing_type || 'FREE'
  return {
    billing_cycle: facturation === 'FREE' ? null : facturation,
    current_period_start: debut.toISOString(),
    current_period_end: facturation === 'MONTHLY' ? ajouterMois(debut, 1).toISOString() : null,
    auto_renew: facturation === 'MONTHLY'
  }
}

// Ouvre (ou remplace) l'abonnement du client sur ce forfait. Table absente :
// null, le forfait reste noté sur le compte.
const ouvrirAbonnement = async (userId, forfait, { autoRenew = null, maintenant = new Date() } = {}) => {
  const periode = periodeAbonnement(forfait, maintenant)
  const { data, error } = await supabase.from('subscription').upsert([{
    user_id: userId,
    plan_id: forfait.plan_id,
    status: 'ACTIVE',
    ...periode,
    ...(autoRenew === null ? {} : { auto_renew: autoRenew && periode.billing_cycle === 'MONTHLY' }),
    cancelled_at: null
  }], { onConflict: 'user_id' }).select().single()
  if (error) {
    if (estTableAbsente(error)) return null
    throw new ErreurBase('ouverture de l\'abonnement', error)
  }
  return data
}

const lireAbonnement = async (userId) => {
  const { data, error } = await supabase.from('subscription').select('*').eq('user_id', userId).maybeSingle()
  if (error) {
    if (estTableAbsente(error)) return null
    throw new ErreurBase('lecture de l\'abonnement', error)
  }
  return data || null
}

// Limite de numéros locaux du forfait du client : { autorise, forfait, detenus, maximum }.
// Sans forfait (compte antérieur) : pas de limite.
const verifierLimiteNumeros = async (userId) => {
  const utilisateur = donnees(
    await supabase.from('users').select('plan_id').eq('user_id', userId).maybeSingle(),
    'lecture du forfait du compte'
  )
  const forfait = utilisateur ? await lireForfait(utilisateur.plan_id, { actifSeulement: false }) : null
  if (!forfait) return { autorise: true, forfait: null }
  const maximum = Number(forfait.max_virtual_numbers) || 1
  const { count, error } = await supabase
    .from('virtual_number')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', userId)
    .neq('status', 'EXPIRED')
  if (error) throw new ErreurBase('comptage des numéros du compte', error)
  const detenus = count || 0
  return { autorise: detenus < maximum, forfait, detenus, maximum }
}

module.exports = {
  forfaitPublic,
  comparerForfaits,
  lireForfait,
  periodeAbonnement,
  ouvrirAbonnement,
  lireAbonnement,
  verifierLimiteNumeros
}
