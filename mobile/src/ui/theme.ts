import { useColorScheme } from 'react-native'

// Couleurs Smart Roam : blanc et orange en mode clair, noir et orange en mode
// sombre (selon le réglage du téléphone).
// - L'orange colore les fonds d'action (boutons, choix actifs), les
//   pictogrammes et les bordures d'accent. Sur l'orange, le texte est NOIR
//   (contraste 8,6:1) : le blanc sur orange (2,4:1) n'est pas lisible.
// - Pas de petit texte orange sur fond blanc (2,9:1) : le texte reste noir.
// - Vert, rouge et ambre sont réservés aux états (vérifié, suspendu, alerte).
const ORANGE = '#FF7900'

const clair = {
  primaire: ORANGE,
  surPrimaire: '#000000',
  fond: '#FFFFFF',
  surface: '#FFFFFF',
  surfaceAccent: '#FFF1E6',
  texte: '#000000',
  texteSecondaire: '#595959',
  bordure: '#DDDDDD',
  succes: '#1E7B1E',
  fondSucces: '#E5F5E5',
  alerte: '#8A6100',
  fondAlerte: '#FFF4D6',
  danger: '#C2350F',
  fondDanger: '#FDE8E3',
  fondInfo: '#FFF1E6',
  neutre: '#595959',
  fondNeutre: '#EDEDED',
  ombre: '#000000'
}

export type Couleurs = typeof clair

const sombre: Couleurs = {
  primaire: ORANGE,
  surPrimaire: '#000000',
  fond: '#000000',
  surface: '#141414',
  surfaceAccent: '#261400',
  texte: '#F2F2F2',
  texteSecondaire: '#B3B3B3',
  bordure: '#333333',
  succes: '#6FD36F',
  fondSucces: '#132B13',
  alerte: '#F2C94C',
  fondAlerte: '#2E2508',
  danger: '#FF8A70',
  fondDanger: '#33150D',
  fondInfo: '#3A2000',
  neutre: '#B3B3B3',
  fondNeutre: '#262626',
  ombre: '#000000'
}

export const espace = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const
export const rayon = { s: 8, m: 12, l: 16, plein: 999 } as const
export const taille = { petite: 13, normale: 15, moyenne: 17, grande: 22, titre: 28 } as const

export type Ton = 'succes' | 'alerte' | 'danger' | 'info' | 'neutre' | 'primaire'

export const useTheme = () => {
  const schema = useColorScheme()
  const couleurs = schema === 'dark' ? sombre : clair
  // icone : couleur du pictogramme des messages (celle du texte, sauf l'information : orange).
  const tons: Record<Ton, { texte: string; fond: string; icone: string }> = {
    succes: { texte: couleurs.succes, fond: couleurs.fondSucces, icone: couleurs.succes },
    alerte: { texte: couleurs.alerte, fond: couleurs.fondAlerte, icone: couleurs.alerte },
    danger: { texte: couleurs.danger, fond: couleurs.fondDanger, icone: couleurs.danger },
    info: { texte: couleurs.texte, fond: couleurs.fondInfo, icone: couleurs.primaire },
    neutre: { texte: couleurs.neutre, fond: couleurs.fondNeutre, icone: couleurs.neutre },
    primaire: { texte: couleurs.surPrimaire, fond: couleurs.primaire, icone: couleurs.surPrimaire }
  }
  return { couleurs, tons, sombre: schema === 'dark' }
}
