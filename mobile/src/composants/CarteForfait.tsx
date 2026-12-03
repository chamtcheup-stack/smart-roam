import { Ionicons } from '@expo/vector-icons'
import { Pressable, View } from 'react-native'
import type { Forfait } from '../api/types'
import { Badge, Texte } from '../ui/composants'
import { espace, rayon, useTheme } from '../ui/theme'
import { atoutsForfait, prixForfait } from '../utils/profil'

// Forfait proposé (inscription, changement de forfait) : nom, prix, atouts ;
// bordure orange et coche une fois choisi.
export function CarteForfait ({ forfait, choisi, actuel = false, surChoix }: {
  forfait: Forfait
  choisi: boolean
  actuel?: boolean
  surChoix: () => void
}) {
  const { couleurs } = useTheme()
  return (
    <Pressable
      role='radio'
      aria-checked={choisi}
      accessibilityLabel={`${forfait.nom}, ${prixForfait(forfait)}${actuel ? ', forfait actuel' : ''}`}
      onPress={surChoix}
      style={{
        flexDirection: 'row',
        gap: espace.m,
        alignItems: 'center',
        padding: espace.m,
        borderRadius: rayon.m,
        borderWidth: choisi ? 2 : 1,
        borderColor: choisi ? couleurs.primaire : couleurs.bordure,
        backgroundColor: choisi ? couleurs.surfaceAccent : couleurs.surface
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: espace.s, flexWrap: 'wrap' }}>
          <Texte gras>{forfait.nom}</Texte>
          {actuel ? <Badge texte='Actuel' ton='info' /> : null}
        </View>
        <Texte>{prixForfait(forfait)}</Texte>
        <Texte petit secondaire>{atoutsForfait(forfait).join(' · ')}</Texte>
      </View>
      <Ionicons name={choisi ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={choisi ? couleurs.primaire : couleurs.texteSecondaire} />
    </Pressable>
  )
}
