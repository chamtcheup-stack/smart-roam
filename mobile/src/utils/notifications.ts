import type { TypeNotification } from '../api/types'
import type { Ton } from '../ui/theme'

// Catégorie affichée et couleur de chaque type de notification.
const PRESENTATION: Record<TypeNotification, { categorie: string; ton: Ton }> = {
  ARRIVAL: { categorie: 'Arrivée', ton: 'succes' },
  RETURN: { categorie: 'Retour', ton: 'info' },
  FRAUD: { categorie: 'Sécurité', ton: 'danger' },
  NUMBER_SUSPENDED: { categorie: 'Numéro suspendu', ton: 'danger' },
  NUMBER_RESTORED: { categorie: 'Numéro réactivé', ton: 'succes' },
  PLAN: { categorie: 'Forfait', ton: 'primaire' },
  PLAN_RENEWAL: { categorie: 'Renouvellement', ton: 'primaire' },
  PAYMENT: { categorie: 'Paiement', ton: 'neutre' },
  RESIDENCE: { categorie: 'Installation', ton: 'info' },
  KYC: { categorie: 'Identité', ton: 'info' },
  SECURITY: { categorie: 'Sécurité', ton: 'alerte' }
}

// Motifs précisés par le serveur dans donnees.motif (règle hybride des numéros, algo 23).
const PRESENTATION_MOTIF: Record<string, { categorie: string; ton: Ton }> = {
  NUMERO_A_LIBERER: { categorie: 'Numéro en veille', ton: 'alerte' },
  NUMERO_LIBERE: { categorie: 'Numéro libéré', ton: 'alerte' }
}

export const presentationNotification = (type: string, donnees?: Record<string, unknown> | null): { categorie: string; ton: Ton } => {
  const motif = donnees && typeof donnees.motif === 'string' ? PRESENTATION_MOTIF[donnees.motif] : undefined
  return motif ?? PRESENTATION[type as TypeNotification] ?? { categorie: 'Information', ton: 'neutre' }
}

// Nombre de notifications non lues, abrégé pour un badge.
export const libelleNonLues = (nombre: number): string => (nombre > 99 ? '99+' : String(nombre))
