import type { Forfait, Utilisateur } from '../api/types'
import { Ligne } from '../ui/composants'
import { drapeau, formaterDate, formaterTelephone, nomPays } from '../utils/format'
import { libelleStatutResidence, prixForfait } from '../utils/profil'

// Informations déclarées du client (table users), pour lui-même (profil) et
// pour le support (fiche client) : statut et pays de vie, Orange Money,
// forfait, opérateur d'origine, ancienneté.
// avecForfait : faux quand le forfait a sa propre carte (profil).
export function LignesInformations ({ utilisateur, forfait, anciennete = true, avecForfait = true }: {
  utilisateur: Utilisateur
  forfait?: Forfait
  anciennete?: boolean
  avecForfait?: boolean
}) {
  const paysVie = utilisateur.current_residence_country
  const ailleurs = utilisateur.residence_status && utilisateur.residence_status !== 'RESIDENT'
  return (
    <>
      <Ligne libelle='Statut de résidence' valeur={libelleStatutResidence(utilisateur.residence_status)} />
      {ailleurs ? <Ligne libelle='Pays de vie actuel' valeur={paysVie ? `${drapeau(paysVie)} ${nomPays(paysVie)}` : 'Non précisé'} /> : null}
      <Ligne libelle='Orange Money' valeur={utilisateur.orange_money_account_id ? formaterTelephone(utilisateur.orange_money_account_id) : 'Aucun compte'} />
      {avecForfait
        ? <Ligne libelle='Forfait' valeur={forfait ? `${forfait.nom} · ${prixForfait(forfait)}` : utilisateur.plan_id ? 'Forfait inconnu' : 'Aucun'} />
        : null}
      <Ligne libelle='Opérateur d’origine' valeur={utilisateur.home_orange_affiliate || '—'} />
      {anciennete ? <Ligne libelle='Client depuis' valeur={formaterDate(utilisateur.created_at)} /> : null}
    </>
  )
}
