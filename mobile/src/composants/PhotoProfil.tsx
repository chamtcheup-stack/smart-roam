import { useMutation, useQueryClient } from '@tanstack/react-query'
import * as ImagePicker from 'expo-image-picker'
import { useState } from 'react'
import { View } from 'react-native'
import { messageErreur } from '../api/client'
import { api, urlMedia } from '../api/services'
import { useSession } from '../session/SessionContext'
import { Avatar, Bouton, Message, Rangee } from '../ui/composants'
import { espace } from '../ui/theme'

// Taille maximale acceptée par le serveur (2 Mo) ; base64 : 4 caractères pour 3 octets.
const TAILLE_MAX_OCTETS = 2 * 1024 * 1024
const tailleBase64 = (base64: string) => Math.floor((base64.length * 3) / 4)

// Photo de profil : choisie dans la galerie (recadrée en carré, compressée),
// envoyée au serveur, affichée à la place des initiales.
export function PhotoProfil () {
  const { utilisateur, mettreAJourUtilisateur } = useSession()
  const client = useQueryClient()
  const [erreurLocale, setErreurLocale] = useState<string | null>(null)
  const userId = utilisateur?.user_id || ''

  const appliquer = async (avatarUrl: string | null) => {
    await mettreAJourUtilisateur({ avatar_url: avatarUrl })
    void client.invalidateQueries({ queryKey: ['profil', userId] })
  }
  const envoi = useMutation({
    mutationFn: (image: string) => api.changerPhoto(userId, image),
    onSuccess: (reponse) => appliquer(reponse.avatarUrl)
  })
  const retrait = useMutation({
    mutationFn: () => api.retirerPhoto(userId),
    onSuccess: () => appliquer(null)
  })

  const choisir = async () => {
    setErreurLocale(null)
    envoi.reset()
    const resultat = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.6, base64: true })
    if (resultat.canceled || !resultat.assets[0]) return
    const photo = resultat.assets[0]
    // Sur le web, l'image peut n'être fournie que sous forme d'URL data:.
    const image = photo.base64 || (photo.uri.startsWith('data:') ? photo.uri : null)
    if (!image) {
      setErreurLocale('Photo illisible : choisissez une autre image.')
      return
    }
    if (tailleBase64(image.replace(/^data:[^,]*,/, '')) > TAILLE_MAX_OCTETS) {
      setErreurLocale('Photo trop lourde (2 Mo au plus) : choisissez une image plus légère.')
      return
    }
    envoi.mutate(image)
  }

  if (!utilisateur) return null
  const photo = urlMedia(utilisateur.avatar_url)
  const erreur = erreurLocale || (envoi.error ? messageErreur(envoi.error) : null) || (retrait.error ? messageErreur(retrait.error) : null)
  return (
    <View style={{ alignItems: 'center', gap: espace.s }}>
      <Avatar nom={utilisateur.display_name || 'Smart Roam'} uri={photo} tailleCercle={88} />
      <Rangee>
        <Bouton compact variante='secondaire' icone='camera-outline' titre={photo ? 'Changer la photo' : 'Ajouter une photo'} chargement={envoi.isPending} surAppui={() => { void choisir() }} />
        {photo ? <Bouton compact variante='discret' titre='Retirer' chargement={retrait.isPending} surAppui={() => retrait.mutate()} /> : null}
      </Rangee>
      <Message texte={erreur} ton='danger' />
    </View>
  )
}
