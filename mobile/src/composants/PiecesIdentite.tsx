import { View } from 'react-native'
import { usePays } from '../api/requetes'
import { Texte } from '../ui/composants'
import { espace } from '../ui/theme'
import { nomPays } from '../utils/format'

// Pièces d'identité demandées dans un pays (country.kyc_requirements), ou la
// liste générique tant que le pays n'a pas renseigné les siennes.
export function PiecesIdentite ({ pays }: { pays: string | null | undefined }) {
  const referentiel = usePays()
  const fiche = referentiel.data?.pays.find((p) => p.code === pays)
  if (!fiche) return null
  return (
    <View style={{ gap: espace.xs }}>
      <Texte petit gras>Pièces demandées · {nomPays(fiche.code)}{fiche.regulateur ? ` (${fiche.regulateur})` : ''}</Texte>
      {fiche.piecesKyc.map((piece) => <Texte key={piece} petit secondaire>• {piece}</Texte>)}
      {fiche.remarquesKyc ? <Texte petit secondaire>{fiche.remarquesKyc}</Texte> : null}
      {fiche.piecesKycParDefaut ? <Texte petit secondaire>Liste générique : le support précisera les pièces exigées dans ce pays.</Texte> : null}
    </View>
  )
}
