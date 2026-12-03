import { useTableauDeBord } from '../api/requetes'
import { messageErreur } from '../api/client'
import { Badge, Carte, Chargement, EnTeteCarte, Ligne, Message, Rangee, Separateur, Texte } from '../ui/composants'
import { drapeau, formaterNombre } from '../utils/format'

const nombre = (valeur: number | null | undefined) => (valeur === null || valeur === undefined ? '—' : formaterNombre(valeur, 0))
const pourcentage = (valeur: number | null | undefined) => (valeur === null || valeur === undefined ? '—' : `${formaterNombre(valeur, 1)} %`)

// Tableau de bord du support : d'abord ce qui demande une action, puis l'activité.
export function TableauDeBordSupport () {
  const tableau = useTableauDeBord(true)
  const donnees = tableau.data
  const aTraiter = donnees?.aTraiter
  // [singulier, pluriel] : « 1 alerte de fraude ouverte », « 2 alertes… ».
  const urgences: { libelles: [string, string]; valeur: number | null | undefined }[] = [
    { libelles: ['identité à vérifier', 'identités à vérifier'], valeur: aTraiter?.identitesAVerifier },
    { libelles: ['alerte de fraude ouverte', 'alertes de fraude ouvertes'], valeur: aTraiter?.alertesFraudeOuvertes },
    { libelles: ['numéro suspendu', 'numéros suspendus'], valeur: aTraiter?.numerosSuspendus },
    { libelles: ['installation à suivre', 'installations à suivre'], valeur: aTraiter?.installationsASuivre }
  ]
  return (
    <Carte accent>
      <EnTeteCarte icone='speedometer-outline' titre='Tableau de bord' />
      {tableau.isPending ? <Chargement /> : null}
      <Message texte={tableau.error ? messageErreur(tableau.error) : null} ton='danger' />
      {donnees
        ? (
          <>
            <Texte gras>À traiter</Texte>
            <Rangee>
              {urgences.map(({ libelles, valeur }) => (
                <Badge key={libelles[1]} texte={`${nombre(valeur)} ${(valeur ?? 0) > 1 ? libelles[1] : libelles[0]}`} ton={valeur ? 'alerte' : 'neutre'} />
              ))}
            </Rangee>
            {(aTraiter?.stocksCritiques || []).map((stock) => (
              <Texte key={stock.poolId} petit>{drapeau(stock.pays)} Stock {stock.pays} occupé à {pourcentage(stock.occupationPct)} (seuil {formaterNombre(stock.seuilPct, 0)} %){stock.reassort !== 'NONE' ? ' · réassort en cours' : ''}</Texte>
            ))}
            <Separateur />
            <Ligne libelle='Clients' valeur={`${nombre(donnees.clients.total)} · ${pourcentage(donnees.clients.tauxVerification)} vérifiés`} />
            <Ligne libelle='Forfaits actifs' valeur={`${nombre(donnees.forfaits.abonnementsActifs)} (${nombre(donnees.forfaits.mensuels)} au mois, ${nombre(donnees.forfaits.parVoyage)} au voyage)`} />
            <Ligne libelle='Voyages' valeur={`${nombre(donnees.voyages.enCours)} en cours · ${nombre(donnees.voyages.aVenir)} à venir`} />
            <Ligne libelle='Numéros actifs' valeur={`${nombre(donnees.numeros.actifs)} · ${nombre(donnees.numeros.enAttenteArrivee)} en attente d’arrivée`} />
            <Ligne libelle='Numéros en veille' valeur={`${nombre(donnees.numeros.enParking)} parqués · ${nombre(donnees.numeros.enQuarantaine)} en quarantaine · ${nombre(donnees.numeros.recyclables)} recyclables`} />
            <Ligne libelle='Prédictions confirmées' valeur={`${nombre(donnees.predictions.confirmees)} / ${nombre(donnees.predictions.total)} (${pourcentage(donnees.predictions.tauxReussite)})`} />
            <Ligne libelle='Conversions (30 jours)' valeur={`${nombre(donnees.conversions30Jours.total)} · ${nombre(donnees.conversions30Jours.signalees)} signalées`} />
          </>
          )
        : null}
    </Carte>
  )
}
