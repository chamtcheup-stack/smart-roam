// Vérifications du contrat à la compilation (aucun code exécuté) : chaque ligne
// précédée de « @ts-expect-error » DOIT être refusée par le compilateur, sinon
// « npm run typecheck » échoue. Elles prouvent que l'application ne peut pas
// appeler l'API autrement que ne le décrit docs/openapi.yaml.
import type { ArgumentsAppel, Chemin, MethodesDe, ReponseAppel } from './contrat'

// Opérations : chemins et méthodes de la spécification uniquement
export const cheminValide: Chemin = '/api/users/{userId}/numbers'
// @ts-expect-error — chemin absent de la spécification
export const cheminInvalide: Chemin = '/api/utilisateurs'
export const methodeValide: MethodesDe<'/api/users/{userId}'> = 'delete'
// @ts-expect-error — POST n'existe pas sur /api/users/{userId}
export const methodeInvalide: MethodesDe<'/api/users/{userId}'> = 'post'

// Paramètres d'URL obligatoires, nommés comme dans la spécification
export const avecParametres: ArgumentsAppel<'/api/users/{userId}/numbers', 'get'> = [{ parametres: { userId: 'u1' } }]
// @ts-expect-error — paramètre {userId} manquant
export const sansParametres: ArgumentsAppel<'/api/users/{userId}/numbers', 'get'> = [{}]

// Corps de requête conforme
export const corpsValide: ArgumentsAppel<'/api/auth/otp', 'post'> = [{ corps: { phoneNumber: '+33600000000', motif: 'INSCRIPTION' } }]
// @ts-expect-error — motif inconnu de la spécification
export const corpsInvalide: ArgumentsAppel<'/api/auth/otp', 'post'> = [{ corps: { phoneNumber: '+33600000000', motif: 'AUTRE' } }]

// Réponses typées par la spécification
export const reponseValide: ReponseAppel<'/api/pays', 'get'> = {
  pays: [{
    code: 'FR', nom: 'France', numerosDisponibles: true, zoneRoaming: null, devise: 'EUR', esimDisponible: true,
    regulateur: 'ARCEP', piecesKyc: ['Passeport'], piecesKycParDefaut: false, remarquesKyc: null
  }],
  total: 1
}
export const reponseInvalide: ReponseAppel<'/api/pays', 'get'> = {
  // @ts-expect-error — numerosDisponibles est un booléen
  pays: [{ code: 'FR', nom: 'France', numerosDisponibles: 'oui', zoneRoaming: null, devise: 'EUR', esimDisponible: true, regulateur: null, piecesKyc: [], piecesKycParDefaut: true, remarquesKyc: null }],
  total: 1
}
