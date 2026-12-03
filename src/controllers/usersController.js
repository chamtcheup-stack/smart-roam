'use strict'

const supabase = require('../supabase')
const config = require('../config')
const v = require('../utils/validation')
const logger = require('../utils/logger')
const { exigerCodeValide } = require('../utils/otp')
const { requeteInvalide, introuvable, conflit, indisponible } = require('../utils/http')
const {
  donnees,
  estColonneAbsente,
  estViolationUnicite,
  executerSansEchec,
  insererAvecColonnesOptionnelles,
  paginer,
  ErreurBase
} = require('../utils/db')
const { auditerRequete } = require('../utils/audit')
const { notifier, retirerJetonsPush } = require('../utils/notifications')
const { filialeOrange } = require('../utils/filialeOrange')
const { lireForfait, estPayant, souscrireForfait } = require('../utils/forfaits')
const { exigerCompte } = require('../utils/orangeMoney')
// Statuts de résidence admis par la base (users.residence_status) : le client
// vit dans son pays de résidence (RESIDENT), ou ailleurs comme expatrié,
// étudiant ou nomade numérique (current_residence_country : pays de vie actuel).
const { STATUTS_RESIDENCE, declarerResidence } = require('../utils/residence')
const { parquerNumeros } = require('../utils/cycleNumeros')
const { verrouCompte, cleCompte } = require('../utils/verrouCompte')
const { estPrivilegie } = require('../middlewares/auth')
const { genererTokens, determinerRole, revoquerTousTokens } = require('../algorithms/algo10_zeroTrustJWT')
const { hacherPIN, estPINTrivial } = require('../algorithms/algo11_hachagePIN')
const { resoudreRegionCloud } = require('../algorithms/algo14_cloisonnementSouverainete')
const { synchroniserProfilMiroir } = require('../algorithms/algo18_synchronisationMiroir')

const STATUTS_KYC = ['PENDING', 'VERIFIED', 'REJECTED']

// Nom affiché : lettres de tout alphabet, espaces, apostrophes (droite ou
// typographique, saisie par défaut sur iPhone), points et tirets.
const REGEX_NOM_AFFICHE = /^\p{L}[\p{L}\p{M}'’ .-]*$/u

const validerNomAffiche = (valeur, { optionnel = false } = {}) => {
  const saisie = v.chaine(valeur, 'displayName', { min: 2, max: 60, optionnel })
  if (saisie === undefined) return null
  const nom = saisie.replace(/\s+/g, ' ')
  if (!REGEX_NOM_AFFICHE.test(nom)) {
    throw requeteInvalide('displayName : lettres, espaces, apostrophes, points et tirets uniquement', { champ: 'displayName' })
  }
  return nom
}

// Liste blanche des champs exposés (jamais pin_hash, pin_salt, mfa_secret…).
const CHAMPS_PROFIL = [
  'user_id', 'phone_number', 'country_of_residence', 'kyc_status', 'kyc_verified_at',
  'plan_id', 'data_region', 'residence_status', 'current_residence_country', 'global_identity_status',
  'user_origin_type', 'display_name', 'avatar_url', 'home_orange_affiliate', 'orange_money_account_id', 'created_at'
]

const lirePays = async (code) => donnees(
  await supabase.from('country').select('*').eq('country_iso', code).maybeSingle(),
  'lecture du pays'
)

// mfa_active : la double authentification est activée (le secret, lui, ne sort jamais).
const profilPublic = (utilisateur) => ({
  ...Object.fromEntries(CHAMPS_PROFIL.filter((champ) => champ in utilisateur).map((champ) => [champ, utilisateur[champ]])),
  mfa_active: Boolean(utilisateur.mfa_secret)
})

const chargerUtilisateurActif = async (userId) => {
  const utilisateur = donnees(
    await supabase.from('users').select('*').eq('user_id', userId).maybeSingle(),
    'lecture de l\'utilisateur'
  )
  return utilisateur && !utilisateur.deleted_at ? utilisateur : null
}

// ════════════════════════════════════════════
// POST /api/users/register
// Créer un nouvel utilisateur (public, limité en débit). Avec le PIN, le
// compte est enregistré complet en une seule fois : le client peut ensuite
// se reconnecter avec son seul numéro et son PIN. Sans PIN (anciennes
// versions de l'application), il le définit ensuite avec les jetons renvoyés.
// ════════════════════════════════════════════
const inscrireUtilisateur = async (req, res) => {
  v.exigerChamps(req.body, ['phoneNumber', 'countryResidence'])
  const telephone = v.telephone(req.body.phoneNumber, 'phoneNumber')
  const paysResidence = v.paysISO(req.body.countryResidence, 'countryResidence')
  const planId = v.identifiant(req.body.planId, 'planId', { optionnel: true }) || null
  // Informations déclarées par le client (colonnes de la table users).
  const nomAffiche = validerNomAffiche(req.body.displayName, { optionnel: true })
  const statutResidence = v.enumeration(req.body.residenceStatus, 'residenceStatus', {
    optionnel: true,
    defaut: 'RESIDENT',
    valeurs: STATUTS_RESIDENCE,
    message: `Statut de résidence invalide (${STATUTS_RESIDENCE.join(', ')})`
  })
  // Pays de vie actuel : celui de résidence pour un résident ; sinon déclaré,
  // ou inconnu (pays hors référentiel, nomade sans pays fixe).
  const paysVieDeclare = v.paysISO(req.body.currentResidenceCountry, 'currentResidenceCountry', { optionnel: true }) || null
  const paysVie = statutResidence === 'RESIDENT' ? paysResidence : paysVieDeclare
  const compteOrangeMoney = v.telephone(req.body.orangeMoneyAccountId, 'orangeMoneyAccountId', { optionnel: true }) || null
  const pin = v.pin(req.body.pin, 'pin', { optionnel: true }) || null
  if (pin && estPINTrivial(pin)) {
    throw requeteInvalide('PIN trop simple : évitez les chiffres identiques et les suites (ex. 0000, 1234)', { champ: 'pin' })
  }
  // Preuve de possession du numéro : code SMS (POST /api/auth/otp, motif INSCRIPTION).
  const codeOtp = v.chaine(req.body.otpCode, 'otpCode', { optionnel: true, min: 4, max: 10 }) || null
  if (config.otp.obligatoire && !codeOtp) {
    throw requeteInvalide('Code de vérification SMS requis : demandez-le avec POST /api/auth/otp (motif INSCRIPTION)', {
      champ: 'otpCode',
      code: 'OTP_REQUIS'
    })
  }

  // Le numéro peut être stocké avec ou sans « + » : les deux variantes sont vérifiées.
  const existants = donnees(
    await supabase.from('users').select('user_id').in('phone_number', v.variantesTelephone(telephone)).limit(1),
    'vérification du numéro de téléphone'
  )
  if (existants && existants.length > 0) throw conflit('Ce numéro de téléphone est déjà enregistré')

  const pays = await lirePays(paysResidence)
  if (!pays) throw requeteInvalide(`Pays introuvable : ${paysResidence}`, { champ: 'countryResidence' })
  if (paysVie && paysVie !== paysResidence && !(await lirePays(paysVie))) {
    throw requeteInvalide(`Pays introuvable : ${paysVie}`, { champ: 'currentResidenceCountry' })
  }
  const forfait = planId ? await lireForfait(planId) : null
  if (planId && !forfait) throw requeteInvalide('Forfait inconnu ou plus proposé', { champ: 'planId' })
  // Forfait payant : prélevé par Orange Money, le numéro du porte-monnaie est requis.
  if (forfait && estPayant(forfait)) exigerCompte({ orange_money_account_id: compteOrangeMoney })

  // Code consommé seulement une fois les autres contrôles passés : une saisie
  // à corriger (nom, PIN…) ne fait pas perdre le code reçu.
  if (codeOtp) exigerCodeValide(telephone, 'INSCRIPTION', codeOtp)

  // PIN haché avant l'insertion (scrypt, jamais stocké en clair).
  const empreintePin = pin ? await hacherPIN(pin) : null
  const filiale = filialeOrange(telephone)

  // Colonnes descriptives optionnelles : ignorées si absentes du schéma réel
  // (ex. user_origin_type, display_name), sans empêcher l'inscription.
  const { data: user, error } = await insererAvecColonnesOptionnelles(supabase, 'users', {
    phone_number: telephone,
    country_of_residence: paysResidence,
    kyc_status: 'PENDING',
    plan_id: planId,
    data_region: pays.data_region || resoudreRegionCloud(paysResidence).region,
    residence_status: statutResidence,
    global_identity_status: 'PENDING_SYNC',
    user_origin_type: 'ORANGE_NATIVE',
    ...(paysVie ? { current_residence_country: paysVie } : {}),
    ...(compteOrangeMoney ? { orange_money_account_id: compteOrangeMoney } : {}),
    ...(nomAffiche ? { display_name: nomAffiche } : {}),
    ...(filiale ? { home_orange_affiliate: filiale } : {}),
    ...(empreintePin ? { pin_hash: empreintePin.hash, pin_salt: empreintePin.sel } : {})
  }, [
    'plan_id', 'residence_status', 'global_identity_status', 'user_origin_type', 'current_residence_country',
    'orange_money_account_id', 'display_name', 'home_orange_affiliate'
  ])

  if (error) {
    // Deux inscriptions simultanées du même numéro : la contrainte d'unicité tranche.
    if (estViolationUnicite(error)) throw conflit('Ce numéro de téléphone est déjà enregistré')
    throw new ErreurBase('création de l\'utilisateur', error)
  }

  // Profil de fraude initial (algo 07) : son absence désactiverait la détection.
  // Il est relié au compte (users.behavior_profile_id) quand la base le prévoit.
  let profilFraude
  try {
    profilFraude = await supabase.from('fraud_profile').insert([{
      user_id: user.user_id,
      avg_transaction_amount: 0,
      avg_daily_transactions: 0,
      typical_countries: [],
      typical_hours: [],
      anomaly_score: 0,
      total_alerts: 0,
      model_version: '1.0'
    }]).select('profile_id').single()
  } catch (erreur) {
    profilFraude = { error: erreur }
  }
  if (profilFraude.error) {
    logger.warn('Opération secondaire échouée : création du profil de fraude', { code: profilFraude.error.code, message: profilFraude.error.message })
  } else if (profilFraude.data && profilFraude.data.profile_id) {
    await executerSansEchec(
      supabase.from('users').update({ behavior_profile_id: profilFraude.data.profile_id }).eq('user_id', user.user_id),
      'liaison du profil de fraude'
    )
  }

  // Abonnement au forfait choisi (table subscription) et, pour un client qui
  // vit hors de son pays de résidence, déclaration de résidence
  // (residence_declaration). Secondaires : le compte reste créé sans eux.
  if (forfait) {
    await souscrireForfait(user, forfait).catch((erreur) => logger.warn('Ouverture de l\'abonnement impossible', erreur))
  }
  if (statutResidence !== 'RESIDENT' && paysVie) {
    await declarerResidence(user.user_id, { origine: paysResidence, destination: paysVie, statut: statutResidence })
      .catch((erreur) => logger.warn('Déclaration de résidence impossible', erreur))
  }

  void auditerRequete(req, { userId: user.user_id, entite: 'USER', action: 'COMPTE_CREE' })

  // Jetons de session : connexion immédiate (et premier PIN s'il n'a pas été fourni).
  const tokens = await genererTokens({ userId: user.user_id, role: determinerRole(user) })

  return res.status(201).json({
    message: 'Utilisateur créé avec succès',
    user: { ...profilPublic(user), role: determinerRole(user) },
    tokens
  })
}

// ════════════════════════════════════════════
// GET /api/users/:userId
// ════════════════════════════════════════════
// Fiche d'un compte. Vue par le support (ADMIN / SERVICE) : état du verrouillage
// anti-force brute en plus, pour savoir s'il faut débloquer le compte.
const ficheUtilisateur = (req, utilisateur) => ({
  user: { ...profilPublic(utilisateur), role: determinerRole(utilisateur) },
  ...(estPrivilegie(req.auth) ? { verrouillage: verrouCompte.etat(cleCompte(utilisateur.user_id)) } : {})
})

const getUtilisateur = async (req, res) => {
  const utilisateur = await chargerUtilisateurActif(req.params.userId)
  if (!utilisateur) throw introuvable('Utilisateur introuvable')

  return res.status(200).json({ message: 'Utilisateur trouvé', ...ficheUtilisateur(req, utilisateur) })
}

// ════════════════════════════════════════════
// GET /api/users?telephone=   (ADMIN / SERVICE)
// Recherche d'un client par numéro (avec ou sans « + ») : point d'entrée du
// support. Les comptes supprimés (numéro anonymisé) ne sont pas trouvés.
// Chaque consultation est tracée dans l'audit.
// ════════════════════════════════════════════
const rechercherUtilisateur = async (req, res) => {
  const telephone = v.telephone(req.query.telephone, 'telephone')
  const lignes = donnees(
    await supabase.from('users').select('*').in('phone_number', v.variantesTelephone(telephone)).limit(5),
    'recherche du client'
  ) || []
  const utilisateur = lignes.find((ligne) => !ligne.deleted_at)
  if (!utilisateur) throw introuvable('Aucun client avec ce numéro')

  void auditerRequete(req, { userId: utilisateur.user_id, entite: 'SUPPORT', action: 'CONSULTATION_CLIENT' })
  return res.status(200).json({ message: 'Client trouvé', ...ficheUtilisateur(req, utilisateur) })
}

// ════════════════════════════════════════════
// PUT /api/users/:userId
// Nom affiché (profil miroir) et/ou numéro Orange Money (paiement des
// forfaits et des conversions) : { displayName?, orangeMoneyAccountId? }.
// Les profils miroir déjà publiés sont resynchronisés (consentements respectés).
// ════════════════════════════════════════════
const modifierProfil = async (req, res) => {
  const { userId } = req.params
  const displayName = validerNomAffiche(req.body.displayName, { optionnel: true })
  const compteOrangeMoney = v.telephone(req.body.orangeMoneyAccountId, 'orangeMoneyAccountId', { optionnel: true }) || null
  if (!displayName && !compteOrangeMoney) {
    throw requeteInvalide('Indiquez le nom affiché (displayName) ou le numéro Orange Money (orangeMoneyAccountId)', { champ: 'displayName' })
  }
  if (!(await chargerUtilisateurActif(userId))) throw introuvable('Utilisateur introuvable')

  const { data: utilisateur, error } = await supabase
    .from('users')
    .update({
      ...(displayName ? { display_name: displayName } : {}),
      ...(compteOrangeMoney ? { orange_money_account_id: compteOrangeMoney } : {})
    })
    .eq('user_id', userId)
    .select()
    .single()
  if (error) {
    if (estColonneAbsente(error)) throw indisponible('Nom affiché non pris en charge par la base actuelle (colonne users.display_name absente)')
    throw new ErreurBase('mise à jour du profil', error)
  }
  if (compteOrangeMoney) void auditerRequete(req, { userId, entite: 'USER', action: 'ORANGE_MONEY_RENSEIGNE' })

  const numeros = displayName
    ? donnees(
      await supabase.from('virtual_number').select('number_id').eq('user_id', userId).not('mirror_display_name', 'is', null),
      'lecture des profils miroir'
    ) || []
    : []
  for (const { number_id: numberId } of numeros) {
    try {
      await synchroniserProfilMiroir(userId, numberId)
    } catch (erreur) {
      logger.warn('Resynchronisation du profil miroir impossible', erreur)
    }
  }

  void auditerRequete(req, { userId, entite: 'USER', action: 'PROFIL_MODIFIE' })
  return res.status(200).json({
    message: 'Profil mis à jour',
    user: { ...profilPublic(utilisateur), role: determinerRole(utilisateur) },
    profilsMiroirSynchronises: numeros.length
  })
}

// ════════════════════════════════════════════
// PUT /api/users/:userId/kyc   (ADMIN / SERVICE)
// ════════════════════════════════════════════
const mettreAJourKYC = async (req, res) => {
  const { userId } = req.params
  const kycStatus = v.enumeration(req.body.kycStatus, 'kycStatus', { valeurs: STATUTS_KYC, message: 'Statut KYC invalide' })

  if (!(await chargerUtilisateurActif(userId))) throw introuvable('Utilisateur introuvable')

  const utilisateur = donnees(
    await supabase
      .from('users')
      .update({
        kyc_status: kycStatus,
        kyc_verified_at: kycStatus === 'VERIFIED' ? new Date().toISOString() : null
      })
      .eq('user_id', userId)
      .select()
      .single(),
    'mise à jour du statut KYC'
  )
  void auditerRequete(req, { userId, entite: 'USER', action: `KYC_${kycStatus}` })
  if (kycStatus !== 'PENDING') {
    await notifier(userId, {
      type: 'KYC',
      titre: kycStatus === 'VERIFIED' ? 'Identité vérifiée' : 'Identité non vérifiée',
      message: kycStatus === 'VERIFIED'
        ? 'Vos pièces sont validées : toutes les fonctions sont disponibles.'
        : 'Vos pièces n’ont pas pu être validées. Présentez-vous en agence Orange avec les documents demandés.',
      donnees: { kycStatus }
    })
  }

  return res.status(200).json({
    message: 'Statut KYC mis à jour',
    user_id: userId,
    kyc_status: utilisateur.kyc_status
  })
}

// ════════════════════════════════════════════
// GET /api/users/:userId/numbers
// ════════════════════════════════════════════
const getMesNumeros = async (req, res) => {
  const page = v.pagination(req.query)
  const { lignes, total } = await paginer(
    supabase
      .from('virtual_number')
      .select('*', { count: 'exact' })
      .eq('user_id', req.params.userId)
      .order('created_at', { ascending: false }),
    page,
    'lecture des numéros virtuels'
  )

  return res.status(200).json({
    message: 'Numéros virtuels récupérés',
    numeros: lignes,
    total,
    ...page
  })
}

// ════════════════════════════════════════════
// DELETE /api/users/:userId  (suppression logique)
// ════════════════════════════════════════════
const supprimerUtilisateur = async (req, res) => {
  const { userId } = req.params
  const compte = await chargerUtilisateurActif(userId)
  if (!compte) throw introuvable('Utilisateur introuvable')
  // Photo stockée effacée (chargement différé : photoControllers dépend de ce module).
  await require('./photoControllers').effacerPhotoStockee(compte)

  donnees(
    await supabase.from('users').update({ deleted_at: new Date().toISOString() }).eq('user_id', userId),
    'suppression de l\'utilisateur'
  )

  // Anonymisation (RGPD) : le numéro est libéré (une nouvelle inscription redevient
  // possible), le PIN effacé. Colonnes optionnelles traitées à part : leur absence
  // dans le schéma réel ne bloque pas la suppression.
  await executerSansEchec(
    supabase.from('users').update({ phone_number: `supprime-${userId}`, pin_hash: null, pin_salt: null }).eq('user_id', userId),
    'anonymisation du compte supprimé'
  )
  await executerSansEchec(
    supabase.from('users').update({ display_name: null, avatar_url: null }).eq('user_id', userId),
    'effacement du nom et de la photo du compte supprimé'
  )

  // Plus aucun appel routé vers un compte supprimé. Les numéros restent
  // réservés 730 jours (règle hybride, algo 23) avant d'être remis en circulation.
  try {
    await parquerNumeros(
      (requete) => requete.eq('user_id', userId).in('status', ['ACTIVE', 'AWAITING_ARRIVAL']),
      { contexte: 'mise en parking des numéros du compte supprimé' }
    )
  } catch (erreur) {
    logger.warn('Opération secondaire échouée : mise en parking des numéros du compte supprimé', erreur)
  }

  // Toutes les sessions du compte sont révoquées immédiatement, et plus
  // aucune notification push n'est envoyée à ses appareils.
  await revoquerTousTokens(userId)
  await retirerJetonsPush(userId)
  void auditerRequete(req, { userId, entite: 'USER', action: 'COMPTE_SUPPRIME' })

  return res.status(200).json({ message: 'Utilisateur supprimé avec succès' })
}

module.exports = {
  lirePays,
  chargerUtilisateurActif,
  inscrireUtilisateur,
  getUtilisateur,
  rechercherUtilisateur,
  modifierProfil,
  mettreAJourKYC,
  getMesNumeros,
  supprimerUtilisateur,
  profilPublic
}
