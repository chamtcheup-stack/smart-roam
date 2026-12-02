import { Ionicons } from '@expo/vector-icons'
import { useNetInfo } from '@react-native-community/netinfo'
import { Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { espace, taille, useTheme } from '../ui/theme'

// Bandeau affiché au-dessus de tous les écrans quand le téléphone n'a plus de
// réseau (isConnected === false ; null = état encore inconnu, rien n'est affiché).
export function BandeauHorsLigne () {
  const { couleurs } = useTheme()
  const marges = useSafeAreaInsets()
  const { isConnected } = useNetInfo()
  if (isConnected !== false) return null
  return (
    <View
      accessibilityRole='alert'
      accessibilityLiveRegion='polite'
      pointerEvents='none'
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        paddingTop: marges.top + espace.xs,
        paddingBottom: espace.s,
        paddingHorizontal: espace.l,
        backgroundColor: couleurs.texte,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: espace.s
      }}
    >
      <Ionicons name='cloud-offline-outline' size={16} color={couleurs.fond} />
      <Text style={{ color: couleurs.fond, fontSize: taille.petite, fontWeight: '600' }}>
        Hors connexion : les informations affichées peuvent ne pas être à jour
      </Text>
    </View>
  )
}
