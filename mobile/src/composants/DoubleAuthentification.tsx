import { useMutation } from '@tanstack/react-query'
import * as Linking from 'expo-linking'
import { useState } from 'react'
import { View } from 'react-native'
import { ErreurApi, messageErreur } from '../api/client'
import { api } from '../api/services'
import type { PreparationMFA } from '../api/types'
import { useSession } from '../session/SessionContext'
import { Badge, Bouton, Carte, ChampCode, EnTeteCarte, Message, Rangee, Texte } from '../ui/composants'
import { espace } from '../ui/theme'
import { grouperCle } from '../utils/saisie'
import { ConfirmationPIN, jetonSensibleValide, oublierJetonSensible } from './ConfirmationPIN'

// Double authentification : en plus du PIN, le code à 6 chiffres d'une
// application d'authentification (Google Authenticator, Microsoft
// Authenticator…) est demandé à chaque connexion.
export function DoubleAuthentification ({ active }: { active: boolean }) {
  const { mettreAJourUtilisateur } = useSession()
  const [preparation, setPreparation] = useState<PreparationMFA | null>(null)
  const [code, setCode] = useState('')
  const [pinVisible, setPinVisible] = useState(false)
  const [lienImpossible, setLienImpossible] = useState(false)

  const demarrage = useMutation({
    mutationFn: api.preparerMFA,
    onSuccess: (reponse) => {
      setPreparation(reponse)
      setCode('')
      setLienImpossible(false)
    }
  })
  const activation = useMutation({
    mutationFn: () => api.activerMFA(code),
    onSuccess: async () => {
      setPreparation(null)
      await mettreAJourUtilisateur({ mfa_active: true })
    },
    onError: () => setCode('')
  })
  const desactivation = useMutation({
    mutationFn: (jeton: string) => api.desactiverMFA(jeton),
    onSuccess: () => mettreAJourUtilisateur({ mfa_active: false }),
    onError: (erreur) => {
      if (erreur instanceof ErreurApi && erreur.code === 'CONFIRMATION_PIN_REQUISE') {
        oublierJetonSensible()
        setPinVisible(true)
      }
    }
  })

  const ouvrirApplication = async () => {
    if (!preparation) return
    try {
      await Linking.openURL(preparation.lien)
    } catch {
      setLienImpossible(true)
    }
  }
  const desactiver = () => {
    const jeton = jetonSensibleValide()
    if (jeton) desactivation.mutate(jeton)
    else setPinVisible(true)
  }

  return (
    <Carte>
      <EnTeteCarte icone='shield-checkmark-outline' titre='Double authentification' droite={<Badge texte={active ? 'Activée' : 'Désactivée'} ton={active ? 'succes' : 'neutre'} />} />
      {active
        ? (
          <>
            <Texte petit secondaire>À chaque connexion, votre PIN et le code de votre application d’authentification sont demandés.</Texte>
            <Message texte={desactivation.error && !(desactivation.error instanceof ErreurApi && desactivation.error.code === 'CONFIRMATION_PIN_REQUISE') ? messageErreur(desactivation.error) : null} ton='danger' />
            <Bouton compact variante='danger' icone='lock-closed' titre='Désactiver (PIN demandé)' chargement={desactivation.isPending} surAppui={desactiver} />
            <Texte petit secondaire>Téléphone perdu ? Le support Orange peut retirer la double authentification après avoir vérifié votre identité.</Texte>
          </>
          )
        : !preparation
            ? (
              <>
                <Texte petit secondaire>Protégez votre compte même si quelqu’un connaît votre PIN : un code à 6 chiffres, renouvelé toutes les 30 secondes, sera demandé à la connexion.</Texte>
                <Message texte={demarrage.error ? messageErreur(demarrage.error) : null} ton='danger' />
                <Bouton compact variante='secondaire' titre='Activer la double authentification' chargement={demarrage.isPending} surAppui={() => demarrage.mutate()} />
              </>
              )
            : (
              <View style={{ gap: espace.s }}>
                <Texte gras>1. Ajoutez Smart Roam à votre application d’authentification</Texte>
                <Bouton compact variante='secondaire' icone='open-outline' titre='Ouvrir dans mon application d’authentification' surAppui={() => { void ouvrirApplication() }} />
                {lienImpossible ? <Message texte='Aucune application d’authentification trouvée sur ce téléphone : installez-en une, ou saisissez la clé ci-dessous.' ton='alerte' /> : null}
                <Texte petit secondaire>Ou saisissez cette clé à la main (compte « Smart Roam », basée sur le temps) :</Texte>
                <Rangee><Texte gras>{grouperCle(preparation.secret)}</Texte></Rangee>
                <Texte gras>2. Saisissez le code affiché</Texte>
                <ChampCode libelle='Code à 6 chiffres' valeur={code} surChangement={setCode} longueur={6} masque={false} />
                <Message texte={activation.error ? messageErreur(activation.error) : null} ton='danger' />
                <Bouton compact titre='Activer' chargement={activation.isPending} desactive={code.length !== 6} surAppui={() => activation.mutate()} />
                <Bouton compact variante='discret' titre='Annuler' surAppui={() => setPreparation(null)} />
              </View>
              )}
      {activation.isSuccess && active ? <Message texte='Double authentification activée.' ton='succes' /> : null}
      <ConfirmationPIN
        visible={pinVisible}
        titre='Désactiver la double authentification'
        description='Saisissez votre PIN pour confirmer.'
        surAnnulation={() => setPinVisible(false)}
        surConfirmation={(jeton) => {
          setPinVisible(false)
          desactivation.mutate(jeton)
        }}
      />
    </Carte>
  )
}
