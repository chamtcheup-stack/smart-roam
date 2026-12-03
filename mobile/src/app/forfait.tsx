import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Redirect, router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { ErreurApi, messageErreur } from '../api/client'
import { useAbonnement, useForfaits } from '../api/requetes'
import { api } from '../api/services'
import { CarteForfait } from '../composants/CarteForfait'
import { CompteOrangeMoney } from '../composants/CompteOrangeMoney'
import { useSession } from '../session/SessionContext'
import { Bouton, Chargement, Ecran, Message, Texte } from '../ui/composants'
import { espace } from '../ui/theme'

// Changer de forfait : le nouveau forfait ouvre une nouvelle période
// d'abonnement (subscription) et fixe le nombre de numéros locaux.
export default function ChangerForfait () {
  const { session, utilisateur, mettreAJourUtilisateur } = useSession()
  const forfaits = useForfaits()
  const abonnement = useAbonnement()
  const client = useQueryClient()
  const [choisi, setChoisi] = useState<string | null>(null)
  const actuel = abonnement.data?.forfait?.id ?? null
  const selection = choisi ?? actuel
  const changement = useMutation({
    mutationFn: () => api.modifierAbonnement(utilisateur?.user_id || '', { planId: selection || '' }),
    onSuccess: async (resultat) => {
      await mettreAJourUtilisateur({ plan_id: resultat.forfait?.id ?? null })
      await client.invalidateQueries()
      router.back()
    }
  })

  if (!session) return <Redirect href='/bienvenue' />

  return (
    <Ecran enTeteNavigation>
      <Texte secondaire>Le nouveau forfait s’applique tout de suite. Un forfait payant est réglé par Orange Money : au mois (premier mois payé maintenant) ou à chaque voyage déclaré. Paiements simulés : aucun débit réel.</Texte>
      {forfaits.isPending || abonnement.isPending ? <Chargement texte='Chargement des forfaits…' /> : null}
      <Message texte={forfaits.error ? messageErreur(forfaits.error) : null} ton='danger' />
      <View accessibilityRole='radiogroup' style={{ gap: espace.s }}>
        {(forfaits.data || []).map((forfait) => (
          <CarteForfait key={forfait.id} forfait={forfait} choisi={forfait.id === selection} actuel={forfait.id === actuel} surChoix={() => setChoisi(forfait.id)} />
        ))}
      </View>
      <Message texte={changement.error ? messageErreur(changement.error) : null} ton='danger' />
      {changement.error instanceof ErreurApi && changement.error.code === 'ORANGE_MONEY_REQUIS' && !utilisateur?.orange_money_account_id ? <CompteOrangeMoney /> : null}
      <Bouton titre='Choisir ce forfait' icone='checkmark' chargement={changement.isPending} desactive={!selection || selection === actuel} surAppui={() => changement.mutate()} />
    </Ecran>
  )
}
