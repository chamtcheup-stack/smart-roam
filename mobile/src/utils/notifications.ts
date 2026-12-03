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

export const presentationNotification = (type: string): { categorie: string; ton: Ton } =>
  PRESENTATION[type as TypeNotification] ?? { categorie: 'Information', ton: 'neutre' }

// Nombre de notifications non lues, abrégé pour un badge.
export const libelleNonLues = (nombre: number): string => (nombre > 99 ? '99+' : String(nombre))
