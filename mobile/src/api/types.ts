// Types des données de l'API : tous tirés de docs/openapi.yaml via
// src/api/schema.d.ts (généré par « npm run types:api »). Une évolution de la
// spécification se répercute ici à la compilation ; ne rien redéfinir à la main.
import type { components } from './schema'

type Schemas = components['schemas']

// Comptes et sessions
export type Role = Schemas['Role']
export type StatutKYC = Schemas['StatutKYC']
export type Utilisateur = Schemas['Utilisateur']
export type Jetons = Schemas['Jetons']
export type ReponseConnexion = Schemas['ReponseConnexion']
export type ReponseOtp = Schemas['ReponseOtp']
export type Verrouillage = Schemas['Verrouillage']
export type FicheClient = Schemas['FicheClient']
export type PreparationMFA = Schemas['PreparationMFA']
export type Notification = Schemas['Notification']
export type TypeNotification = Notification['type']

// Référentiel
export type Pays = Schemas['Pays']
export type Forfait = Schemas['Forfait']
export type Abonnement = Schemas['Abonnement']
export type DeclarationResidence = Schemas['DeclarationResidence']
export type Page = Schemas['Page']

// Voyages, numéros, renvois, eSIM
export type StatutNumero = Schemas['StatutNumero']
export type NumeroVirtuel = Schemas['NumeroVirtuel']
export type StatutVoyage = Schemas['StatutVoyage']
export type Declaration = Schemas['Declaration']
export type VoyageHistorique = Schemas['VoyageHistorique']
export type Suggestion = Schemas['Suggestion']
export type ReponseSuggestion = Schemas['ReponseSuggestion']
export type SignauxBruts = Schemas['SignauxBruts']
export type ResultatArrivee = Schemas['ResultatArrivee']
export type Condition = Schemas['Condition']
export type ActionRenvoi = Schemas['ActionRenvoi']
export type RegleRenvoi = Schemas['RegleRenvoi']
export type Esim = Schemas['Esim']
export type ReponseCoffre = Schemas['ReponseCoffre']
export type ContenuCoffre = ReponseCoffre['contenu']

// Profil miroir et consentements
export type ProfilMiroir = Schemas['ProfilMiroir']
export type Consentement = Schemas['ConsentementEtat']

// Argent
export type Corridor = Schemas['Corridor']
export type Devis = Schemas['Devis']
export type Transaction = Schemas['Transaction']
export type Paiement = Schemas['Paiement']

// Exploitation (support)
export type Pool = Schemas['Pool']
export type LigneJIT = Schemas['LigneJIT']
export type AlerteFraude = Schemas['AlerteFraude']
export type TableauDeBord = Schemas['TableauDeBord']
export type StockCritique = Schemas['StockCritique']

// Mode démo
export type CompteDemo = Schemas['CompteDemo']
export type InfoDemo = Schemas['InfoDemo']
export type SimulationSignaux = Schemas['SimulationSignaux']
export type ResultatAppel = Schemas['ResultatAppel']
export type EtatDemo = Schemas['EtatDemo']
