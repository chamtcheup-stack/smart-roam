'use strict'

// ════════════════════════════════════════════════════════════
// Double authentification (users.mfa_secret) : en plus du PIN, la connexion
// demande le code à 6 chiffres d'une application d'authentification.
//   1. POST /mfa/preparer  : secret provisoire (10 min) et lien otpauth://
//   2. POST /mfa/activer   : premier code valide → secret chiffré en base
//   3. POST /mfa/desactiver (PIN confirmé) ; /mfa/reinitialiser (support)
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const v = require('../utils/validation')
const { requeteInvalide, introuvable, conflit } = require('../utils/http')
const { donnees } = require('../utils/db')
const { auditerRequete } = require('../utils/audit')
const { notifier } = require('../utils/notifications')
const { genererSecret, verifierTOTP, lienOtpauth } = require('../utils/totp')
const { chiffrerAuRepos } = require('../utils/chiffrementRepos')
const { chargerUtilisateurActif } = require('./usersController')

const DUREE_PREPARATION_MS = 10 * 60 * 1000
const secretsEnPreparation = new Map() // userId → { secret, expiration }

const NOTIFICATION_ACTIVEE = {
  type: 'SECURITY',
  titre: 'Double authentification activée',
  message: 'Votre code PIN et le code de votre application d\'authentification seront demandés à chaque connexion.'
}

// ════════════════════════════════════════════
// POST /api/security/mfa/preparer
// ════════════════════════════════════════════
const preparerMFA = async (req, res) => {
  const utilisateur = await chargerUtilisateurActif(req.auth.userId)
  if (!utilisateur) throw introuvable('Utilisateur introuvable')
  if (utilisateur.mfa_secret) throw conflit('La double authentification est déjà activée')

  const secret = genererSecret()
  secretsEnPreparation.set(utilisateur.user_id, { secret, expiration: Date.now() + DUREE_PREPARATION_MS })
  return res.status(200).json({
    message: 'Ajoutez ce compte à votre application d\'authentification, puis saisissez le code affiché',
    secret,
    lien: lienOtpauth(secret, utilisateur.phone_number),
    expireDansSecondes: DUREE_PREPARATION_MS / 1000
  })
}

// ════════════════════════════════════════════
// POST /api/security/mfa/activer   { code }
// ════════════════════════════════════════════
const activerMFA = async (req, res) => {
  const code = v.chaine(req.body.code, 'code', { min: 6, max: 8 })
  const userId = req.auth.userId
  const preparation = secretsEnPreparation.get(userId)
  if (!preparation || preparation.expiration < Date.now()) {
    secretsEnPreparation.delete(userId)
    throw requeteInvalide('Préparation expirée : recommencez l\'activation', { champ: 'code', code: 'MFA_A_PREPARER' })
  }
  if (!verifierTOTP(preparation.secret, code)) throw requeteInvalide('Code incorrect : vérifiez l\'heure de votre téléphone', { champ: 'code' })

  donnees(
    await supabase.from('users').update({ mfa_secret: chiffrerAuRepos(preparation.secret, userId) }).eq('user_id', userId),
    'activation de la double authentification'
  )
  secretsEnPreparation.delete(userId)
  void auditerRequete(req, { userId, entite: 'SECURITY', action: 'MFA_ACTIVEE' })
  await notifier(userId, NOTIFICATION_ACTIVEE)
  return res.status(200).json({ message: 'Double authentification activée', mfaActive: true })
}

const retirerSecret = async (userId) => donnees(
  await supabase.from('users').update({ mfa_secret: null }).eq('user_id', userId),
  'désactivation de la double authentification'
)

// ════════════════════════════════════════════
// POST /api/security/mfa/desactiver   (PIN confirmé : jeton sensible)
// ════════════════════════════════════════════
const desactiverMFA = async (req, res) => {
  await retirerSecret(req.auth.userId)
  void auditerRequete(req, { userId: req.auth.userId, entite: 'SECURITY', action: 'MFA_DESACTIVEE' })
  await notifier(req.auth.userId, { type: 'SECURITY', titre: 'Double authentification désactivée', message: 'Seul votre code PIN est désormais demandé à la connexion.' })
  return res.status(200).json({ message: 'Double authentification désactivée', mfaActive: false })
}

// ════════════════════════════════════════════
// POST /api/security/mfa/reinitialiser   { userId }   (ADMIN / SERVICE)
// Téléphone perdu : le support retire la double authentification après
// vérification de l'identité du titulaire.
// ════════════════════════════════════════════
const reinitialiserMFA = async (req, res) => {
  const userId = v.identifiant(req.body.userId, 'userId')
  if (!(await chargerUtilisateurActif(userId))) throw introuvable('Utilisateur introuvable')
  await retirerSecret(userId)
  void auditerRequete(req, { userId, entite: 'SECURITY', action: 'MFA_REINITIALISEE_PAR_SUPPORT' })
  await notifier(userId, { type: 'SECURITY', titre: 'Double authentification retirée par le support', message: 'Vous pouvez la réactiver depuis votre profil.' })
  return res.status(200).json({ message: 'Double authentification retirée', mfaActive: false })
}

module.exports = { preparerMFA, activerMFA, desactiverMFA, reinitialiserMFA, secretsEnPreparation }
