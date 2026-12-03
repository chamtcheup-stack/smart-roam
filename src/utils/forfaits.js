'use strict'

// ════════════════════════════════════════════════════════════
// Forfaits (subscription_plan) et abonnements (subscription) :
//   - le forfait choisi est noté sur le compte (users.plan_id) et ouvre un
//     abonnement (un par client) : cycle de facturation, période en cours,
//     renouvellement automatique ;
//   - le forfait borne le nombre de numéros locaux (max_virtual_numbers).
//   - forfait payant : mandat de prélèvement Orange Money (simulé,
//     subscription.orange_money_mandate_id) ; le mois est payé à la
//     souscription puis à chaque renouvellement (maintenance), le forfait
//     « par voyage » à chaque déclaration de voyage.
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const logger = require('./logger')
const { donnees, estTableAbsente, ErreurBase } = require('./db')
const { exigerCompte, creerMandat, debiter } = require('./orangeMoney')
const { notifier, montantLisible } = require('./notifications')

const ORDRE_FACTURATION = Object.freeze({ FREE: 0, PER_TRIP: 1, MONTHLY: 2 })
const STATUTS_NUMEROS_DETENUS = Object.freeze(['AWAITING_ARRIVAL', 'ACTIVE', 'SUSPENDED', 'PARKED', 'RESERVED'])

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
const ouvrirAbonnement = async (userId, forfait, { autoRenew = null, maintenant = new Date(), mandat = null } = {}) => {
  const periode = periodeAbonnement(forfait, maintenant)
  const { data, error } = await supabase.from('subscription').upsert([{
    user_id: userId,
    plan_id: forfait.plan_id,
    status: 'ACTIVE',
    ...periode,
    ...(autoRenew === null ? {} : { auto_renew: autoRenew && periode.billing_cycle === 'MONTHLY' }),
    orange_money_mandate_id: mandat,
    cancelled_at: null
  }], { onConflict: 'user_id' }).select().single()
  if (error) {
    if (estTableAbsente(error)) return null
    throw new ErreurBase('ouverture de l\'abonnement', error)
  }
  return data
}

// Forfait payant ? Le compte Orange Money du client est alors exigé.
const estPayant = (forfait) => forfaitPublic(forfait).prix > 0

// Souscription : mandat Orange Money pour un forfait payant, paiement du
// premier mois d'un forfait mensuel, abonnement ouvert, client notifié.
// Retourne { abonnement, paiement } (paiement : null si rien n'est dû).
const souscrireForfait = async (utilisateur, forfait, { autoRenew = null, maintenant = new Date() } = {}) => {
  const { prix, facturation, nom } = forfaitPublic(forfait)
  let mandat = null
  let paiement = null
  if (prix > 0) {
    const compte = exigerCompte(utilisateur)
    mandat = (await creerMandat({ compte, montant: prix, devise: 'XAF', motif: `Forfait ${nom}` })).mandat
    if (facturation === 'MONTHLY') {
      paiement = await debiter({ compte, montant: prix, devise: 'XAF', motif: `Forfait ${nom} : premier mois` })
    }
  }
  const abonnement = await ouvrirAbonnement(utilisateur.user_id, forfait, { autoRenew, maintenant, mandat })
  await notifier(utilisateur.user_id, {
    type: 'PLAN',
    titre: `Forfait « ${nom} » activé`,
    message: paiement
      ? `${montantLisible(prix, 'XAF')} payés par Orange Money (référence ${paiement.reference}).`
      : facturation === 'PER_TRIP'
        ? `${montantLisible(prix, 'XAF')} seront prélevés par Orange Money à chaque voyage déclaré.`
        : 'Aucun paiement n\'est demandé.',
    donnees: { planId: forfait.plan_id, ...(paiement ? { reference: paiement.reference } : {}) }
  })
  return { abonnement, paiement }
}

// Forfait « par voyage » : chaque voyage déclaré est prélevé par Orange Money.
// tarifVoyage : { forfait, compte } si le voyage est payant, sinon null ;
// compte Orange Money absent → erreur ORANGE_MONEY_REQUIS (vérifié AVANT
// d'enregistrer le voyage). facturerVoyage : prélèvement, client notifié.
const tarifVoyage = async (utilisateur) => {
  const abonnement = await lireAbonnement(utilisateur.user_id)
  if (!abonnement || abonnement.status !== 'ACTIVE' || abonnement.billing_cycle !== 'PER_TRIP') return null
  const forfait = await lireForfait(abonnement.plan_id, { actifSeulement: false })
  if (!forfait || !estPayant(forfait)) return null
  return { forfait, compte: exigerCompte(utilisateur) }
}

const facturerVoyage = async (userId, { forfait, compte }, { paysISO = null } = {}) => {
  const { prix, nom } = forfaitPublic(forfait)
  const paiement = await debiter({ compte, montant: prix, devise: 'XAF', motif: `Forfait ${nom} : voyage ${paysISO || ''}`.trim() })
  await notifier(userId, {
    type: 'PAYMENT',
    titre: 'Voyage payé',
    message: `${montantLisible(prix, 'XAF')} prélevés par Orange Money pour votre forfait « ${nom} » (référence ${paiement.reference}).`,
    donnees: { planId: forfait.plan_id, reference: paiement.reference, pays: paysISO }
  })
  return { reference: paiement.reference, montant: prix, devise: 'XAF', simulation: paiement.simulation === true }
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
  // Numéros détenus : ni rendus au stock (EXPIRED) ni libérés (QUARANTINE, algo 23).
  const { count, error } = await supabase
    .from('virtual_number')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', userId)
    .in('status', STATUTS_NUMEROS_DETENUS)
  if (error) throw new ErreurBase('comptage des numéros du compte', error)
  const detenus = count || 0
  return { autorise: detenus < maximum, forfait, detenus, maximum }
}

// ════════════════════════════════════════════
// Maintenance : forfaits mensuels arrivés à échéance. Renouvellement
// automatique → nouveau mois payé par Orange Money ; sinon (ou paiement
// impossible) l'abonnement expire et le compte repasse au forfait gratuit.
// ════════════════════════════════════════════
const forfaitGratuit = async () => {
  const { data, error } = await supabase.from('subscription_plan').select('*').eq('is_active', true).eq('billing_type', 'FREE').limit(1)
  if (error) return null
  return (data || [])[0] || null
}

const renouvelerAbonnements = async (maintenant = new Date()) => {
  const { data, error } = await supabase.from('subscription').select('*')
    .eq('status', 'ACTIVE').eq('billing_cycle', 'MONTHLY').lt('current_period_end', maintenant.toISOString()).limit(500)
  if (error) {
    if (estTableAbsente(error)) return { renouveles: 0, expires: 0 }
    throw new ErreurBase('lecture des abonnements échus', error)
  }
  let renouveles = 0
  let expires = 0
  let gratuit
  for (const abonnement of data || []) {
    const { data: utilisateur } = await supabase.from('users').select('*').eq('user_id', abonnement.user_id).maybeSingle()
    const forfait = await lireForfait(abonnement.plan_id, { actifSeulement: false })
    if (!utilisateur || utilisateur.deleted_at || !forfait) continue
    const { prix, nom } = forfaitPublic(forfait)
    if (abonnement.auto_renew && utilisateur.orange_money_account_id && forfait.is_active !== false) {
      try {
        const paiement = await debiter({ compte: utilisateur.orange_money_account_id, montant: prix, devise: 'XAF', motif: `Forfait ${nom} : renouvellement` })
        const debut = new Date(abonnement.current_period_end)
        donnees(await supabase.from('subscription').update({
          current_period_start: debut.toISOString(),
          current_period_end: ajouterMois(debut, 1).toISOString()
        }).eq('subscription_id', abonnement.subscription_id).eq('status', 'ACTIVE'), 'renouvellement de l\'abonnement')
        await notifier(utilisateur.user_id, {
          type: 'PLAN_RENEWAL',
          titre: `Forfait « ${nom} » renouvelé`,
          message: `${montantLisible(prix, 'XAF')} payés par Orange Money pour un nouveau mois (référence ${paiement.reference}).`,
          donnees: { planId: forfait.plan_id, reference: paiement.reference }
        })
        renouveles += 1
        continue
      } catch (erreur) {
        logger.warn('Renouvellement de l\'abonnement impossible : expiration', { message: erreur.message })
      }
    }
    donnees(await supabase.from('subscription').update({ status: 'EXPIRED', auto_renew: false })
      .eq('subscription_id', abonnement.subscription_id).eq('status', 'ACTIVE'), 'expiration de l\'abonnement')
    if (gratuit === undefined) gratuit = await forfaitGratuit()
    if (gratuit) {
      donnees(await supabase.from('users').update({ plan_id: gratuit.plan_id }).eq('user_id', utilisateur.user_id), 'retour au forfait gratuit')
    }
    await notifier(utilisateur.user_id, {
      type: 'PLAN',
      titre: `Forfait « ${nom} » terminé`,
      message: gratuit
        ? `Votre compte repasse au forfait « ${gratuit.name} ». Choisissez un forfait depuis votre profil.`
        : 'Choisissez un nouveau forfait depuis votre profil.',
      donnees: { planId: forfait.plan_id }
    })
    expires += 1
  }
  return { renouveles, expires }
}

module.exports = {
  estPayant,
  souscrireForfait,
  tarifVoyage,
  facturerVoyage,
  renouvelerAbonnements,
  forfaitPublic,
  comparerForfaits,
  lireForfait,
  periodeAbonnement,
  ouvrirAbonnement,
  lireAbonnement,
  verifierLimiteNumeros
}
