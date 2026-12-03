'use strict'

const supabase = require('../supabase')
const v = require('../utils/validation')
const { requeteInvalide, introuvable } = require('../utils/http')
const { donnees } = require('../utils/db')
const { auditerRequete } = require('../utils/audit')

// Pièces d'identité demandées quand le pays n'a pas encore renseigné les
// siennes (country.kyc_requirements vide) : liste générique, signalée comme
// telle (piecesKycParDefaut), à préciser par le support pour chaque pays.
const PIECES_KYC_PAR_DEFAUT = Object.freeze([
  'Pièce d\'identité en cours de validité (passeport ou carte nationale d\'identité)',
  'Photo du visage (selfie) prise dans l\'application'
])

// country.kyc_requirements : { documents: [texte…], remarques?, misAJourLe? }.
const exigencesKYC = (pays) => {
  const exigences = pays.kyc_requirements && typeof pays.kyc_requirements === 'object' ? pays.kyc_requirements : {}
  const documents = Array.isArray(exigences.documents) ? exigences.documents.filter((doc) => typeof doc === 'string' && doc.trim()) : []
  return {
    piecesKyc: documents.length > 0 ? documents : [...PIECES_KYC_PAR_DEFAUT],
    piecesKycParDefaut: documents.length === 0,
    remarquesKyc: typeof exigences.remarques === 'string' && exigences.remarques.trim() ? exigences.remarques : null
  }
}

const paysPublic = (pays) => ({
  code: pays.country_iso,
  nom: pays.name_fr || pays.country_iso,
  numerosDisponibles: pays.did_enabled === true,
  zoneRoaming: pays.roaming_zone || null,
  devise: pays.currency_iso ? String(pays.currency_iso).trim() : null,
  esimDisponible: pays.esim_enabled === true,
  regulateur: pays.regulator_name || null,
  ...exigencesKYC(pays)
})

// ════════════════════════════════════════════
// GET /api/pays   (public)
// Pays référencés : choix du pays de résidence à l'inscription et
// destinations où un numéro local est disponible (numerosDisponibles), avec
// leur monnaie, la disponibilité d'une eSIM locale et les pièces d'identité
// demandées (piecesKyc).
// ════════════════════════════════════════════
const listerPays = async (req, res) => {
  const lignes = donnees(
    await supabase.from('country').select('*').order('name_fr', { ascending: true }),
    'lecture des pays'
  ) || []

  // Liste quasi statique : mise en cache côté client pendant 5 minutes.
  res.set('Cache-Control', 'public, max-age=300')
  return res.status(200).json({ pays: lignes.map(paysPublic), total: lignes.length })
}

// ════════════════════════════════════════════
// PUT /api/pays/:code/kyc   (ADMIN / SERVICE)
// { documents: [texte…], remarques? } : pièces exigées par le régulateur du pays.
// ════════════════════════════════════════════
const modifierExigencesKYC = async (req, res) => {
  const code = v.paysISO(req.params.code, 'code')
  const { documents } = req.body
  if (!Array.isArray(documents) || documents.length === 0 || documents.length > 10) {
    throw requeteInvalide('documents : liste de 1 à 10 pièces demandées', { champ: 'documents' })
  }
  const pieces = documents.map((doc, index) => v.chaine(doc, `documents[${index}]`, { min: 3, max: 160 }).replace(/\s+/g, ' '))
  const remarques = v.chaine(req.body.remarques, 'remarques', { optionnel: true, max: 500 }) || null

  const lignes = donnees(
    await supabase.from('country').update({
      kyc_requirements: { documents: pieces, ...(remarques ? { remarques } : {}), misAJourLe: new Date().toISOString() }
    }).eq('country_iso', code).select(),
    'mise à jour des pièces d\'identité du pays'
  ) || []
  if (lignes.length === 0) throw introuvable(`Pays introuvable : ${code}`)

  void auditerRequete(req, { entite: 'COUNTRY', action: `KYC_EXIGENCES_${code}` })
  return res.status(200).json({ message: 'Pièces d\'identité du pays mises à jour', pays: paysPublic(lignes[0]) })
}

module.exports = { listerPays, modifierExigencesKYC, exigencesKYC, PIECES_KYC_PAR_DEFAUT }
