import Constants from 'expo-constants'
import { isRunningInExpoGo } from 'expo'
import { router } from 'expo-router'
import { useEffect } from 'react'
import { Platform } from 'react-native'
import { api } from '../api/services'

// Notifications push (service Expo, gratuit) : le téléphone obtient un jeton
// et l'envoie au serveur (device.push_token). Non disponibles :
//   - dans Expo Go sur Android depuis le SDK 53, et sur le web ;
//   - sans projet EAS (projectId), requis par le service Expo ;
//   - sur un simulateur.
// Le centre de notifications de l'application fonctionne dans tous les cas.
// expo-notifications est chargé à la demande : jamais importé dans Expo Go.

export type EtatPush = 'actif' | 'indisponible' | 'refuse'

const identifiantProjet = (): string | undefined =>
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId

export const pushPossible = (): boolean => Platform.OS !== 'web' && !isRunningInExpoGo() && Boolean(identifiantProjet())

export const activerPush = async (userId: string): Promise<EtatPush> => {
  if (!pushPossible()) return 'indisponible'
  const [Notifications, Device] = await Promise.all([import('expo-notifications'), import('expo-device')])
  if (!Device.isDevice) return 'indisponible'

  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false })
  })
  // Android : un canal doit exister avant de demander le jeton.
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', { name: 'Smart Roam', importance: Notifications.AndroidImportance.DEFAULT })
  }
  let { status } = await Notifications.getPermissionsAsync()
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status
  if (status !== 'granted') return 'refuse'

  const jeton = (await Notifications.getExpoPushTokenAsync({ projectId: identifiantProjet() })).data
  await api.enregistrerJetonPush(userId, jeton)
  return 'actif'
}

// Après la connexion : jeton push enregistré ; un appui sur une notification
// ouvre le centre de notifications.
export const useNotificationsPush = (userId: string | null) => {
  useEffect(() => {
    if (!userId || !pushPossible()) return
    let actif = true
    let abonnement: { remove: () => void } | null = null
    void (async () => {
      try {
        await activerPush(userId)
        const Notifications = await import('expo-notifications')
        if (actif) abonnement = Notifications.addNotificationResponseReceivedListener(() => router.push('/notifications'))
      } catch {
        // Push indisponible (réseau, autorisation) : le centre de notifications suffit.
      }
    })()
    return () => {
      actif = false
      abonnement?.remove()
    }
  }, [userId])
}
