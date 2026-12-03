'use strict'

const supabase = require('../supabase')
const v = require('../utils/validation')
const { requeteInvalide, introuvable } = require('../utils/http')
const { donnees } = require('../utils/db')
const { auditerRequete } = require('../utils/audit')
const { forfaitPublic, lireForfait, lireAbonnement, souscrireForfait } = require('../utils/forfaits')
const { chargerUtilisateurActif } = require('./usersController')

// ════════════════════════════════════════════
// GET /api/users/:userId/abonnement
// Forfait du compte (users.plan_id) et abonnement en cours (subscription).
// ════════════════════════════════════════════
const lireMonAbonnement = async (req, res) => {
  const utilisateur = await chargerUtilisateurActif(req.params.userId)
  if (!utilisateur) throw introuvable('Utilisateur introuvable')
  const [forfait, abonnement] = await Promise.all([
    lireForfait(utilisateur.plan_id, { actifSeulement: false }),
    lireAbonnement(utilisateur.user_id)
  ])
  return res.status(200).json({ forfait: forfait ? forfaitPublic(forfait) : null, abonnement })
}

// ════════════════════════════════════════════
// PUT /api/users/:userId/abonnement   { planId?, autoRenew? }
// Changer de forfait (nouvel abonnement, nouvelle période) et/ou régler le
// renouvellement automatique d'un forfait mensuel. Forfait payant : mandat
// Orange Money (simulé) et, pour un forfait mensuel, premier mois payé.
// ════════════════════════════════════════════
const modifierAbonnement = async (req, res) => {
  const { userId } = req.params
  const planId = v.identifiant(req.body.planId, 'planId', { optionnel: true }) || null
  const autoRenew = v.booleen(req.body.autoRenew, 'autoRenew', { optionnel: true })
  if (!planId && autoRenew === undefined) {
    throw requeteInvalide('Indiquez le forfait choisi (planId) ou le renouvellement automatique (autoRenew)')
  }
  const utilisateur = await chargerUtilisateurActif(userId)
  if (!utilisateur) throw introuvable('Utilisateur introuvable')

  if (planId) {
    const forfait = await lireForfait(planId)
    if (!forfait) throw requeteInvalide('Forfait inconnu ou plus proposé', { champ: 'planId' })
    // Paiement (et contrôle du compte Orange Money) avant de changer le forfait du compte.
    const { abonnement, paiement } = await souscrireForfait(utilisateur, forfait, { autoRenew: autoRenew === undefined ? null : autoRenew })
    donnees(await supabase.from('users').update({ plan_id: forfait.plan_id }).eq('user_id', userId), 'changement de forfait')
    void auditerRequete(req, { userId, entite: 'SUBSCRIPTION', action: `FORFAIT_CHOISI_${forfait.plan_id}` })
    return res.status(200).json({ message: `Forfait « ${forfait.name} » activé`, forfait: forfaitPublic(forfait), abonnement, paiement })
  }

  const abonnementActuel = await lireAbonnement(userId)
  if (!abonnementActuel) throw introuvable('Aucun abonnement en cours')
  if (abonnementActuel.billing_cycle !== 'MONTHLY') {
    throw requeteInvalide('Seul un forfait mensuel se renouvelle automatiquement', { champ: 'autoRenew' })
  }
  const abonnement = donnees(
    await supabase.from('subscription').update({ auto_renew: autoRenew })
      .eq('subscription_id', abonnementActuel.subscription_id).select().single(),
    'renouvellement automatique de l\'abonnement'
  )
  const forfait = await lireForfait(utilisateur.plan_id, { actifSeulement: false })
  void auditerRequete(req, { userId, entite: 'SUBSCRIPTION', action: autoRenew ? 'RENOUVELLEMENT_ACTIVE' : 'RENOUVELLEMENT_DESACTIVE' })
  return res.status(200).json({
    message: autoRenew ? 'Renouvellement automatique activé' : 'Renouvellement automatique désactivé',
    forfait: forfait ? forfaitPublic(forfait) : null,
    abonnement
  })
}

module.exports = { lireMonAbonnement, modifierAbonnement }
