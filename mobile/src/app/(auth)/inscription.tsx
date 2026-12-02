import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useState } from 'react'
import { ErreurApi, messageErreur } from '../../api/client'
import { api, type StatutResidence } from '../../api/services'
import { useSession } from '../../session/SessionContext'
import { Bouton, Carte, Champ, ChampCode, Chargement, EnTeteCarte, Ecran, Ligne, Message, Puces, Texte, Titre } from '../../ui/composants'
import { drapeau, formaterTelephone, nomPays, normaliserTelephone, telephoneValide } from '../../utils/format'
import { verifierNouveauPin } from '../../utils/pin'
import { libelleStatutResidence, normaliserNom, STATUTS_RESIDENCE, verifierNom } from '../../utils/profil'

type Etape = 'informations' | 'code' | 'pin'

// Champ en erreur renvoyé par le serveur → étape où le corriger.
const ETAPE_DU_CHAMP: Record<string, Etape> = {
  displayName: 'informations',
  phoneNumber: 'informations',
  countryResidence: 'informations',
  residenceStatus: 'informations',
  otpCode: 'code',
  pin: 'pin'
}

// Création de compte : toutes les informations du client (table users), le
// code SMS puis le PIN. Le compte n'est enregistré qu'à la fin, complet, en un
// seul appel : ensuite, le numéro et le PIN suffisent pour se reconnecter.
export default function Inscription () {
  const { ouvrirSession, mode } = useSession()
  const pays = useQuery({ queryKey: ['pays'], queryFn: api.pays, staleTime: 5 * 60_000 })
  const [etape, setEtape] = useState<Etape>('informations')
  const [nom, setNom] = useState('')
  const [telephone, setTelephone] = useState('')
  const [paysResidence, setPaysResidence] = useState<string | null>(null)
  const [statut, setStatut] = useState<StatutResidence>('RESIDENT')
  // Numéro auquel le dernier code a été envoyé : inutile d'en redemander un pour le même numéro.
  const [numeroDuCode, setNumeroDuCode] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [codeDemo, setCodeDemo] = useState<string | null>(null)
  const [codeDansJournal, setCodeDansJournal] = useState(false)
  const [pin, setPin] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [erreur, setErreur] = useState<string | null>(null)
  const [dejaInscrit, setDejaInscrit] = useState(false)
  const [envoi, setEnvoi] = useState(false)

  const numero = normaliserTelephone(telephone)
  const erreurNom = nom.trim() ? verifierNom(nom) : null
  const informationsValides = verifierNom(nom) === null && telephoneValide(numero) && paysResidence !== null
  const codeDejaRecu = numeroDuCode === numero
  const erreurPin = pin.length === 4 ? verifierNouveauPin(pin, confirmation) : null
  const pinValide = pin.length === 4 && confirmation === pin && !erreurPin
  const libellePays = pays.data?.pays.find((p) => p.code === paysResidence)?.nom ?? nomPays(paysResidence)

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

  // 1 → 2. Code SMS : prouve que vous possédez ce numéro.
  const demanderCode = () => executer(async () => {
    const reponse = await api.demanderCode(numero, 'INSCRIPTION')
    setNumeroDuCode(numero)
    setCodeDemo(reponse.codeDemo || null)
    setCodeDansJournal(Boolean(reponse.codeDansJournalServeur))
    setCode(reponse.codeDemo || '')
    setEtape('code')
  })

  // 3. Enregistrement du compte complet, puis ouverture de la session.
  const creerCompte = () => executer(async () => {
    if (!paysResidence) return
    const reponse = await api.inscription({
      phoneNumber: numero,
      countryResidence: paysResidence,
      displayName: normaliserNom(nom),
      residenceStatus: statut,
      pin,
      ...(code ? { otpCode: code } : {})
    })
    await ouvrirSession(reponse)
    router.replace('/')
  })

  const versConnexion = dejaInscrit
    ? <Bouton titre='Se connecter avec ce numéro' icone='log-in-outline' variante='secondaire' surAppui={() => router.replace({ pathname: '/connexion', params: { telephone } })} />
    : null

  return (
    <Ecran enTeteNavigation>
      <Texte secondaire>Étape {etape === 'informations' ? 1 : etape === 'code' ? 2 : 3} sur 3</Texte>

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
                  surChoix={setPaysResidence}
                  options={(pays.data?.pays || []).map((p) => ({ valeur: p.code, texte: `${drapeau(p.code)} ${p.nom}` }))}
                />
                )}
            <Message texte={pays.error ? messageErreur(pays.error) : null} ton='danger' />
            <Puces libelle='Statut de résidence' valeur={statut} surChoix={setStatut} options={STATUTS_RESIDENCE} />
            <Texte petit secondaire>Non-résident : vous séjournez dans ce pays pour un temps (études, mission…).</Texte>
            <Message texte={erreur} ton='danger' />
            {versConnexion}
            {codeDejaRecu
              ? <Bouton titre='Continuer' icone='arrow-forward' surAppui={() => allerA('code')} desactive={!informationsValides} />
              : <Bouton titre='Recevoir le code par SMS' icone='chatbubble-ellipses-outline' surAppui={demanderCode} chargement={envoi} desactive={!informationsValides} />}
          </>
          )
        : null}

      {etape === 'code'
        ? (
          <>
            <Titre niveau={2}>Code reçu par SMS</Titre>
            <Texte secondaire>Saisissez le code à 6 chiffres envoyé au {formaterTelephone(numero)}. Il est valable 5 minutes.</Texte>
            {codeDemo ? <Message texte={`Mode démo : aucun SMS n'est envoyé, votre code est ${codeDemo}.`} ton='primaire' /> : null}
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
              <Ligne libelle='Pays de résidence' valeur={`${drapeau(paysResidence)} ${libellePays}`} />
              <Ligne libelle='Statut de résidence' valeur={libelleStatutResidence(statut)} />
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
