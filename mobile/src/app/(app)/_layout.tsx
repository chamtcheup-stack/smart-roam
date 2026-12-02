import { Ionicons } from '@expo/vector-icons'
import { Redirect } from 'expo-router'
import { Tabs } from 'expo-router/js-tabs'
import { ActivityIndicator, View, type ColorValue } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useSession } from '../../session/SessionContext'
import type { NomIcone } from '../../ui/composants'
import { useTheme } from '../../ui/theme'

// Onglet actif : pictogramme plein, en orange. Le libellé reste noir (blanc en
// mode sombre) : un petit texte orange sur fond blanc ne serait pas lisible.
const icone = (nom: NomIcone, orange: string) => function IconeOnglet ({ focused, color, size }: { focused: boolean; color: ColorValue; size: number }) {
  const plein = nom.replace(/-outline$/, '') as NomIcone
  return <Ionicons name={focused ? plein : nom} color={focused ? orange : typeof color === 'string' ? color : undefined} size={size} />
}

export default function MiseEnPageApplication () {
  const { pret, session, mode, estAdmin } = useSession()
  const { couleurs } = useTheme()
  const marges = useSafeAreaInsets()

  if (!pret) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: couleurs.fond }}>
        <ActivityIndicator color={couleurs.primaire} size='large' />
      </View>
    )
  }
  if (!session) return <Redirect href='/bienvenue' />

  // Voyageur : voyages, numéros, argent. Support (ADMIN) : exploitation.
  const voyageur = !estAdmin
  const onglet = (nom: NomIcone) => icone(nom, couleurs.primaire)
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: couleurs.texte,
        tabBarInactiveTintColor: couleurs.texteSecondaire,
        // Hauteur explicite : icône + libellé lisibles, au-dessus de la barre d'accueil (iPhone).
        tabBarStyle: {
          backgroundColor: couleurs.fond,
          borderTopColor: couleurs.bordure,
          height: 70 + marges.bottom,
          paddingTop: 6,
          paddingBottom: Math.max(marges.bottom, 8)
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        sceneStyle: { backgroundColor: couleurs.fond }
      }}
    >
      <Tabs.Screen name='index' options={{ title: 'Accueil', tabBarIcon: onglet('home-outline') }} />
      <Tabs.Screen name='voyages' options={{ title: 'Voyages', href: voyageur ? undefined : null, tabBarIcon: onglet('airplane-outline') }} />
      <Tabs.Screen name='numeros' options={{ title: 'Numéros', href: voyageur ? undefined : null, tabBarIcon: onglet('call-outline') }} />
      <Tabs.Screen name='argent' options={{ title: 'Argent', href: voyageur ? undefined : null, tabBarIcon: onglet('wallet-outline') }} />
      <Tabs.Screen name='support' options={{ title: 'Support', href: estAdmin ? undefined : null, tabBarIcon: onglet('shield-checkmark-outline') }} />
      {/* Route toujours définie (lien direct /demo valable pendant la vérification
          du serveur) ; seul le bouton d'onglet est masqué hors mode démo. */}
      <Tabs.Screen name='demo' options={{ title: 'Démo', tabBarItemStyle: mode === 'demo' ? undefined : { display: 'none' }, tabBarIcon: onglet('flask-outline') }} />
      <Tabs.Screen name='profil' options={{ title: 'Profil', tabBarIcon: onglet('person-circle-outline') }} />
    </Tabs>
  )
}
