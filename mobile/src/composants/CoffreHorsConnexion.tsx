import { useNetInfo } from '@react-native-community/netinfo'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { messageErreur } from '../api/client'
import { api } from '../api/services'
import type { ContenuCoffre, Declaration } from '../api/types'
import { stockage } from '../session/stockage'
import { Badge, Bouton, Ligne, Message, Texte } from '../ui/composants'
import { formaterDate, formaterTelephone } from '../utils/format'

// Coffre hors connexion : avant le départ, le numéro local, l'eSIM et le nom
// affiché sont copiés dans le stockage sécurisé du téléphone. À l'arrivée,
// même sans réseau, l'application les affiche.
const cleCoffre = (userId: string, pays: string) => `smartroam.coffre.${userId}.${pays}`

export const lireCoffre = async (userId: string, pays: string): Promise<ContenuCoffre | null> => {
  const texte = await stockage.lire(cleCoffre(userId, pays))
  if (!texte) return null
  try {
    const contenu = JSON.parse(texte) as ContenuCoffre
    if (Date.parse(contenu.expireLe) < Date.now()) {
      await stockage.supprimer(cleCoffre(userId, pays))
      return null
    }
    return contenu
  } catch {
    return null
  }
}

export function CoffreHorsConnexion ({ userId, voyage }: { userId: string; voyage: Declaration }) {
  const client = useQueryClient()
  const { isConnected } = useNetInfo()
  const pays = voyage.destination_country
  // Lecture locale : fonctionne aussi sans réseau.
  const coffre = useQuery({ queryKey: ['coffre', userId, pays], queryFn: () => lireCoffre(userId, pays), networkMode: 'always', staleTime: Infinity })
  const preparation = useMutation({
    mutationFn: () => api.preparerCoffre(voyage.declaration_id),
    onSuccess: async (reponse) => {
      await stockage.ecrire(cleCoffre(userId, pays), JSON.stringify(reponse.contenu))
      await client.invalidateQueries({ queryKey: ['coffre', userId, pays] })
      void client.invalidateQueries({ queryKey: ['declarations', userId] })
    }
  })
  const contenu = coffre.data
  const horsLigne = isConnected === false

  return (
    <>
      {contenu
        ? <Ligne libelle='Hors connexion' valeur={<Badge texte={`Prêt jusqu’au ${formaterDate(contenu.expireLe)}`} ton='succes' />} />
        : <Texte petit secondaire>Préparez le mode hors connexion avant de partir : votre numéro local restera affiché même sans réseau à l’arrivée.</Texte>}
      {contenu && horsLigne
        ? (
          <>
            {contenu.numero ? <Ligne libelle='Numéro local' valeur={formaterTelephone(contenu.numero.didNumber)} /> : null}
            {contenu.esim
              ? <Ligne libelle='eSIM' valeur={contenu.esim.personnelle ? `Personnelle${contenu.esim.fournisseur ? ` (${contenu.esim.fournisseur})` : ''}` : `ICCID ${contenu.esim.iccid || '—'}`} />
              : null}
            {contenu.nomAffiche ? <Ligne libelle='Nom affiché' valeur={contenu.nomAffiche} /> : null}
          </>
          )
        : null}
      <Message texte={preparation.error ? messageErreur(preparation.error) : null} ton='danger' />
      {!horsLigne
        ? <Bouton compact variante='secondaire' icone='cloud-download-outline' titre={contenu ? 'Mettre à jour le mode hors connexion' : 'Préparer le mode hors connexion'} chargement={preparation.isPending} surAppui={() => preparation.mutate()} />
        : null}
    </>
  )
}
