import { creerClient, type Methode } from './client'
import { construireChemin, type ArgumentsAppel, type Chemin, type MethodesDe, type ReponseAppel } from './contrat'
import type { components } from './schema'
import type { Condition, ActionRenvoi, Jetons, SignauxBruts, StatutKYC } from './types'

// ── Pont entre le client HTTP et la session (mis à jour par SessionProvider) ──
const pont = {
  base: '',
  jetons: { acces: null as string | null, renouvellement: null as string | null },
  enregistrerJetons: async (_jetons: Jetons): Promise<void> => {},
  surSessionExpiree: (): void => {}
}

// Les requêtes attendent la première adresse de serveur fournie par la session.
let signalerBasePrete: () => void = () => {}
const basePrete = new Promise<void>((resolve) => {
  signalerBasePrete = resolve
})

export const configurerPont = (valeurs: Partial<typeof pont>) => {
  Object.assign(pont, valeurs)
  if (valeurs.base) signalerBasePrete()
}

const client = creerClient({
  obtenirBase: () => pont.base,
  attendreBase: () => basePrete,
  obtenirJetons: () => pont.jetons,
  enregistrerJetons: (jetons) => pont.enregistrerJetons(jetons),
  surSessionExpiree: () => pont.surSessionExpiree()
})

type OptionsInternes = {
  parametres?: Record<string, string | number>
  requete?: Record<string, string | number | boolean | undefined | null>
  corps?: unknown
  jeton?: string | null
  authentifie?: boolean
  entetes?: Record<string, string>
}

// Appel d'une opération de docs/openapi.yaml, désignée par son chemin modèle et
// sa méthode : opération, paramètres, corps et réponse vérifiés à la compilation.
const appelApi = <C extends Chemin, M extends MethodesDe<C>>(chemin: C, methode: M, ...[options]: ArgumentsAppel<C, M>): Promise<ReponseAppel<C, M>> => {
  const { parametres, requete, corps, jeton, authentifie, entetes } = (options || {}) as OptionsInternes
  return client.executer<ReponseAppel<C, M>>(construireChemin(chemin, parametres, requete), {
    methode: methode.toUpperCase() as Methode,
    ...(corps !== undefined ? { corps } : {}),
    ...(jeton !== undefined ? { jeton } : {}),
    ...(authentifie !== undefined ? { authentifie } : {}),
    ...(entetes ? { entetes } : {})
  })
}

const publique = { authentifie: false } as const
const idempotent = (cle: string) => ({ 'Idempotency-Key': cle })

export type DemandeConversion = components['schemas']['DemandeConversion']
export type DemandeInscription = components['schemas']['Inscription']
export type StatutResidence = NonNullable<DemandeInscription['residenceStatus']>
export type StatutKYCLocal = components['schemas']['DeclarationResidence']['kyc_local_status']
type CorpsRegle = { numberId: string; triggerCondition: Condition; action: ActionRenvoi; targetNumber?: string; priority?: number }
type ModificationRegle = { triggerCondition?: Condition; action?: ActionRenvoi; targetNumber?: string | null; priority?: number; isActive?: boolean }

export const api = {
  // ── Serveur ──
  sante: () => appelApi('/api/health', 'get', publique),
  pays: () => appelApi('/api/pays', 'get', publique),
  forfaits: () => appelApi('/api/forfaits', 'get', publique),
  infoDemo: () => appelApi('/api/demo', 'get', publique),

  // ── Compte ──
  demanderCode: (phoneNumber: string, motif: 'INSCRIPTION' | 'PIN_OUBLIE') =>
    appelApi('/api/auth/otp', 'post', { ...publique, corps: { phoneNumber, motif } }),
  // platform : système du téléphone, enregistré avec l'appareil (anti-fraude).
  // codeMfa : code de l'application d'authentification (double authentification activée).
  connexion: (phoneNumber: string, pin: string, deviceId: string, platform?: 'ios' | 'android' | 'web', codeMfa?: string) =>
    appelApi('/api/auth/login', 'post', { ...publique, corps: { phoneNumber, pin, deviceId, ...(platform ? { platform } : {}), ...(codeMfa ? { codeMfa } : {}) } }),
  // Compte enregistré complet (informations du client et PIN) en un seul appel.
  inscription: (demande: DemandeInscription) =>
    appelApi('/api/users/register', 'post', { ...publique, corps: demande }),
  pinOublie: (phoneNumber: string, otpCode: string, nouveauPin: string) =>
    appelApi('/api/auth/pin-oublie', 'post', { ...publique, corps: { phoneNumber, otpCode, nouveauPin } }),
  creerPin: (pin: string, jeton?: string) =>
    appelApi('/api/security/pin/create', 'post', { corps: { pin }, ...(jeton ? { jeton } : {}) }),
  changerPin: (ancienPin: string, pin: string) =>
    appelApi('/api/security/pin/create', 'post', { corps: { ancienPin, pin } }),
  verifierPin: (pin: string) => appelApi('/api/security/pin/verify', 'post', { corps: { pin } }),
  deconnexion: (refreshToken: string | null) =>
    appelApi('/api/auth/logout', 'post', { corps: refreshToken ? { refreshToken } : {} }),
  deconnexionGlobale: () => appelApi('/api/auth/logout-all', 'post'),
  modifierNom: (userId: string, displayName: string) =>
    appelApi('/api/users/{userId}', 'put', { parametres: { userId }, corps: { displayName } }),
  // Compte Orange Money qui règle les forfaits payants et les conversions.
  modifierOrangeMoney: (userId: string, orangeMoneyAccountId: string) =>
    appelApi('/api/users/{userId}', 'put', { parametres: { userId }, corps: { orangeMoneyAccountId } }),
  // Photo de profil : image JPEG, PNG ou WebP en base64 (2 Mo au plus).
  changerPhoto: (userId: string, image: string) =>
    appelApi('/api/users/{userId}/photo', 'put', { parametres: { userId }, corps: { image } }),
  retirerPhoto: (userId: string) => appelApi('/api/users/{userId}/photo', 'delete', { parametres: { userId } }),
  // Centre de notifications et jeton push de l'appareil.
  notifications: (userId: string, nonLues = false) =>
    appelApi('/api/users/{userId}/notifications', 'get', { parametres: { userId }, requete: { limit: 50, ...(nonLues ? { nonLues: true } : {}) } }),
  marquerNotificationsLues: (userId: string, ids?: string[]) =>
    appelApi('/api/users/{userId}/notifications/lues', 'put', { parametres: { userId }, corps: ids ? { ids } : {} }),
  enregistrerJetonPush: (userId: string, pushToken: string | null, deviceId?: string) =>
    appelApi('/api/users/{userId}/push-token', 'put', { parametres: { userId }, corps: { pushToken, ...(deviceId ? { deviceId } : {}) } }),
  // Double authentification (application d'authentification, codes à 6 chiffres).
  preparerMFA: () => appelApi('/api/security/mfa/preparer', 'post'),
  activerMFA: (code: string) => appelApi('/api/security/mfa/activer', 'post', { corps: { code } }),
  desactiverMFA: (jetonSensible: string) => appelApi('/api/security/mfa/desactiver', 'post', { jeton: jetonSensible }),
  // Forfait et abonnement (subscription_plan, subscription).
  abonnement: (userId: string) => appelApi('/api/users/{userId}/abonnement', 'get', { parametres: { userId } }),
  modifierAbonnement: (userId: string, corps: { planId?: string; autoRenew?: boolean }) =>
    appelApi('/api/users/{userId}/abonnement', 'put', { parametres: { userId }, corps }),
  // Lieu de vie et installations à l'étranger (residence_declaration).
  residence: (userId: string) => appelApi('/api/users/{userId}/residence', 'get', { parametres: { userId } }),
  declarerResidence: (userId: string, corps: { residenceStatus: StatutResidence; currentResidenceCountry?: string }) =>
    appelApi('/api/users/{userId}/residence', 'post', { parametres: { userId }, corps }),
  // Opération sensible : jeton obtenu par confirmation du PIN.
  supprimerCompte: (userId: string, jetonSensible: string) =>
    appelApi('/api/users/{userId}', 'delete', { parametres: { userId }, jeton: jetonSensible }),

  // ── Voyages et numéros ──
  numeros: (userId: string) => appelApi('/api/users/{userId}/numbers', 'get', { parametres: { userId }, requete: { limit: 100 } }),
  declarations: (userId: string) => appelApi('/api/declarations/{userId}', 'get', { parametres: { userId }, requete: { limit: 50 } }),
  // esimPersonnelle : eSIM achetée ailleurs (mode BYOE), aucune eSIM locale fournie.
  declarer: (paysISO: string, dateDepart: string, dateRetour: string | null, cle: string, esim: { esimPersonnelle?: boolean; fournisseurEsim?: string } = {}) =>
    appelApi('/api/declarations/new', 'post', {
      corps: {
        paysISO,
        dateDepart,
        ...(dateRetour ? { dateRetour } : {}),
        ...(esim.esimPersonnelle ? { esimPersonnelle: true, ...(esim.fournisseurEsim ? { fournisseurEsim: esim.fournisseurEsim } : {}) } : {})
      },
      entetes: idempotent(cle)
    }),
  annulerDeclaration: (declarationId: string) =>
    appelApi('/api/declarations/{declarationId}/cancel', 'put', { parametres: { declarationId } }),
  // Coffre hors connexion : numéro, eSIM et nom affiché utilisables sans réseau.
  preparerCoffre: (declarationId: string, deviceId?: string) =>
    appelApi('/api/declarations/{declarationId}/coffre', 'post', { parametres: { declarationId }, corps: deviceId ? { deviceId } : {} }),
  historiqueVoyages: (userId: string) =>
    appelApi('/api/prediction/history/{userId}', 'get', { parametres: { userId }, requete: { limit: 50 } }),
  suggestion: () => appelApi('/api/prediction/suggest', 'post', { corps: {} }),
  retourSuggestion: (paysISO: string, acceptee: boolean) =>
    appelApi('/api/prediction/feedback', 'post', { corps: { paysISO, acceptee } }),
  envoyerSignaux: (signaux: SignauxBruts) => appelApi('/api/geolocalisation/arrivee', 'post', { corps: signaux }),

  // ── Renvoi d'appels ──
  regles: (userId: string) => appelApi('/api/forwarding/rules/{id}', 'get', { parametres: { id: userId }, requete: { limit: 200 } }),
  creerRegle: (corps: CorpsRegle) => appelApi('/api/forwarding/rules/create', 'post', { corps }),
  modifierRegle: (ruleId: string, champs: ModificationRegle) =>
    appelApi('/api/forwarding/rules/{id}', 'put', { parametres: { id: ruleId }, corps: champs }),
  supprimerRegle: (ruleId: string) => appelApi('/api/forwarding/rules/{id}', 'delete', { parametres: { id: ruleId } }),

  // ── eSIM et profil miroir ──
  esims: (userId: string) => appelApi('/api/esim/{userId}', 'get', { parametres: { userId }, requete: { limit: 100 } }),
  provisionnerEsim: (numberId: string, paysISO: string, plan: 'DAY' | 'WEEK' | 'MONTH', cle: string) =>
    appelApi('/api/esim/provision', 'post', { corps: { numberId, paysISO, plan }, entetes: idempotent(cle) }),
  synchroniserMiroir: (numberId: string) => appelApi('/api/mirror/sync', 'post', { corps: { numberId } }),
  consentements: (userId: string) =>
    appelApi('/api/mirror/consents/{userId}', 'get', { parametres: { userId }, requete: { limit: 100 } }),
  changerConsentement: (paysDestination: string, dataType: 'PROFILE' | 'AVATAR' | 'LOCATION' | 'TRANSACTION', isGranted: boolean) =>
    appelApi('/api/mirror/consent', 'post', { corps: { paysDestination, dataType, isGranted } }),

  // ── Argent ──
  corridors: () => appelApi('/api/currency/corridors', 'get'),
  devis: (demande: DemandeConversion) => appelApi('/api/currency/preview', 'post', { corps: demande }),
  confirmerConversion: (demande: DemandeConversion, jetonSensible: string, cle: string) =>
    appelApi('/api/currency/confirm', 'post', { corps: demande, jeton: jetonSensible, entetes: idempotent(cle) }),
  historiqueChange: (userId: string) =>
    appelApi('/api/currency/history/{userId}', 'get', { parametres: { userId }, requete: { limit: 50 } }),

  // ── Mode démo ──
  signauxDemo: (paysISO: string) => appelApi('/api/demo/signaux/{paysISO}', 'get', { ...publique, parametres: { paysISO } }),
  appelEntrant: (numberId: string, statutLigne: 'LIBRE' | 'OCCUPE' | 'SANS_REPONSE') =>
    appelApi('/api/demo/appel-entrant', 'post', { corps: { numberId, statutLigne } }),
  maintenanceDemo: () => appelApi('/api/demo/maintenance', 'post', publique),
  etatDemo: () => appelApi('/api/demo/etat', 'get', publique),
  reinitialiserDemo: () => appelApi('/api/demo/reinitialiser', 'post', publique),

  // ── Exploitation (ADMIN) ──
  pools: () => appelApi('/api/stock/pools', 'get', { requete: { limit: 100 } }),
  lancerJIT: () => appelApi('/api/stock/jit/run', 'post'),
  confirmerLivraison: (poolId: string, quantite: number) =>
    appelApi('/api/stock/reorder/{poolId}', 'put', { parametres: { poolId }, corps: { quantite } }),
  alertesFraude: (userId?: string) => appelApi('/api/security/fraud-alerts', 'get', { requete: { limit: 50, userId } }),
  resoudreAlerte: (alertId: string) =>
    appelApi('/api/security/fraud-alerts/{alertId}/resolve', 'put', { parametres: { alertId } }),
  suivreResidence: (userId: string, declarationId: string, corps: { kycLocalStatus?: StatutKYCLocal; billingTransferred?: boolean; orangeMoneyTransferred?: boolean }) =>
    appelApi('/api/users/{userId}/residence/{declarationId}', 'put', { parametres: { userId, declarationId }, corps }),
  rechercherClient: (telephone: string) => appelApi('/api/users', 'get', { requete: { telephone } }),
  ficheClient: (userId: string) => appelApi('/api/users/{userId}', 'get', { parametres: { userId } }),
  modifierKYC: (userId: string, kycStatus: StatutKYC) =>
    appelApi('/api/users/{userId}/kyc', 'put', { parametres: { userId }, corps: { kycStatus } }),
  debloquerCompte: (userId: string) => appelApi('/api/security/pin/unlock', 'post', { corps: { userId } }),
  numerosDe: (userId: string) => appelApi('/api/users/{userId}/numbers', 'get', { parametres: { userId }, requete: { limit: 100 } }),
  reactiverNumero: (numberId: string) =>
    appelApi('/api/security/numbers/{numberId}/reactivate', 'put', { parametres: { numberId } }),
  reinitialiserMFA: (userId: string) => appelApi('/api/security/mfa/reinitialiser', 'post', { corps: { userId } }),
  modifierPiecesKyc: (code: string, documents: string[], remarques?: string) =>
    appelApi('/api/pays/{code}/kyc', 'put', { parametres: { code }, corps: { documents, ...(remarques ? { remarques } : {}) } }),
  tableauDeBord: () => appelApi('/api/support/tableau-de-bord', 'get')
}

// Adresse complète d'un média servi par l'API (ex. photo « /api/medias/… ») ;
// une adresse déjà complète (https://…, data:…) est rendue telle quelle.
export const urlMedia = (chemin: string | null | undefined): string | null => {
  if (!chemin) return null
  return chemin.startsWith('/') ? `${pont.base}${chemin}` : chemin
}

export const renouvelerSession = client.renouveler
