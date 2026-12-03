import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { messageErreur } from '../api/client'
import { useActualiserTout } from '../api/requetes'
import { api } from '../api/services'
import { useSession } from '../session/SessionContext'
import { Bouton, Carte, Champ, EnTeteCarte, Ligne, Message, Texte } from '../ui/composants'
import { formaterTelephone, normaliserTelephone, telephoneValide } from '../utils/format'

// Compte Orange Money du client : il règle les forfaits payants et les
// conversions de devises. Les paiements sont SIMULÉS (aucun débit réel).
export function CompteOrangeMoney () {
  const { utilisateur, mettreAJourUtilisateur } = useSession()
  const actualiserTout = useActualiserTout()
  const actuel = utilisateur?.orange_money_account_id || null
  const [ouvert, setOuvert] = useState(false)
  const [saisie, setSaisie] = useState(actuel || utilisateur?.phone_number || '')
  const numero = normaliserTelephone(saisie)
  const modification = useMutation({
    mutationFn: () => api.modifierOrangeMoney(utilisateur?.user_id || '', numero),
    onSuccess: async (reponse) => {
      await mettreAJourUtilisateur({ orange_money_account_id: reponse.user.orange_money_account_id ?? numero })
      setOuvert(false)
      void actualiserTout()
    }
  })
  return (
    <Carte>
      <EnTeteCarte icone='wallet-outline' titre='Orange Money' />
      <Ligne libelle='Compte de paiement' valeur={actuel ? formaterTelephone(actuel) : 'Aucun compte'} />
      <Texte petit secondaire>Règle les forfaits payants et les conversions de devises. Paiements simulés : aucun montant n’est réellement débité.</Texte>
      {!ouvert
        ? <Bouton compact variante='secondaire' titre={actuel ? 'Changer de numéro' : 'Ajouter mon numéro Orange Money'} surAppui={() => setOuvert(true)} />
        : (
          <>
            <Champ libelle='Numéro Orange Money' value={saisie} onChangeText={setSaisie} keyboardType='phone-pad' autoComplete='tel' erreur={saisie && !telephoneValide(numero) ? 'Format international attendu, ex. +237 6 99 12 34 56' : null} />
            <Message texte={modification.error ? messageErreur(modification.error) : null} ton='danger' />
            <Bouton compact titre='Enregistrer' chargement={modification.isPending} desactive={!telephoneValide(numero) || numero === actuel} surAppui={() => modification.mutate()} />
            <Bouton compact variante='discret' titre='Annuler' surAppui={() => setOuvert(false)} />
          </>
          )}
      {modification.isSuccess ? <Message texte='Numéro Orange Money enregistré.' ton='succes' /> : null}
    </Carte>
  )
}
