import type { StatutResidence } from '../api/services'

// Nom affiché, mêmes règles que le serveur (usersController) : 2 à 60
// caractères, lettres de tout alphabet, espaces, apostrophes, points et
// tirets. Chiffres et symboles écartés dès la saisie ; le serveur tranche le reste.
const CARACTERES_INTERDITS = /[0-9!"#$%&()*+,/:;<=>?@[\\\]^_`{|}~]/
const DEBUT_INVALIDE = /^['’ .-]/

export const normaliserNom = (saisie: string): string => saisie.trim().replace(/\s+/g, ' ')

// Message d'erreur du nom, ou null s'il est acceptable.
export const verifierNom = (saisie: string): string | null => {
  const nom = normaliserNom(saisie)
  if (nom.length < 2) return 'Au moins 2 lettres'
  if (nom.length > 60) return '60 caractères au plus'
  if (CARACTERES_INTERDITS.test(nom) || DEBUT_INVALIDE.test(nom)) return 'Lettres, espaces, apostrophes, points et tirets uniquement'
  return null
}

// Statut de résidence (users.residence_status).
export const STATUTS_RESIDENCE: { valeur: StatutResidence; texte: string }[] = [
  { valeur: 'RESIDENT', texte: 'Résident' },
  { valeur: 'NON_RESIDENT', texte: 'Non-résident' }
]

export const libelleStatutResidence = (statut: string | null | undefined): string =>
  STATUTS_RESIDENCE.find((option) => option.valeur === statut)?.texte ?? '—'
