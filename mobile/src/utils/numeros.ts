import type { Forfait, NumeroVirtuel } from '../api/types'
import type { Ton } from '../ui/theme'

// Règle hybride de conservation des numéros (algo 23 côté serveur) :
//   - abonné payant (forfait mensuel ou au voyage) ou keep_forever : gardé à vie ;
//   - utilisateur Free : libéré 180 jours après la mise en parking (rappels
//     aux jours 120 et 165), puis 30 jours de quarantaine où il reste
//     récupérable en déclarant un voyage vers ce pays.
export const PARKING_MAX_FREE_JOURS = 180
const MS_PAR_JOUR = 24 * 60 * 60 * 1000
const SEUIL_ALERTE_JOURS = 60

export interface Conservation {
  texte: string
  ton: Ton
}

const dateLongue = (date: Date) => date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

// Ce que deviendra ce numéro, pour le titulaire (null : rien à signaler).
// facturation : celle du forfait du compte (FREE sans forfait).
export const conservationNumero = (
  numero: Pick<NumeroVirtuel, 'status' | 'parked_at' | 'quarantine_until' | 'keep_forever'>,
  facturation: Forfait['facturation'] | null | undefined,
  maintenant: Date = new Date()
): Conservation | null => {
  if (numero.status === 'QUARANTINE') {
    return {
      texte: numero.quarantine_until
        ? `Libéré : vous pouvez encore le récupérer jusqu’au ${dateLongue(new Date(numero.quarantine_until))} en déclarant un voyage vers ce pays.`
        : 'Libéré : déclarez vite un voyage vers ce pays pour le récupérer.',
      ton: 'alerte'
    }
  }
  if (numero.status !== 'PARKED') return null
  if (numero.keep_forever) return { texte: 'Conservé à vie.', ton: 'succes' }
  if (facturation && facturation !== 'FREE') return { texte: 'Conservé à vie grâce à votre forfait.', ton: 'succes' }
  if (!numero.parked_at) return null

  const liberation = new Date(new Date(numero.parked_at).getTime() + PARKING_MAX_FREE_JOURS * MS_PAR_JOUR)
  const joursRestants = Math.ceil((liberation.getTime() - maintenant.getTime()) / MS_PAR_JOUR)
  return {
    texte: `Conservé jusqu’au ${dateLongue(liberation)} avec le forfait gratuit. Pour le garder, déclarez un voyage vers ce pays ou passez à un forfait payant.`,
    ton: joursRestants <= SEUIL_ALERTE_JOURS ? 'alerte' : 'neutre'
  }
}
