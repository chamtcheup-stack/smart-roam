'use strict'

// ════════════════════════════════════════════════════════════
// Journal d'audit (table audit_log), tolérant au schéma réel :
// - colonne optionnelle absente (ip_address, data_region, details) → seule
//   cette colonne est ignorée, les autres informations sont conservées ;
// - table absente → audit désactivé (avertissement unique).
// Ne lève jamais d'exception : l'audit ne bloque pas le métier.
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const logger = require('./logger')
const { estTableAbsente, insererAvecColonnesOptionnelles } = require('./db')

const COLONNES_OPTIONNELLES = ['entity_id', 'ip_address', 'data_region', 'details']
const LONGUEUR_MAX_ACTION = 255

// Types d'acteur admis par la base (actor_type) : USER, SYSTEM, ADMIN,
// FRAUD_ENGINE. Une clé de service agit comme le système ; un visiteur non
// authentifié (connexion, inscription) comme un utilisateur. Le rôle
// d'origine reste lisible dans details.acteur.
const ACTEURS_BASE = Object.freeze({ USER: 'USER', ADMIN: 'ADMIN', SYSTEM: 'SYSTEM', FRAUD_ENGINE: 'FRAUD_ENGINE', SERVICE: 'SYSTEM', ANONYME: 'USER' })

let auditDesactive = false

const journaliserAudit = async ({ userId = null, entite, action, acteur = 'SYSTEM', extra = {} }) => {
  if (auditDesactive) return false

  const acteurBase = ACTEURS_BASE[acteur] || 'SYSTEM'
  const ligne = {
    user_id: userId,
    entity_type: entite,
    action: String(action).slice(0, LONGUEUR_MAX_ACTION),
    actor_type: acteurBase,
    ...extra,
    ...(acteurBase !== acteur ? { details: { ...extra.details, acteur } } : {})
  }

  try {
    const { error } = await insererAvecColonnesOptionnelles(supabase, 'audit_log', ligne, COLONNES_OPTIONNELLES, { retourner: false })
    if (!error) return true

    if (estTableAbsente(error)) {
      auditDesactive = true
      logger.warn('Table audit_log absente : journal d\'audit désactivé')
      return false
    }
    logger.warn('Écriture du journal d\'audit impossible', { code: error.code, entite })
    return false
  } catch (erreur) {
    logger.warn('Écriture du journal d\'audit impossible', erreur)
    return false
  }
}

// Audit d'une action déclenchée par une requête HTTP : l'acteur est le rôle
// authentifié (USER / ADMIN / SERVICE), l'adresse IP est conservée.
const auditerRequete = (req, { userId = null, entite, action }) => journaliserAudit({
  userId,
  entite,
  action,
  acteur: (req.auth && req.auth.role) || 'ANONYME',
  extra: { ip_address: req.ip || null }
})

module.exports = { journaliserAudit, auditerRequete }
