import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { ErreurApi, messageErreur } from '../../api/client'
import { useForfaits, usePays } from '../../api/requetes'
import { api, type StatutResidence } from '../../api/services'
import { CarteForfait } from '../../composants/CarteForfait'
import { useSession } from '../../session/SessionContext'
import { Bouton, Carte, Champ, ChampCode, Chargement, EnTeteCarte, Ecran, Ligne, Message, Puces, Texte, Titre } from '../../ui/composants'
import { espace } from '../../ui/theme'
import { drapeau, formaterTelephone, nomPays, normaliserTelephone, telephoneValide } from '../../utils/format'
import { verifierNouveauPin } from '../../utils/pin'
import { forfaitParDefaut, libelleStatutResidence, normaliserNom, prixForfait, STATUTS_RESIDENCE, verifierNom } from '../../utils/profil'

type Etape = 'informations' | 'forfait' | 'code' | 'pin'

// Champ en erreur renvoyé par le serveur → étape où le corriger.
const ETAPE_DU_CHAMP: Record<string, Etape> = {
  displayName: 'informations',
  phoneNumber: 'informations',
  countryResidence: 'informations',
  residenceStatus: 'informations',
  currentResidenceCountry: 'informations',
  orangeMoneyAccountId: 'informations',
  planId: 'forfait',
  otpCode: 'code',
  pin: 'pin'
}

const AUTRE_PAYS = 'AUTRE'

// Création de compte : toutes les informations du client (table users), le
// forfait, le code SMS puis le PIN. Le compte n'est enregistré qu'à la fin,
// complet, en un seul appel : ensuite, le numéro et le PIN suffisent.
export default function Inscription () {
  const { ouvrirSession, mode } = useSession()
  const pays = usePays()
  const forfaits = useForfaits()
  const [etape, setEtape] = useState<Etape>('informations')
  const [nom, setNom] = useState('')
  const [telephone, setTelephone] = useState('')
  const [paysResidence, setPaysResidence] = useState<string | null>(null)
  const [statut, setStatut] = useState<StatutResidence>('RESIDENT')
  const [paysVie, setPaysVie] = useState<string | null>(null)
  const [orangeMoney, setOrangeMoney] = useState('')
  const [planChoisi, setPlanChoisi] = useState<string | null>(null)
  // Numéro auquel le dernier code a été envoyé : inutile d'en redemander un pour le même numéro.
  const [numeroDuCode, setNumeroDuCode] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [codeDemo, setCodeDemo] = useState<string | null>(null)
  const [codeDansJournal, setCodeDansJournal] = useState(false)
  // SMS simulé (service payant non activé) : le serveur renvoie le code à afficher.
  const [codeSimule, setCodeSimule] = useState<string | null>(null)
  const [pin, setPin] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [erreur, setErreur] = useState<string | null>(null)
  const [dejaInscrit, setDejaInscrit] = useState(false)
  const [envoi, setEnvoi] = useState(false)

  const listePays = pays.data?.pays || []
  const catalogue = forfaits.data || []
  const avecForfaits = catalogue.length > 0
  const forfait = catalogue.find((f) => f.id === planChoisi) ?? forfaitParDefaut(catalogue)

  const numero = normaliserTelephone(telephone)
  const numeroOrangeMoney = orangeMoney.trim() ? normaliserTelephone(orangeMoney) : null
  const resident = statut === 'RESIDENT'
  const erreurNom = nom.trim() ? verifierNom(nom) : null
  const erreurOrangeMoney = numeroOrangeMoney && !telephoneValide(numeroOrangeMoney) ? 'Format attendu : +indicatif suivi du numéro' : null
  // Forfait payant : prélevé par Orange Money, le numéro du porte-monnaie est requis.
  const orangeMoneyManquant = Boolean(forfait && forfait.prix > 0 && !numeroOrangeMoney)
  const informationsValides = verifierNom(nom) === null && telephoneValide(numero) && paysResidence !== null &&
    (resident || paysVie !== null) && !erreurOrangeMoney && (etape !== 'forfait' || !orangeMoneyManquant)
  const codeDejaRecu = numeroDuCode === numero
  const erreurPin = pin.length === 4 ? verifierNouveauPin(pin, confirmation) : null
  const pinValide = pin.length === 4 && confirmation === pin && !erreurPin
  const libellePays = (code: string | null) => listePays.find((p) => p.code === code)?.nom ?? nomPays(code)
  const numeroEtape = { informations: 1, forfait: 2, code: avecForfaits ? 3 : 2, pin: avecForfaits ? 4 : 3 }[etape]

  const allerA = (suivante: Etape) => {
    setErreur(null)
    setDejaInscrit(false)
    setEtape(suivante)
  }

  const executer = async (action: () => Promise<void>) => {
    setErreur(null)
    setDejaInscrit(false)
    setEnvoi(true)
    try {
      await action()
    } catch (e) {
      setErreur(messageErreur(e))
      if (e instanceof ErreurApi) {
        setDejaInscrit(e.statut === 409)
        const champ = typeof e.details.champ === 'string' ? e.details.champ : ''
        const etapeACorriger = ETAPE_DU_CHAMP[champ]
        if (etapeACorriger === 'code') setCode('')
        if (etapeACorriger) setEtape(etapeACorriger)
      }
    } finally {
      setEnvoi(false)
    }
  }

  // Code SMS : prouve que vous possédez ce numéro (déjà reçu pour ce numéro : on le réutilise).
  const versCode = () => {
    if (codeDejaRecu) {
      allerA('code')
      return
    }
    void executer(async () => {
      const reponse = await api.demanderCode(numero, 'INSCRIPTION')
      setNumeroDuCode(numero)
      setCodeDemo(reponse.codeDemo || null)
      setCodeDansJournal(Boolean(reponse.codeDansJournalServeur))
      setCodeSimule(reponse.codeSimule || null)
      setCode(reponse.codeDemo || reponse.codeSimule || '')
      setEtape('code')
    })
  }

  // Enregistrement du compte complet, puis ouverture de la session.
  const creerCompte = () => executer(async () => {
    if (!paysResidence) return
    const reponse = await api.inscription({
      phoneNumber: numero,
      countryResidence: paysResidence,
      displayName: normaliserNom(nom),
      residenceStatus: statut,
      ...(!resident && paysVie && paysVie !== AUTRE_PAYS ? { currentResidenceCountry: paysVie } : {}),
      ...(numeroOrangeMoney ? { orangeMoneyAccountId: numeroOrangeMoney } : {}),
      ...(forfait ? { planId: forfait.id } : {}),
      pin,
      ...(code ? { otpCode: code } : {})
    })
    await ouvrirSession(reponse)
    router.replace('/')
  })

  const versConnexion = dejaInscrit
    ? <Bouton titre='Se connecter avec ce numéro' icone='log-in-outline' variante='secondaire' surAppui={() => router.replace({ pathname: '/connexion', params: { telephone } })} />
    : null
  const boutonCode = (titre: string) => codeDejaRecu
    ? <Bouton titre='Continuer' icone='arrow-forward' surAppui={versCode} desactive={!informationsValides} />
    : <Bouton titre={titre} icone='chatbubble-ellipses-outline' surAppui={versCode} chargement={envoi} desactive={!informationsValides} />

  return (
    <Ecran enTeteNavigation>
      <Texte secondaire>Étape {numeroEtape} sur {avecForfaits ? 4 : 3}</Texte>

      {etape === 'informations'
        ? (
          <>
            <Titre niveau={2}>Vos informations</Titre>
            {mode === 'demo'
              ? <Message texte='Mode démo : le compte est enregistré dans la base de démonstration, effacée quand le serveur s’arrête.' ton='primaire' />
              : <Texte secondaire>Elles sont enregistrées avec votre compte. Ensuite, votre numéro et votre PIN suffiront pour vous connecter.</Texte>}
            <Champ
              libelle='Prénom et nom'
              value={nom}
              onChangeText={setNom}
              autoCapitalize='words'
              autoComplete='name'
              textContentType='name'
              maxLength={60}
              placeholder='Awa Ngono'
              erreur={erreurNom}
              aide='Présenté à vos correspondants à l’étranger, si vous l’acceptez.'
            />
            <Champ
              libelle='Numéro de téléphone'
              value={telephone}
              onChangeText={setTelephone}
              keyboardType='phone-pad'
              autoComplete='tel'
              textContentType='telephoneNumber'
              placeholder='+225 07 00 00 00 03'
              erreur={telephone && !telephoneValide(numero) ? 'Format attendu : +indicatif suivi du numéro' : null}
            />
            {pays.isPending
              ? <Chargement texte='Chargement des pays…' />
              : (
                <Puces
                  libelle='Pays de résidence'
                  valeur={paysResidence}
                  surChoix={(choix) => {
                    setPaysResidence(choix)
                    if (paysVie === choix) setPaysVie(null)
                  }}
                  options={listePays.map((p) => ({ valeur: p.code, texte: `${drapeau(p.code)} ${p.nom}` }))}
                />
                )}
            <Message texte={pays.error ? messageErreur(pays.error) : null} ton='danger' />
            <Puces libelle='Statut de résidence' valeur={statut} surChoix={setStatut} options={STATUTS_RESIDENCE} />
            <Texte petit secondaire>{STATUTS_RESIDENCE.find((s) => s.valeur === statut)?.aide}</Texte>
            {!resident
              ? (
                <Puces
                  libelle='Pays où vous vivez actuellement'
                  valeur={paysVie}
                  surChoix={setPaysVie}
                  options={[
                    ...listePays.filter((p) => p.code !== paysResidence).map((p) => ({ valeur: p.code, texte: `${drapeau(p.code)} ${p.nom}` })),
                    { valeur: AUTRE_PAYS, texte: statut === 'DIGITAL_NOMAD' ? 'Pas de pays fixe' : 'Autre pays' }
                  ]}
                />
                )
              : null}
            <Champ
              libelle={forfait && forfait.prix > 0 ? 'Numéro Orange Money' : 'Numéro Orange Money (facultatif)'}
              value={orangeMoney}
              onChangeText={setOrangeMoney}
              keyboardType='phone-pad'
              placeholder='+225 07 00 00 00 03'
              erreur={erreurOrangeMoney}
              aide='Laissez vide si vous n’avez pas de compte Orange Money.'
            />
            {telephoneValide(numero) && numeroOrangeMoney !== numero
              ? <Bouton titre='Utiliser mon numéro de téléphone' variante='discret' compact surAppui={() => setOrangeMoney(telephone)} />
              : null}
            <Message texte={erreur} ton='danger' />
            {versConnexion}
            {avecForfaits
              ? <Bouton titre='Continuer' icone='arrow-forward' surAppui={() => allerA('forfait')} desactive={!informationsValides} />
              : boutonCode('Recevoir le code par SMS')}
          </>
          )
        : null}

      {etape === 'forfait'
        ? (
          <>
            <Titre niveau={2}>Votre forfait</Titre>
            <Texte secondaire>Un forfait payant est réglé par Orange Money (paiements simulés : aucun débit réel).</Texte>
            {forfaits.isPending ? <Chargement texte='Chargement des forfaits…' /> : null}
            <View accessibilityRole='radiogroup' style={{ gap: espace.s }}>
              {catalogue.map((f) => (
                <CarteForfait key={f.id} forfait={f} choisi={f.id === forfait?.id} surChoix={() => setPlanChoisi(f.id)} />
              ))}
            </View>
            {forfait && forfait.prix > 0
              ? (
                <>
                  {orangeMoneyManquant ? <Message texte='Ce forfait est payé par Orange Money : indiquez votre numéro Orange Money.' ton='alerte' /> : null}
                  <Champ
                    libelle='Numéro Orange Money'
                    value={orangeMoney}
                    onChangeText={setOrangeMoney}
                    keyboardType='phone-pad'
                    placeholder='+225 07 00 00 00 03'
                    erreur={erreurOrangeMoney}
                  />
                  {telephoneValide(numero) && numeroOrangeMoney !== numero
                    ? <Bouton titre='Utiliser mon numéro de téléphone' variante='discret' compact surAppui={() => setOrangeMoney(telephone)} />
                    : null}
                </>
                )
              : null}
            <Message texte={erreur} ton='danger' />
            {boutonCode('Recevoir le code par SMS')}
            <Bouton titre='Modifier mes informations' variante='discret' surAppui={() => allerA('informations')} />
          </>
          )
        : null}

      {etape === 'code'
        ? (
          <>
            <Titre niveau={2}>Code reçu par SMS</Titre>
            <Texte secondaire>Saisissez le code à 6 chiffres envoyé au {formaterTelephone(numero)}. Il est valable 5 minutes.</Texte>
            {codeDemo ? <Message texte={`Mode démo : aucun SMS n'est envoyé, votre code est ${codeDemo}.`} ton='primaire' /> : null}
            {codeSimule ? <Message texte={`SMS simulé (l’envoi de SMS est payant et n’est pas activé) : votre code est ${codeSimule}.`} ton='primaire' /> : null}
            {codeDansJournal
              ? <Message texte='Serveur de développement : aucun SMS n’est envoyé. Le code s’affiche dans le terminal du serveur, sur la ligne « SMS simulé ».' ton='info' />
              : null}
            <ChampCode libelle='Code de vérification' valeur={code} surChangement={setCode} longueur={6} masque={false} autoFocus />
            <Message texte={erreur} ton='danger' />
            <Bouton titre='Continuer' icone='arrow-forward' surAppui={() => allerA('pin')} desactive={code.length !== 6} />
            <Bouton titre='Modifier mes informations' variante='discret' surAppui={() => allerA('informations')} />
          </>
          )
        : null}

      {etape === 'pin'
        ? (
          <>
            <Titre niveau={2}>Votre code PIN</Titre>
            <Texte secondaire>Il protège vos connexions et confirme vos opérations sensibles. Ne le communiquez à personne.</Texte>
            <ChampCode libelle='Nouveau PIN' valeur={pin} surChangement={setPin} autoFocus />
            <ChampCode libelle='Confirmez le PIN' valeur={confirmation} surChangement={setConfirmation} erreur={erreurPin} />
            <Carte>
              <EnTeteCarte
                icone='person-outline'
                titre='Vos informations'
                droite={<Bouton titre='Modifier' variante='discret' compact surAppui={() => allerA('informations')} />}
              />
              <Ligne libelle='Prénom et nom' valeur={normaliserNom(nom)} />
              <Ligne libelle='Téléphone' valeur={formaterTelephone(numero)} />
              <Ligne libelle='Pays de résidence' valeur={`${drapeau(paysResidence)} ${libellePays(paysResidence)}`} />
              <Ligne libelle='Statut de résidence' valeur={libelleStatutResidence(statut)} />
              {!resident
                ? <Ligne libelle='Pays de vie actuel' valeur={paysVie && paysVie !== AUTRE_PAYS ? `${drapeau(paysVie)} ${libellePays(paysVie)}` : 'Non précisé'} />
                : null}
              <Ligne libelle='Orange Money' valeur={numeroOrangeMoney ? formaterTelephone(numeroOrangeMoney) : 'Aucun compte'} />
              {forfait ? <Ligne libelle='Forfait' valeur={`${forfait.nom} · ${prixForfait(forfait)}`} /> : null}
            </Carte>
            <Message texte={erreur} ton='danger' />
            {versConnexion}
            <Bouton titre='Créer mon compte' icone='checkmark' surAppui={creerCompte} chargement={envoi} desactive={!pinValide} />
          </>
          )
        : null}
    </Ecran>
  )
}
