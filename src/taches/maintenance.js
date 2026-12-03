'use strict'

// ════════════════════════════════════════════════════════════
// Maintenance périodique (MAINTENANCE_INTERVAL_MINUTES, 60 par défaut) :
//   1. sessions expirées purgées ;
//   2. forfaits mensuels échus : renouvelés (Orange Money simulé) ou expirés ;
//   3. coffres hors connexion échus supprimés.
// La clôture des voyages échus, l'expiration des eSIM et le cycle de vie des
// numéros parqués (règle hybride) relèvent du nettoyage automatique
// quotidien (algo 23). Une étape en échec n'empêche pas les suivantes.
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const logger = require('../utils/logger')
const { estIncompatibiliteSchema, ErreurBase } = require('../utils/db')
const { renouvelerAbonnements } = require('../utils/forfaits')

const purgerSessionsExpirees = async (maintenant = new Date()) => {
  const { data, error } = await supabase
    .from('session')
    .delete()
    .lt('expires_at', maintenant.toISOString())
    .select('refresh_token_hash')
  if (error) {
    if (estIncompatibiliteSchema(error)) return 0 // table optionnelle absente
    throw new ErreurBase('purge des sessions expirées', error)
  }
  return Array.isArray(data) ? data.length : 0
}

const purgerCoffresExpires = async (maintenant = new Date()) => {
  const { data, error } = await supabase
    .from('local_vault')
    .delete()
    .lt('expires_at', maintenant.toISOString())
    .select('vault_id')
  if (error) {
    if (estIncompatibiliteSchema(error)) return 0
    throw new ErreurBase('purge des coffres hors connexion', error)
  }
  return Array.isArray(data) ? data.length : 0
}

// Exécute toutes les étapes ; retourne le rapport (null pour une étape en échec).
const executerMaintenance = async ({ maintenant = new Date() } = {}) => {
  const etapes = [
    ['sessionsPurgees', () => purgerSessionsExpirees(maintenant)],
    ['abonnements', () => renouvelerAbonnements(maintenant)],
    ['coffresPurges', () => purgerCoffresExpires(maintenant)]
  ]
  const rapport = {}
  for (const [nom, etape] of etapes) {
    try {
      rapport[nom] = await etape()
    } catch (erreur) {
      rapport[nom] = null
      logger.error(`Maintenance : étape « ${nom} » en échec`, erreur)
    }
  }
  logger.info('Maintenance terminée', rapport)
  return rapport
}

module.exports = {
  purgerSessionsExpirees,
  purgerCoffresExpires,
  executerMaintenance
}
