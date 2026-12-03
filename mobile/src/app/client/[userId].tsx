import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Redirect, useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'
import { messageErreur } from '../../api/client'
import { useForfaits, useResidence } from '../../api/requetes'
import { api, urlMedia } from '../../api/services'
import type { AlerteFraude, DeclarationResidence, NumeroVirtuel, Utilisateur, Verrouillage } from '../../api/types'
import { useSession } from '../../session/SessionContext'
import { Avatar, Badge, Bouton, Carte, Chargement, EnTeteCarte, Ecran, EtatVide, Ligne, Message, Rangee, Texte, Titre } from '../../ui/composants'
import { espace } from '../../ui/theme'
import {
  drapeau,
  formaterDate,
  formaterDateHeure,
  formaterDuree,
  formaterTelephone,
  nomPays,
  statutKYC,
  statutNumero
} from '../../utils/format'
import { LigneAlerte } from '../../composants/LigneAlerte'
import { LignesInformations } from '../../composants/LignesInformations'
import { PiecesIdentite } from '../../composants/PiecesIdentite'
import { statutKYCLocal, TYPES_RESIDENCE } from '../../utils/profil'

// Fiche d'un client pour le support : identité (KYC), verrouillage du compte,
// numéros (levée de suspension) et alertes de fraude.
export default function FicheClient () {
  const { session, estAdmin } = useSession()
  const { userId } = useLocalSearchParams<{ userId: string }>()
  const fiche = useQuery({ queryKey: ['client', userId], queryFn: () => api.ficheClient(userId), enabled: estAdmin && Boolean(userId) })

  if (!session) return <Redirect href='/bienvenue' />
  if (!estAdmin) return <Ecran enTeteNavigation><Message texte='Espace réservé au support Orange.' ton='info' /></Ecran>
  if (fiche.isPending) return <Ecran enTeteNavigation><Chargement /></Ecran>
  if (!fiche.data) return <Ecran enTeteNavigation><Message texte={messageErreur(fiche.error)} ton='danger' /></Ecran>

  const { user, verrouillage } = fiche.data
  return (
    <Ecran enTeteNavigation surActualiser={() => { void fiche.refetch() }} actualisation={fiche.isRefetching}>
      <View style={{ alignItems: 'center', gap: espace.s }}>
        <Avatar nom={user.display_name || 'Client'} uri={urlMedia(user.avatar_url)} tailleCercle={64} />
        <Titre niveau={2}>{user.display_name || 'Client sans nom affiché'}</Titre>
        <Texte secondaire>{formaterTelephone(user.phone_number)}</Texte>
        <Rangee>
          <Badge texte={`${drapeau(user.country_of_residence)} ${nomPays(user.country_of_residence)}`} />
          <Badge {...statutKYC(user.kyc_status)} />
          {user.role === 'ADMIN' ? <Badge texte='Support' ton='info' /> : null}
        </Rangee>
        {user.created_at ? <Texte petit secondaire>Client depuis le {formaterDate(user.created_at)}</Texte> : null}
      </View>
      <SectionVerrouillage userId={user.user_id} verrouillage={verrouillage} />
      <SectionDoubleAuthentification utilisateur={user} />
      <SectionIdentite utilisateur={user} />
      <SectionNumeros userId={user.user_id} />
      <SectionResidence userId={user.user_id} />
      <SectionAlertes userId={user.user_id} />
    </Ecran>
  )
}

// Invalidation commune après une action du support.
const useActualiserClient = (userId: string) => {
  const client = useQueryClient()
  return () => {
    void client.invalidateQueries({ queryKey: ['client', userId] })
    void client.invalidateQueries({ queryKey: ['numeros-client', userId] })
    void client.invalidateQueries({ queryKey: ['alertes'] })
  }
}

function SectionVerrouillage ({ userId, verrouillage }: { userId: string; verrouillage?: Verrouillage }) {
  const actualiser = useActualiserClient(userId)
  const deblocage = useMutation({ mutationFn: () => api.debloquerCompte(userId), onSuccess: actualiser })
  const bloque = Boolean(verrouillage?.bloque)
  const palier = verrouillage?.niveau ?? 0

  return (
    <Carte accent={bloque}>
      <EnTeteCarte icone='lock-closed-outline' titre='Sécurité du compte' droite={<Badge texte={bloque ? 'Verrouillé' : 'Accessible'} ton={bloque ? 'danger' : 'succes'} />} />
      {bloque
        ? <Texte>Verrouillé après des échecs de PIN : déblocage automatique dans {formaterDuree(verrouillage?.reessayerDansSecondes ?? 0)} (palier {palier}).</Texte>
        : <Texte secondaire>{palier > 0 ? `Aucun verrouillage en cours ; palier ${palier} mémorisé pendant 24 h (le prochain verrouillage serait plus long).` : 'Aucun échec de connexion récent.'}</Texte>}
      {bloque || palier > 0
        ? (
          <>
            <Texte petit secondaire>Débloquez uniquement après avoir vérifié l’identité du titulaire (pièce d’identité, questions de sécurité).</Texte>
            <Bouton titre={bloque ? 'Débloquer le compte' : 'Remettre les compteurs à zéro'} icone='lock-open-outline' chargement={deblocage.isPending} surAppui={() => deblocage.mutate()} />
          </>
          )
        : null}
      {deblocage.data ? <Message texte={deblocage.data.message} ton='succes' /> : null}
      <Message texte={deblocage.error ? messageErreur(deblocage.error) : null} ton='danger' />
    </Carte>
  )
}

// Double authentification : retirée par le support quand le client a perdu
// son téléphone, après vérification de son identité.
function SectionDoubleAuthentification ({ utilisateur }: { utilisateur: Utilisateur }) {
  const actualiser = useActualiserClient(utilisateur.user_id)
  const retrait = useMutation({ mutationFn: () => api.reinitialiserMFA(utilisateur.user_id), onSuccess: actualiser })
  const active = utilisateur.mfa_active === true
  return (
    <Carte>
      <EnTeteCarte icone='shield-checkmark-outline' titre='Double authentification' droite={<Badge texte={active ? 'Activée' : 'Désactivée'} ton={active ? 'succes' : 'neutre'} />} />
      {active
        ? (
          <>
            <Texte petit secondaire>Téléphone perdu : retirez-la uniquement après avoir vérifié l’identité du titulaire. Il pourra la réactiver depuis son profil.</Texte>
            <Bouton compact variante='danger' titre='Retirer la double authentification' chargement={retrait.isPending} surAppui={() => retrait.mutate()} />
          </>
          )
        : <Texte petit secondaire>Le client se connecte avec son seul PIN.</Texte>}
      {retrait.data ? <Message texte={retrait.data.message} ton='succes' /> : null}
      <Message texte={retrait.error ? messageErreur(retrait.error) : null} ton='danger' />
    </Carte>
  )
}

function SectionIdentite ({ utilisateur }: { utilisateur: Utilisateur }) {
  const actualiser = useActualiserClient(utilisateur.user_id)
  const modification = useMutation({
    mutationFn: (statut: 'PENDING' | 'VERIFIED' | 'REJECTED') => api.modifierKYC(utilisateur.user_id, statut),
    onSuccess: actualiser
  })
  const forfaits = useForfaits()
  const forfait = (forfaits.data || []).find((f) => f.id === utilisateur.plan_id)
  const statut = utilisateur.kyc_status
  const enCours = modification.isPending ? modification.variables : null

  return (
    <Carte>
      <EnTeteCarte icone='id-card-outline' titre="Vérification d'identité (KYC)" droite={<Badge {...statutKYC(statut)} />} />
      <Texte petit secondaire>Informations déclarées à l’inscription :</Texte>
      <LignesInformations utilisateur={utilisateur} forfait={forfait} anciennete={false} />
      {statut !== 'VERIFIED' ? <PiecesIdentite pays={utilisateur.current_residence_country || utilisateur.country_of_residence} /> : null}
      {statut === 'VERIFIED' && utilisateur.kyc_verified_at ? <Ligne libelle='Vérifiée le' valeur={formaterDate(utilisateur.kyc_verified_at)} /> : null}
      <Texte petit secondaire>Une identité vérifiée affiche le badge « identité vérifiée » sur le profil miroir du client à l’étranger.</Texte>
      <Rangee>
        {statut !== 'VERIFIED'
          ? <Bouton compact titre="Valider l'identité" icone='checkmark' chargement={enCours === 'VERIFIED'} desactive={modification.isPending} surAppui={() => modification.mutate('VERIFIED')} />
          : null}
        {statut !== 'REJECTED'
          ? <Bouton compact variante='danger' titre='Refuser' chargement={enCours === 'REJECTED'} desactive={modification.isPending} surAppui={() => modification.mutate('REJECTED')} />
          : null}
        {statut !== 'PENDING'
          ? <Bouton compact variante='secondaire' titre='Remettre en vérification' chargement={enCours === 'PENDING'} desactive={modification.isPending} surAppui={() => modification.mutate('PENDING')} />
          : null}
      </Rangee>
      <Message texte={modification.error ? messageErreur(modification.error) : null} ton='danger' />
    </Carte>
  )
}

function SectionNumeros ({ userId }: { userId: string }) {
  const actualiser = useActualiserClient(userId)
  const numeros = useQuery({ queryKey: ['numeros-client', userId], queryFn: async () => (await api.numerosDe(userId)).numeros })
  const reactivation = useMutation({ mutationFn: api.reactiverNumero, onSuccess: actualiser })

  return (
    <Carte>
      <EnTeteCarte icone='call-outline' titre='Numéros' />
      {numeros.isPending ? <Chargement /> : null}
      <Message texte={numeros.error ? messageErreur(numeros.error) : null} ton='danger' />
      {numeros.isSuccess && numeros.data.length === 0 ? <EtatVide icone='call-outline' texte='Aucun numéro local.' /> : null}
      {(numeros.data || []).map((numero: NumeroVirtuel) => (
        <View key={numero.number_id} style={{ gap: espace.xs }}>
          <Rangee>
            <Texte gras>{drapeau(numero.country_iso)} {formaterTelephone(numero.did_number)}</Texte>
            <Badge {...statutNumero(numero.status)} />
          </Rangee>
          {numero.status === 'SUSPENDED'
            ? (
              <>
                <Texte petit secondaire>Suspendu {numero.suspended_at ? `le ${formaterDateHeure(numero.suspended_at)} ` : ''}après une alerte de fraude.</Texte>
                <Bouton compact titre='Lever la suspension' icone='refresh' chargement={reactivation.isPending && reactivation.variables === numero.number_id} surAppui={() => reactivation.mutate(numero.number_id)} />
              </>
              )
            : null}
        </View>
      ))}
      {reactivation.data ? <Message texte={`${reactivation.data.message} : ${statutNumero(reactivation.data.numero.status).texte.toLowerCase()}`} ton='succes' /> : null}
      <Message texte={reactivation.error ? messageErreur(reactivation.error) : null} ton='danger' />
    </Carte>
  )
}

function SectionAlertes ({ userId }: { userId: string }) {
  const alertes = useQuery({ queryKey: ['alertes', userId], queryFn: () => api.alertesFraude(userId) })
  return (
    <Carte>
      <EnTeteCarte icone='warning-outline' titre='Alertes de fraude' />
      {alertes.isPending ? <Chargement /> : null}
      <Message texte={alertes.error ? messageErreur(alertes.error) : null} ton='danger' />
      {alertes.isSuccess && alertes.data.alertes.length === 0 ? <EtatVide icone='shield-checkmark-outline' texte='Aucune alerte pour ce client.' /> : null}
      {(alertes.data?.alertes || []).map((alerte: AlerteFraude, index) => <LigneAlerte key={alerte.alert_id || index} alerte={alerte} />)}
    </Carte>
  )
}

// Installations à l'étranger (residence_declaration) : vérification d'identité
// sur place, puis transfert de la facturation et d'Orange Money à la filiale.
function SectionResidence ({ userId }: { userId: string }) {
  const residence = useResidence(userId)
  const declarations = residence.data?.declarations || []
  if (residence.isSuccess && declarations.length === 0) return null
  return (
    <Carte>
      <EnTeteCarte icone='home-outline' titre='Installation à l’étranger' />
      {residence.isPending ? <Chargement /> : null}
      <Message texte={residence.error ? messageErreur(residence.error) : null} ton='danger' />
      {declarations.map((declaration) => <LigneDeclaration key={declaration.declaration_id} userId={userId} declaration={declaration} />)}
    </Carte>
  )
}

function LigneDeclaration ({ userId, declaration }: { userId: string; declaration: DeclarationResidence }) {
  const client = useQueryClient()
  const suivi = useMutation({
    mutationFn: (corps: Parameters<typeof api.suivreResidence>[2]) => api.suivreResidence(userId, declaration.declaration_id, corps),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['residence', userId] }) }
  })
  const statut = declaration.kyc_local_status
  return (
    <View style={{ gap: espace.xs }}>
      <Rangee>
        <Texte gras>{drapeau(declaration.origin_country)} → {drapeau(declaration.destination_country)} {nomPays(declaration.destination_country)}</Texte>
        <Badge {...statutKYCLocal(statut)} />
      </Rangee>
      <Texte petit secondaire>
        {TYPES_RESIDENCE[declaration.residence_type] || declaration.residence_type}
        {declaration.declared_at ? ` · déclarée le ${formaterDate(declaration.declared_at)}` : ''}
      </Texte>
      <Rangee>
        {statut === 'NOT_STARTED' ? <Bouton compact variante='secondaire' titre='Commencer la vérification' desactive={suivi.isPending} surAppui={() => suivi.mutate({ kycLocalStatus: 'IN_PROGRESS' })} /> : null}
        {statut !== 'VERIFIED' ? <Bouton compact titre='Identité vérifiée' icone='checkmark' desactive={suivi.isPending} surAppui={() => suivi.mutate({ kycLocalStatus: 'VERIFIED' })} /> : null}
        {statut !== 'REJECTED' && statut !== 'VERIFIED' ? <Bouton compact variante='danger' titre='Refuser' desactive={suivi.isPending} surAppui={() => suivi.mutate({ kycLocalStatus: 'REJECTED' })} /> : null}
      </Rangee>
      <Ligne libelle='Facturation transférée' valeur={declaration.billing_transferred ? 'Oui' : 'Non'} />
      <Ligne libelle='Orange Money transféré' valeur={declaration.orange_money_transferred ? 'Oui' : 'Non'} />
      {statut === 'VERIFIED' && (!declaration.billing_transferred || !declaration.orange_money_transferred)
        ? (
          <Rangee>
            {!declaration.billing_transferred ? <Bouton compact variante='secondaire' titre='Facturation transférée' desactive={suivi.isPending} surAppui={() => suivi.mutate({ billingTransferred: true })} /> : null}
            {!declaration.orange_money_transferred ? <Bouton compact variante='secondaire' titre='Orange Money transféré' desactive={suivi.isPending} surAppui={() => suivi.mutate({ orangeMoneyTransferred: true })} /> : null}
          </Rangee>
          )
        : null}
      <Message texte={suivi.error ? messageErreur(suivi.error) : null} ton='danger' />
    </View>
  )
}
