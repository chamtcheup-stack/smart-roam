import type { StatutResidence } from '../api/services'
import type { Abonnement, Forfait } from '../api/types'
import type { Ton } from '../ui/theme'
import { formaterDate, formaterMontant } from './format'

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

// Statuts de résidence admis par la base (users.residence_status).
export const STATUTS_RESIDENCE: { valeur: StatutResidence; texte: string; aide: string }[] = [
  { valeur: 'RESIDENT', texte: 'Résident', aide: 'Vous vivez dans votre pays de résidence.' },
  { valeur: 'EXPAT_PERMANENT', texte: 'Expatrié', aide: 'Vous vivez durablement dans un autre pays.' },
  { valeur: 'STUDENT_ABROAD', texte: 'Étudiant à l’étranger', aide: 'Vous faites vos études dans un autre pays.' },
  { valeur: 'DIGITAL_NOMAD', texte: 'Nomade numérique', aide: 'Vous travaillez en changeant souvent de pays.' }
]

export const libelleStatutResidence = (statut: string | null | undefined): string =>
  STATUTS_RESIDENCE.find((option) => option.valeur === statut)?.texte ?? '—'

// ── Forfaits (table subscription_plan) ─────────────────────
export const prixForfait = ({ prix, facturation }: Pick<Forfait, 'prix' | 'facturation'>): string => {
  if (prix <= 0) return 'Gratuit'
  const montant = formaterMontant(prix, 'XAF')
  if (facturation === 'MONTHLY') return `${montant} par mois`
  if (facturation === 'PER_TRIP') return `${montant} par voyage`
  return montant
}

export const atoutsForfait = ({ numerosMax, esimIncluse }: Pick<Forfait, 'numerosMax' | 'esimIncluse'>): string[] => [
  numerosMax > 1 ? `Jusqu’à ${numerosMax} numéros locaux` : '1 numéro local',
  ...(esimIncluse ? ['eSIM incluse'] : [])
]

// Forfait proposé par défaut : le gratuit, sinon le moins cher (liste triée par le serveur).
export const forfaitParDefaut = (forfaits: Forfait[]): Forfait | null =>
  forfaits.find((forfait) => forfait.facturation === 'FREE') ?? forfaits[0] ?? null

// Échéance d'un abonnement : période en cours et renouvellement.
export const echeanceAbonnement = (abonnement: Abonnement | null | undefined): string | null => {
  if (!abonnement || !abonnement.current_period_end) return null
  const date = formaterDate(abonnement.current_period_end)
  return abonnement.auto_renew ? `Renouvelé le ${date}` : `Prend fin le ${date}`
}

// ── Installations à l'étranger (residence_declaration) ─────
export const TYPES_RESIDENCE: Record<string, string> = {
  TEMPORARY: 'Séjour temporaire',
  LONG_TERM: 'Long séjour',
  PERMANENT: 'Installation durable',
  STUDENT: 'Études'
}

type Libelle = { texte: string; ton: Ton }
export const statutKYCLocal = (statut: string): Libelle => ({
  NOT_STARTED: { texte: 'Vérification locale à faire', ton: 'neutre' },
  IN_PROGRESS: { texte: 'Vérification locale en cours', ton: 'info' },
  VERIFIED: { texte: 'Identité vérifiée sur place', ton: 'succes' },
  REJECTED: { texte: 'Vérification locale refusée', ton: 'danger' }
} as Record<string, Libelle>)[statut] || { texte: statut, ton: 'neutre' }
