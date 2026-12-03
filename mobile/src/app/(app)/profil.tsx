import { useMutation, useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { ErreurApi, messageErreur } from '../../api/client'
import { useAbonnement, useActualiserTout, useConsentements, useResidence } from '../../api/requetes'
import { api } from '../../api/services'
import type { Consentement } from '../../api/types'
import { CompteOrangeMoney } from '../../composants/CompteOrangeMoney'
import { ConfirmationPIN, jetonSensibleValide, oublierJetonSensible } from '../../composants/ConfirmationPIN'
import { DoubleAuthentification } from '../../composants/DoubleAuthentification'
import { EtatServeur } from '../../composants/EtatServeur'
import { LignesInformations } from '../../composants/LignesInformations'
import { PhotoProfil } from '../../composants/PhotoProfil'
import { PiecesIdentite } from '../../composants/PiecesIdentite'
import { useSession } from '../../session/SessionContext'
import { Badge, Bouton, Carte, Champ, ChampCode, Chargement, EnTeteCarte, Ecran, EtatVide, Ligne, Message, Rangee, Texte, Titre } from '../../ui/composants'
import { espace } from '../../ui/theme'
import { drapeau, formaterDate, formaterTelephone, libelleTypeDonnee, nomPays } from '../../utils/format'
import { verifierNouveauPin } from '../../utils/pin'
import { atoutsForfait, echeanceAbonnement, prixForfait, statutKYCLocal, TYPES_RESIDENCE } from '../../utils/profil'

export default function Profil () {
  const { utilisateur, deconnecter } = useSession()
  const [sortie, setSortie] = useState<'session' | 'partout' | null>(null)
  if (!utilisateur) return null

  const seDeconnecter = async (partout: boolean) => {
    setSortie(partout ? 'partout' : 'session')
    oublierJetonSensible()
    await deconnecter({ partout }) // la garde de navigation mène à l'accueil
  }

  return (
    <Ecran>
      <View style={{ alignItems: 'center', gap: espace.s }}>
        <PhotoProfil />
        <Titre niveau={2}>{utilisateur.display_name || 'Mon compte'}</Titre>
        <Texte secondaire>{formaterTelephone(utilisateur.phone_number)}</Texte>
        <Rangee>
          <Badge texte={`${drapeau(utilisateur.country_of_residence)} ${nomPays(utilisateur.country_of_residence)}`} />
          <Badge texte={utilisateur.kyc_status === 'VERIFIED' ? 'Identité vérifiée' : 'Identité en cours de vérification'} ton={utilisateur.kyc_status === 'VERIFIED' ? 'succes' : 'alerte'} />
          {utilisateur.role === 'ADMIN' ? <Badge texte='Support' ton='info' /> : null}
        </Rangee>
      </View>

      <MesInformations />
      <MonForfait />
      <CompteOrangeMoney />
      <NomAffiche />
      <Confidentialite />
      <DoubleAuthentification active={utilisateur.mfa_active === true} />
      <ChangementPin />

      <Carte>
        <EnTeteCarte icone='log-out-outline' titre='Session' />
        <Bouton titre='Se déconnecter' variante='secondaire' chargement={sortie === 'session'} surAppui={() => { void seDeconnecter(false) }} />
        <Bouton titre='Déconnecter tous mes appareils' variante='danger' chargement={sortie === 'partout'} surAppui={() => { void seDeconnecter(true) }} />
      </Carte>

      <SuppressionCompte />
      <EtatServeur />
      <Texte petit secondaire centre>Smart Roam · version 1.0.0</Texte>
    </Ecran>
  )
}

// Suppression du compte (RGPD, exigée par les stores) : confirmation par PIN.
function SuppressionCompte () {
  const { utilisateur, deconnecter } = useSession()
  const [ouverte, setOuverte] = useState(false)
  const [pinVisible, setPinVisible] = useState(false)
  const suppression = useMutation({
    mutationFn: (jeton: string) => api.supprimerCompte(utilisateur?.user_id || '', jeton),
    onSuccess: async () => {
      oublierJetonSensible()
      // Sessions déjà fermées par le serveur ; la garde de navigation mène à l'accueil.
      await deconnecter({ silencieux: true, message: 'Votre compte a été supprimé.', oublierCompte: true })
    },
    onError: (erreur) => {
      // Autorisation expirée : nouvelle confirmation par PIN.
      if (erreur instanceof ErreurApi && erreur.code === 'CONFIRMATION_PIN_REQUISE') {
        oublierJetonSensible()
        setPinVisible(true)
      }
    }
  })

  const supprimer = () => {
    const jeton = jetonSensibleValide()
    if (jeton) suppression.mutate(jeton)
    else setPinVisible(true)
  }

  return (
    <Carte>
      <EnTeteCarte icone='trash-outline' titre='Supprimer mon compte' />
      {!ouverte
        ? <Bouton compact variante='danger' titre='Supprimer mon compte' surAppui={() => setOuverte(true)} />
        : (
          <>
            <Texte>Votre compte sera fermé immédiatement :</Texte>
            <Texte secondaire>• vous ne pourrez plus vous connecter et tous vos appareils seront déconnectés ;</Texte>
            <Texte secondaire>• vos numéros locaux cesseront de recevoir des appels ;</Texte>
            <Texte secondaire>• votre numéro de téléphone, votre nom et votre PIN seront effacés de votre profil.</Texte>
            <Texte secondaire>Vous pourrez recréer un compte plus tard avec le même numéro.</Texte>
            <Message texte={suppression.error && !(suppression.error instanceof ErreurApi && suppression.error.code === 'CONFIRMATION_PIN_REQUISE') ? messageErreur(suppression.error) : null} ton='danger' />
            <Bouton variante='danger' icone='lock-closed' titre='Confirmer avec mon PIN' chargement={suppression.isPending} surAppui={supprimer} />
            <Bouton variante='discret' titre='Annuler' surAppui={() => setOuverte(false)} />
          </>
          )}
      <ConfirmationPIN
        visible={pinVisible}
        titre='Supprimer mon compte'
        description='Cette action est définitive. Saisissez votre PIN pour confirmer.'
        surAnnulation={() => setPinVisible(false)}
        surConfirmation={(jeton) => {
          setPinVisible(false)
          suppression.mutate(jeton)
        }}
      />
    </Carte>
  )
}

// Informations du compte telles qu'enregistrées sur le serveur (relues à chaque ouverture).
function MesInformations () {
  const { utilisateur } = useSession()
  const userId = utilisateur?.user_id || ''
  const fiche = useQuery({ queryKey: ['profil', userId], queryFn: () => api.ficheClient(userId), enabled: Boolean(userId) })
  const residence = useResidence()
  const profil = fiche.data?.user
  // Dernière installation à l'étranger, tant que le client vit hors de son pays de résidence.
  const installation = profil && profil.residence_status && profil.residence_status !== 'RESIDENT'
    ? (residence.data?.declarations || [])[0]
    : undefined
  return (
    <Carte>
      <EnTeteCarte icone='person-outline' titre='Mes informations' />
      {fiche.isPending ? <Chargement /> : null}
      <Message texte={fiche.error ? messageErreur(fiche.error) : null} ton='danger' />
      {profil ? <LignesInformations utilisateur={profil} avecForfait={false} /> : null}
      {profil && profil.kyc_status !== 'VERIFIED' ? <PiecesIdentite pays={profil.current_residence_country || profil.country_of_residence} /> : null}
      {installation
        ? (
          <Rangee>
            <Texte petit secondaire>{TYPES_RESIDENCE[installation.residence_type] || installation.residence_type}</Texte>
            <Badge {...statutKYCLocal(installation.kyc_local_status)} />
          </Rangee>
          )
        : null}
      <Bouton compact variante='secondaire' icone='home-outline' titre='Déclarer un changement de lieu de vie' surAppui={() => router.push('/lieu-de-vie')} />
    </Carte>
  )
}

// Forfait et abonnement : échéance, renouvellement automatique (mensuel), changement.
function MonForfait () {
  const { utilisateur } = useSession()
  const abonnement = useAbonnement()
  const actualiserTout = useActualiserTout()
  const renouvellement = useMutation({
    mutationFn: (autoRenew: boolean) => api.modifierAbonnement(utilisateur?.user_id || '', { autoRenew }),
    onSuccess: () => { void actualiserTout() }
  })
  const forfait = abonnement.data?.forfait
  const enCours = abonnement.data?.abonnement
  const echeance = echeanceAbonnement(enCours)
  return (
    <Carte>
      <EnTeteCarte icone='pricetag-outline' titre='Mon forfait' />
      {abonnement.isPending ? <Chargement /> : null}
      <Message texte={abonnement.error ? messageErreur(abonnement.error) : null} ton='danger' />
      {abonnement.isSuccess && !forfait ? <Texte secondaire>Aucun forfait choisi.</Texte> : null}
      {forfait
        ? (
          <>
            <Rangee><Texte gras>{forfait.nom}</Texte><Badge texte={prixForfait(forfait)} ton='primaire' /></Rangee>
            <Texte petit secondaire>{atoutsForfait(forfait).join(' · ')}</Texte>
            {echeance ? <Ligne libelle='Période en cours' valeur={echeance} /> : null}
          </>
          )
        : null}
      {enCours?.billing_cycle === 'MONTHLY'
        ? (
          <Bouton
            compact
            variante='discret'
            titre={enCours.auto_renew ? 'Désactiver le renouvellement automatique' : 'Activer le renouvellement automatique'}
            chargement={renouvellement.isPending}
            surAppui={() => renouvellement.mutate(!enCours.auto_renew)}
          />
          )
        : null}
      <Message texte={renouvellement.error ? messageErreur(renouvellement.error) : null} ton='danger' />
      <Bouton compact variante='secondaire' icone='swap-horizontal-outline' titre='Changer de forfait' surAppui={() => router.push('/forfait')} />
      {enCours?.orange_money_mandate_id ? <Ligne libelle='Prélèvement Orange Money' valeur='Autorisé' /> : null}
      <Texte petit secondaire>Paiements Orange Money simulés : aucun montant n’est réellement débité.</Texte>
    </Carte>
  )
}

function NomAffiche () {
  const { utilisateur, mettreAJourUtilisateur } = useSession()
  const actualiserTout = useActualiserTout()
  const [nom, setNom] = useState(utilisateur?.display_name || '')
  const modification = useMutation({
    mutationFn: () => api.modifierNom(utilisateur?.user_id || '', nom.trim()),
    onSuccess: async (resultat) => {
      await mettreAJourUtilisateur({ display_name: resultat.user.display_name })
      void actualiserTout()
    }
  })
  return (
    <Carte>
      <EnTeteCarte icone='id-card-outline' titre='Nom affiché' />
      <Texte petit secondaire>Présenté à vos correspondants à l’étranger (profil miroir), si vous l’acceptez.</Texte>
      <Champ libelle='Prénom et nom' value={nom} onChangeText={setNom} autoCapitalize='words' maxLength={60} />
      <Message texte={modification.error ? messageErreur(modification.error) : null} ton='danger' />
      {modification.data
        ? <Message texte={`Nom enregistré${modification.data.profilsMiroirSynchronises ? ` ; ${modification.data.profilsMiroirSynchronises} profil(s) miroir mis à jour` : ''}.`} ton='succes' />
        : null}
      <Bouton titre='Enregistrer' compact chargement={modification.isPending} desactive={nom.trim().length < 2 || nom.trim() === (utilisateur?.display_name || '')} surAppui={() => modification.mutate()} />
    </Carte>
  )
}

function Confidentialite () {
  const consentements = useConsentements()
  return (
    <Carte>
      <EnTeteCarte icone='shield-outline' titre='Confidentialité' />
      <Texte petit secondaire>Données partagées avec vos correspondants, par pays. Vous pouvez retirer un accord à tout moment.</Texte>
      {consentements.isPending ? <Chargement /> : null}
      <Message texte={consentements.error ? messageErreur(consentements.error) : null} ton='danger' />
      {consentements.isSuccess && consentements.data.length === 0 ? <EtatVide icone='shield-checkmark-outline' texte='Aucune donnée partagée pour le moment.' /> : null}
      {(consentements.data || []).map((consentement) => (
        <LigneConsentement key={`${consentement.destination_country}-${consentement.data_type}`} consentement={consentement} />
      ))}
    </Carte>
  )
}

function LigneConsentement ({ consentement }: { consentement: Consentement }) {
  const actualiserTout = useActualiserTout()
  const retrait = useMutation({
    mutationFn: () => api.changerConsentement(consentement.destination_country, consentement.data_type, consentement.etat !== 'ACCORDE'),
    onSuccess: () => { void actualiserTout() }
  })
  const libelles = { ACCORDE: { texte: 'Accordé', ton: 'succes' as const }, REFUSE: { texte: 'Retiré', ton: 'neutre' as const }, EXPIRE: { texte: 'Expiré', ton: 'alerte' as const } }
  return (
    <View style={{ gap: espace.xs }}>
      <Rangee>
        <Texte gras>{drapeau(consentement.destination_country)} {libelleTypeDonnee[consentement.data_type] || consentement.data_type}</Texte>
        <Badge {...libelles[consentement.etat]} />
      </Rangee>
      <Texte petit secondaire>
        {consentement.legal_basis === 'CONTRACTUAL' ? 'Nécessaire au service (30 jours)' : 'Votre accord'}
        {consentement.etat === 'REFUSE' && consentement.revoked_at
          ? ` · retiré le ${formaterDate(consentement.revoked_at)}`
          : consentement.expires_at ? ` · jusqu'au ${formaterDate(consentement.expires_at)}` : ''}
      </Texte>
      <Bouton compact variante={consentement.etat === 'ACCORDE' ? 'danger' : 'secondaire'} titre={consentement.etat === 'ACCORDE' ? 'Retirer mon accord' : 'Accorder'} chargement={retrait.isPending} surAppui={() => retrait.mutate()} />
      <Message texte={retrait.error ? messageErreur(retrait.error) : null} ton='danger' />
    </View>
  )
}

function ChangementPin () {
  const { deconnecter } = useSession()
  const [ouvert, setOuvert] = useState(false)
  const [ancien, setAncien] = useState('')
  const [nouveau, setNouveau] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const erreurPin = nouveau.length === 4 ? verifierNouveauPin(nouveau, confirmation) : null
  const changement = useMutation({
    mutationFn: () => api.changerPin(ancien, nouveau),
    onSuccess: async () => {
      // Le serveur ferme toutes les sessions après un changement de PIN.
      oublierJetonSensible()
      await deconnecter({ silencieux: true, message: 'PIN modifié : reconnectez-vous avec votre nouveau PIN.' })
    },
    onError: () => setAncien('')
  })

  return (
    <Carte>
      <EnTeteCarte icone='key-outline' titre='Code PIN' />
      {!ouvert
        ? <Bouton compact variante='secondaire' titre='Changer mon PIN' surAppui={() => setOuvert(true)} />
        : (
          <>
            <ChampCode libelle='PIN actuel' valeur={ancien} surChangement={setAncien} />
            <ChampCode libelle='Nouveau PIN' valeur={nouveau} surChangement={setNouveau} />
            <ChampCode libelle='Confirmez le nouveau PIN' valeur={confirmation} surChangement={setConfirmation} erreur={erreurPin} />
            <Message texte={changement.error ? messageErreur(changement.error) : null} ton='danger' />
            <Texte petit secondaire>Vous serez déconnecté de tous vos appareils.</Texte>
            <Bouton titre='Changer le PIN' chargement={changement.isPending} desactive={ancien.length !== 4 || confirmation !== nouveau || Boolean(erreurPin)} surAppui={() => changement.mutate()} />
            <Bouton titre='Annuler' variante='discret' surAppui={() => setOuvert(false)} />
          </>
          )}
    </Carte>
  )
}
