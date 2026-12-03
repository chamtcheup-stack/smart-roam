import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { ErreurApi, messageErreur } from '../../api/client'
import { useSession } from '../../session/SessionContext'
import { Bouton, Champ, ChampCode, Ecran, Message, Texte } from '../../ui/composants'
import { formaterTelephone, normaliserTelephone, telephoneValide } from '../../utils/format'

export default function Connexion () {
  const { connecter, dernierCompte, oublierDernierCompte } = useSession()
  const parametres = useLocalSearchParams<{ message?: string; telephone?: string }>()
  // Dernier compte connecté sur ce téléphone : après une déconnexion, seul le PIN est à saisir.
  const compteRetenu = parametres.telephone ? null : dernierCompte
  const [telephone, setTelephone] = useState(parametres.telephone || (compteRetenu ? formaterTelephone(compteRetenu.telephone) : ''))
  const [pin, setPin] = useState('')
  const [erreur, setErreur] = useState<string | null>(null)
  const [envoi, setEnvoi] = useState(false)
  // Double authentification : le serveur demande le code de l'application d'authentification.
  const [mfaDemande, setMfaDemande] = useState(false)
  const [codeMfa, setCodeMfa] = useState('')

  const numero = normaliserTelephone(telephone)
  const saisieValide = telephoneValide(numero) && pin.length === 4 && (!mfaDemande || codeMfa.length === 6)
  const retour = compteRetenu !== null && numero === compteRetenu.telephone
  const prenom = compteRetenu?.nom?.split(' ')[0]

  const seConnecter = async () => {
    setErreur(null)
    setEnvoi(true)
    try {
      await connecter(numero, pin, mfaDemande ? codeMfa : undefined)
      router.replace('/')
    } catch (e) {
      const code = e instanceof ErreurApi ? e.code : undefined
      if (code === 'MFA_REQUIS') {
        // PIN correct : seul le code de l'application manque.
        setMfaDemande(true)
        setErreur(null)
        return
      }
      setCodeMfa('')
      if (code !== 'MFA_INVALIDE') setPin('')
      setErreur(messageErreur(e))
    } finally {
      setEnvoi(false)
    }
  }

  const changerDeNumero = () => {
    setTelephone('')
    setPin('')
    setMfaDemande(false)
    setCodeMfa('')
    void oublierDernierCompte()
  }

  return (
    <Ecran enTeteNavigation>
      <Message texte={parametres.message} ton='succes' />
      <Texte secondaire>
        {retour
          ? `Bon retour${prenom ? `, ${prenom}` : ''} ! Saisissez votre code PIN pour retrouver votre compte.`
          : 'Saisissez votre numéro Orange au format international et votre code PIN à 4 chiffres.'}
      </Texte>
      <Champ
        libelle='Numéro de téléphone'
        value={telephone}
        onChangeText={setTelephone}
        keyboardType='phone-pad'
        autoComplete='tel'
        textContentType='telephoneNumber'
        placeholder='+237 6 90 00 00 01'
        erreur={telephone && !telephoneValide(numero) ? 'Format attendu : +indicatif suivi du numéro' : null}
      />
      <ChampCode libelle='Code PIN' valeur={pin} surChangement={setPin} autoFocus={retour} />
      {mfaDemande
        ? (
          <>
            <Texte secondaire>Double authentification : saisissez le code à 6 chiffres affiché par votre application d’authentification.</Texte>
            <ChampCode libelle='Code de l’application d’authentification' valeur={codeMfa} surChangement={setCodeMfa} longueur={6} masque={false} autoFocus />
            <Texte petit secondaire>Téléphone perdu ? Contactez le support Orange pour retirer la double authentification.</Texte>
          </>
          )
        : null}
      <Message texte={erreur} ton='danger' />
      <Bouton titre='Se connecter' icone='log-in-outline' surAppui={seConnecter} chargement={envoi} desactive={!saisieValide} />
      {retour ? <Bouton titre='Ce n’est pas vous ? Utiliser un autre numéro' variante='discret' surAppui={changerDeNumero} /> : null}
      <Bouton titre='PIN oublié ?' variante='discret' surAppui={() => router.push({ pathname: '/pin-oublie', params: { telephone } })} />
      <Bouton titre='Pas encore de compte ? Créer un compte' variante='discret' surAppui={() => router.replace('/inscription')} />
    </Ecran>
  )
}
