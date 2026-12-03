import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Redirect } from 'expo-router'
import { View } from 'react-native'
import { messageErreur } from '../api/client'
import { useNotifications } from '../api/requetes'
import { api } from '../api/services'
import type { Notification } from '../api/types'
import { useSession } from '../session/SessionContext'
import { Badge, Bouton, Carte, Chargement, Ecran, EtatVide, Message, Rangee, Texte } from '../ui/composants'
import { espace } from '../ui/theme'
import { formaterDateHeure } from '../utils/format'
import { presentationNotification } from '../utils/notifications'

// Centre de notifications : arrivée, retour, paiements, sécurité, identité…
export default function CentreNotifications () {
  const { session, utilisateur } = useSession()
  const notifications = useNotifications()
  const client = useQueryClient()
  const userId = utilisateur?.user_id || ''
  const lecture = useMutation({
    mutationFn: (ids?: string[]) => api.marquerNotificationsLues(userId, ids),
    onSuccess: () => client.invalidateQueries({ queryKey: ['notifications', userId] })
  })

  if (!session) return <Redirect href='/bienvenue' />
  const liste = notifications.data?.notifications || []
  const nonLues = notifications.data?.nonLues ?? 0

  return (
    <Ecran enTeteNavigation surActualiser={() => { void notifications.refetch() }} actualisation={notifications.isRefetching}>
      {notifications.isPending ? <Chargement /> : null}
      <Message texte={notifications.error ? messageErreur(notifications.error) : null} ton='danger' />
      {nonLues > 0
        ? <Bouton compact variante='secondaire' icone='checkmark-done-outline' titre={`Tout marquer comme lu (${nonLues})`} chargement={lecture.isPending && !lecture.variables} surAppui={() => lecture.mutate(undefined)} />
        : null}
      {notifications.isSuccess && liste.length === 0 ? <EtatVide icone='notifications-off-outline' texte='Aucune notification pour le moment.' /> : null}
      {liste.map((notification) => (
        <LigneNotification key={notification.id} notification={notification} surLecture={() => lecture.mutate([notification.id])} />
      ))}
      <Message texte={lecture.error ? messageErreur(lecture.error) : null} ton='danger' />
    </Ecran>
  )
}

function LigneNotification ({ notification, surLecture }: { notification: Notification; surLecture: () => void }) {
  const { categorie, ton } = presentationNotification(notification.type, notification.donnees as Record<string, unknown> | null)
  return (
    <Carte accent={!notification.lue}>
      <Rangee>
        <Badge texte={categorie} ton={ton} />
        {!notification.lue ? <Badge texte='Nouveau' ton='primaire' /> : null}
      </Rangee>
      <View style={{ gap: espace.xs }}>
        <Texte gras>{notification.titre}</Texte>
        <Texte secondaire>{notification.message}</Texte>
        <Texte petit secondaire>{formaterDateHeure(notification.creeLe)}</Texte>
      </View>
      {!notification.lue ? <Bouton compact variante='discret' titre='Marquer comme lu' surAppui={surLecture} /> : null}
    </Carte>
  )
}
