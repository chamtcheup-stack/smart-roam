import type { paths } from './schema'

// ════════════════════════════════════════════════════════════
// Contrat de l'API, déduit de docs/openapi.yaml (src/api/schema.d.ts est
// généré par « npm run types:api », jamais modifié à la main).
// Un appel désigne une opération par son chemin modèle et sa méthode, tels
// qu'ils figurent dans la spécification : le compilateur vérifie que
// l'opération existe, que les paramètres d'URL et le corps sont conformes,
// et donne le type exact de la réponse.
// ════════════════════════════════════════════════════════════

export type Chemin = keyof paths
type MethodeHTTP = 'get' | 'post' | 'put' | 'delete'

// Méthodes documentées pour un chemin (les autres valent « never » dans le schéma).
export type MethodesDe<C extends Chemin> = { [M in MethodeHTTP]-?: undefined extends paths[C][M] ? never : M }[MethodeHTTP]

type Operation<C extends Chemin, M extends MethodesDe<C>> = NonNullable<paths[C][M]>

type ContenuJSON<T> = T extends { content: { 'application/json': infer C } } ? C : never

// Corps de la réponse de succès (200 ou 201).
export type ReponseDe<O> = O extends { responses: infer R } ? ContenuJSON<R[Extract<keyof R, 200 | 201>]> : never

// Paramètres d'URL ({userId}…) : never si le chemin n'en a pas.
type ParametresCheminDe<O> = O extends { parameters: { path: infer P } } ? P : never

type RequeteDe<O> = O extends { parameters: { query?: infer Q } } ? NonNullable<Q> : never

// Corps de la requête documenté ; aucun corps attendu → objet vide accepté.
type CorpsDe<O> = O extends { requestBody?: infer R }
  ? [NonNullable<R>] extends [never]
      ? Record<string, never>
      : NonNullable<R> extends { content: { 'application/json': infer B } } ? B : Record<string, never>
  : Record<string, never>

type OptionsCommunes<O> = {
  corps?: CorpsDe<O>
  requete?: RequeteDe<O>
  // Jeton explicite (jeton sensible après confirmation du PIN) : pas de renouvellement.
  jeton?: string | null
  authentifie?: boolean
  entetes?: Record<string, string>
}

export type OptionsAppel<O> = [ParametresCheminDe<O>] extends [never]
  ? OptionsCommunes<O>
  : OptionsCommunes<O> & { parametres: ParametresCheminDe<O> }

// Options obligatoires dès que le chemin a des paramètres.
export type ArgumentsAppel<C extends Chemin, M extends MethodesDe<C>> = [ParametresCheminDe<Operation<C, M>>] extends [never]
  ? [options?: OptionsAppel<Operation<C, M>>]
  : [options: OptionsAppel<Operation<C, M>>]

export type ReponseAppel<C extends Chemin, M extends MethodesDe<C>> = ReponseDe<Operation<C, M>>

// /api/users/{userId}/numbers + { userId } + { limit: 100 } → /api/users/…/numbers?limit=100
export const construireChemin = (
  modele: string,
  parametres: Record<string, string | number> = {},
  requete: Record<string, string | number | boolean | undefined | null> = {}
): string => {
  const chemin = modele.replace(/\{([^}]+)\}/g, (_, nom: string) => {
    const valeur = parametres[nom]
    if (valeur === undefined || valeur === null || valeur === '') throw new Error(`Paramètre d'URL manquant : ${nom} (${modele})`)
    return encodeURIComponent(String(valeur))
  })
  const recherche = Object.entries(requete)
    .filter(([, valeur]) => valeur !== undefined && valeur !== null && valeur !== '')
    .map(([cle, valeur]) => `${encodeURIComponent(cle)}=${encodeURIComponent(String(valeur))}`)
    .join('&')
  return recherche ? `${chemin}?${recherche}` : chemin
}
