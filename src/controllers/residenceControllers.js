'use strict'

const supabase = require('../supabase')
const v = require('../utils/validation')
const { requeteInvalide, introuvable } = require('../utils/http')
const { donnees } = require('../utils/db')
const { auditerRequete } = require('../utils/audit')
const { notifier } = require('../utils/notifications')
const { determinerRole } = require('../algorithms/algo10_zeroTrustJWT')
const {
  STATUTS_RESIDENCE,
  TYPES_RESIDENCE,
  STATUTS_KYC_LOCAL,
  declarerResidence,
  lireDeclarationsResidence
} = require('../utils/residence')
const { chargerUtilisateurActif, lirePays, profilPublic } = require('./usersController')

// ════════════════════════════════════════════
// GET /api/users/:userId/residence
// Situation de résidence du client et ses déclarations d'installation à
// l'étranger (la plus récente d'abord).
// ════════════════════════════════════════════
const lireResidence = async (req, res) => {
  const utilisateur = await chargerUtilisateurActif(req.params.userId)
  if (!utilisateur) throw introuvable('Utilisateur introuvable')
  return res.status(200).json({
    statut: utilisateur.residence_status || 'RESIDENT',
    paysResidence: utilisateur.country_of_residence || null,
    paysVie: utilisateur.current_residence_country || null,
    declarations: await lireDeclarationsResidence(utilisateur.user_id)
  })
}

// ════════════════════════════════════════════
// POST /api/users/:userId/residence
// { residenceStatus, currentResidenceCountry?, residenceType? }
// Le client déclare un changement de lieu de vie : nouvelle situation sur le
// compte et, s'il vit désormais hors de son pays de résidence, déclaration
// d'installation suivie par le support (vérification d'identité locale,
// transfert de la facturation et d'Orange Money).
// ════════════════════════════════════════════
const declarerChangementResidence = async (req, res) => {
  const { userId } = req.params
  const statut = v.enumeration(req.body.residenceStatus, 'residenceStatus', {
    valeurs: STATUTS_RESIDENCE,
    message: `Statut de résidence invalide (${STATUTS_RESIDENCE.join(', ')})`
  })
  const paysDeclare = v.paysISO(req.body.currentResidenceCountry, 'currentResidenceCountry', { optionnel: true }) || null
  const type = v.enumeration(req.body.residenceType, 'residenceType', {
    optionnel: true,
    valeurs: TYPES_RESIDENCE,
    message: `Type de résidence invalide (${TYPES_RESIDENCE.join(', ')})`
  }) || null

  const utilisateur = await chargerUtilisateurActif(userId)
  if (!utilisateur) throw introuvable('Utilisateur introuvable')
  const paysResidence = utilisateur.country_of_residence
  const paysVie = statut === 'RESIDENT' ? paysResidence : paysDeclare
  if (statut !== 'RESIDENT' && paysVie && paysVie === paysResidence) {
    throw requeteInvalide('Vous vivez hors de votre pays de résidence : indiquez le pays où vous vivez maintenant', { champ: 'currentResidenceCountry' })
  }
  if (paysVie && paysVie !== paysResidence && !(await lirePays(paysVie))) {
    throw requeteInvalide(`Pays introuvable : ${paysVie}`, { champ: 'currentResidenceCountry' })
  }

  const misAJour = donnees(
    await supabase.from('users').update({ residence_status: statut, current_residence_country: paysVie })
      .eq('user_id', userId).select().single(),
    'changement de lieu de vie'
  )
  const declaration = statut !== 'RESIDENT' && paysVie
    ? await declarerResidence(userId, { origine: paysResidence, destination: paysVie, statut, type })
    : null

  void auditerRequete(req, { userId, entite: 'RESIDENCE', action: `LIEU_DE_VIE_${statut}_${paysVie || 'INCONNU'}` })
  return res.status(201).json({
    message: statut === 'RESIDENT' ? 'Retour dans votre pays de résidence enregistré' : 'Changement de lieu de vie enregistré',
    user: { ...profilPublic(misAJour), role: determinerRole(misAJour) },
    declaration
  })
}

// ════════════════════════════════════════════
// PUT /api/users/:userId/residence/:declarationId   (ADMIN / SERVICE)
// { kycLocalStatus?, billingTransferred?, orangeMoneyTransferred? }
// Suivi d'une installation à l'étranger par le support.
// ════════════════════════════════════════════
const suivreDeclarationResidence = async (req, res) => {
  const { userId } = req.params
  const declarationId = v.identifiant(req.params.declarationId, 'declarationId')
  const kycLocal = v.enumeration(req.body.kycLocalStatus, 'kycLocalStatus', {
    optionnel: true,
    valeurs: STATUTS_KYC_LOCAL,
    message: `Statut de vérification locale invalide (${STATUTS_KYC_LOCAL.join(', ')})`
  })
  const facturation = v.booleen(req.body.billingTransferred, 'billingTransferred', { optionnel: true })
  const orangeMoney = v.booleen(req.body.orangeMoneyTransferred, 'orangeMoneyTransferred', { optionnel: true })
  const champs = {
    ...(kycLocal ? { kyc_local_status: kycLocal } : {}),
    ...(facturation === undefined ? {} : { billing_transferred: facturation }),
    ...(orangeMoney === undefined ? {} : { orange_money_transferred: orangeMoney })
  }
  if (Object.keys(champs).length === 0) {
    throw requeteInvalide('Indiquez kycLocalStatus, billingTransferred ou orangeMoneyTransferred')
  }

  const lignes = donnees(
    await supabase.from('residence_declaration').update(champs)
      .eq('declaration_id', declarationId).eq('user_id', userId).select(),
    'suivi de la déclaration de résidence'
  ) || []
  if (lignes.length === 0) throw introuvable('Déclaration de résidence introuvable')

  void auditerRequete(req, { userId, entite: 'RESIDENCE', action: `SUIVI_${declarationId}` })
  const etapes = [
    ...(kycLocal === 'VERIFIED' ? ['identité vérifiée sur place'] : []),
    ...(kycLocal === 'REJECTED' ? ['vérification d’identité refusée : contactez le support'] : []),
    ...(facturation ? ['facturation transférée'] : []),
    ...(orangeMoney ? ['Orange Money transféré'] : [])
  ]
  if (etapes.length > 0) {
    await notifier(userId, {
      type: 'RESIDENCE',
      titre: 'Votre installation avance',
      message: `${etapes.join(', ')}.`.replace(/^./, (c) => c.toUpperCase()),
      donnees: { declarationId }
    })
  }
  return res.status(200).json({ message: 'Déclaration de résidence mise à jour', declaration: lignes[0] })
}

module.exports = { lireResidence, declarerChangementResidence, suivreDeclarationResidence }
