import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Redirect, router } from 'expo-router'
import { useState } from 'react'
import { messageErreur } from '../api/client'
import { usePays, useResidence } from '../api/requetes'
import { api, type StatutResidence } from '../api/services'
import { useSession } from '../session/SessionContext'
import { Bouton, Chargement, Ecran, Message, Puces, Texte } from '../ui/composants'
import { drapeau, nomPays } from '../utils/format'
import { STATUTS_RESIDENCE } from '../utils/profil'

const AUTRE_PAYS = 'AUTRE'

// Déclarer un changement de lieu de vie : installation à l'étranger (le
// support vérifie alors l'identité sur place) ou retour au pays de résidence.
export default function LieuDeVie () {
  const { session, utilisateur, mettreAJourUtilisateur } = useSession()
  const pays = usePays()
  const residence = useResidence()
  const client = useQueryClient()
  const [statutChoisi, setStatut] = useState<StatutResidence | null>(null)
  const [paysChoisi, setPaysVie] = useState<string | null>(null)

  // Valeurs enregistrées tant que le client n'a rien changé.
  const enregistre = residence.data
  const statut = statutChoisi ?? (enregistre?.statut as StatutResidence | undefined) ?? 'RESIDENT'
  const resident = statut === 'RESIDENT'
  const paysVieEnregistre = enregistre && enregistre.statut !== 'RESIDENT' ? enregistre.paysVie ?? AUTRE_PAYS : null
  const paysVie = paysChoisi ?? paysVieEnregistre
  const paysResidence = enregistre?.paysResidence ?? utilisateur?.country_of_residence ?? null

  const enregistrement = useMutation({
    mutationFn: () => api.declarerResidence(utilisateur?.user_id || '', {
      residenceStatus: statut,
      ...(!resident && paysVie && paysVie !== AUTRE_PAYS ? { currentResidenceCountry: paysVie } : {})
    }),
    onSuccess: async (resultat) => {
      await mettreAJourUtilisateur({
        residence_status: resultat.user.residence_status ?? null,
        current_residence_country: resultat.user.current_residence_country ?? null
      })
      await client.invalidateQueries()
      router.back()
    }
  })

  if (!session) return <Redirect href='/bienvenue' />
  if (residence.isPending) return <Ecran enTeteNavigation><Chargement /></Ecran>

  return (
    <Ecran enTeteNavigation>
      <Texte secondaire>
        Pays de résidence : {drapeau(paysResidence)} {nomPays(paysResidence)}. Si vous vivez désormais ailleurs, le support Orange vérifie votre identité sur place puis transfère votre facturation.
      </Texte>
      <Message texte={residence.error ? messageErreur(residence.error) : null} ton='danger' />
      <Puces libelle='Statut de résidence' valeur={statut} surChoix={setStatut} options={STATUTS_RESIDENCE} />
      <Texte petit secondaire>{STATUTS_RESIDENCE.find((s) => s.valeur === statut)?.aide}</Texte>
      {!resident
        ? (
          <Puces
            libelle='Pays où vous vivez maintenant'
            valeur={paysVie}
            surChoix={setPaysVie}
            options={[
              ...(pays.data?.pays || []).filter((p) => p.code !== paysResidence).map((p) => ({ valeur: p.code, texte: `${drapeau(p.code)} ${p.nom}` })),
              { valeur: AUTRE_PAYS, texte: statut === 'DIGITAL_NOMAD' ? 'Pas de pays fixe' : 'Autre pays' }
            ]}
          />
          )
        : null}
      <Message texte={enregistrement.error ? messageErreur(enregistrement.error) : null} ton='danger' />
      <Bouton titre='Enregistrer mon lieu de vie' icone='checkmark' chargement={enregistrement.isPending} desactive={!resident && !paysVie} surAppui={() => enregistrement.mutate()} />
    </Ecran>
  )
}
