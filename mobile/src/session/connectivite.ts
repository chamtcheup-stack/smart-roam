import NetInfo from '@react-native-community/netinfo'
import { focusManager, onlineManager } from '@tanstack/react-query'
import { AppState, Platform } from 'react-native'

// Sur téléphone, React Query ne voit ni la perte de réseau ni le retour au
// premier plan : on les lui signale. Hors connexion, les requêtes sont mises en
// pause puis relancées au retour du réseau ; les données sont rafraîchies quand
// l'application redevient active. Le navigateur gère déjà ces évènements.
let installee = false

export const installerConnectivite = () => {
  if (installee || Platform.OS === 'web') return
  installee = true
  onlineManager.setEventListener((setOnline) => NetInfo.addEventListener((etat) => {
    setOnline(etat.isConnected !== false) // null = inconnu : considéré connecté
  }))
  focusManager.setEventListener((setFocused) => {
    const abonnement = AppState.addEventListener('change', (statut) => setFocused(statut === 'active'))
    return () => abonnement.remove()
  })
}
