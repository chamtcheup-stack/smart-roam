'use strict'

// ════════════════════════════════════════════════════════════
// Résidence du client :
//   - users.residence_status : RESIDENT (vit dans son pays de résidence),
//     EXPAT_PERMANENT, STUDENT_ABROAD ou DIGITAL_NOMAD ;
//   - users.current_residence_country : pays où il vit actuellement ;
//   - residence_declaration : chaque installation hors du pays de résidence,
//     avec son type (TEMPORARY, LONG_TERM, PERMANENT, STUDENT), la
//     vérification d'identité locale (kyc_local_status) et le transfert de
//     la facturation et d'Orange Money vers la filiale du pays d'accueil,
//     suivis par le support.
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const { estTableAbsente, ErreurBase } = require('./db')

const STATUTS_RESIDENCE = Object.freeze(['RESIDENT', 'EXPAT_PERMANENT', 'STUDENT_ABROAD', 'DIGITAL_NOMAD'])
const TYPES_RESIDENCE = Object.freeze(['TEMPORARY', 'LONG_TERM', 'PERMANENT', 'STUDENT'])
const STATUTS_KYC_LOCAL = Object.freeze(['NOT_STARTED', 'IN_PROGRESS', 'VERIFIED', 'REJECTED'])

// Type de résidence déduit de la situation déclarée (choix par défaut, modifiable).
const TYPE_PAR_STATUT = Object.freeze({ EXPAT_PERMANENT: 'PERMANENT', STUDENT_ABROAD: 'STUDENT', DIGITAL_NOMAD: 'TEMPORARY' })

// Enregistre une installation hors du pays de résidence. Table absente : null.
const declarerResidence = async (userId, { origine, destination, statut, type = null }) => {
  const { data, error } = await supabase.from('residence_declaration').insert([{
    user_id: userId,
    origin_country: origine,
    destination_country: destination,
    residence_type: type || TYPE_PAR_STATUT[statut] || 'TEMPORARY'
  }]).select().single()
  if (error) {
    if (estTableAbsente(error)) return null
    throw new ErreurBase('déclaration de résidence', error)
  }
  return data
}

// Déclarations du client, la plus récente d'abord ([] si la table est absente).
const lireDeclarationsResidence = async (userId) => {
  const { data, error } = await supabase
    .from('residence_declaration')
    .select('*')
    .eq('user_id', userId)
    .order('declared_at', { ascending: false })
  if (error) {
    if (estTableAbsente(error)) return []
    throw new ErreurBase('lecture des déclarations de résidence', error)
  }
  return data || []
}

module.exports = {
  STATUTS_RESIDENCE,
  TYPES_RESIDENCE,
  STATUTS_KYC_LOCAL,
  TYPE_PAR_STATUT,
  declarerResidence,
  lireDeclarationsResidence
}
