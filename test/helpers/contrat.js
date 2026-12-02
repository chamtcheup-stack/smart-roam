'use strict'

// ════════════════════════════════════════════════════════════
// Vérification de contrat : chaque réponse réelle de l'API est confrontée
// au schéma que docs/openapi.yaml déclare pour cette opération et ce statut.
//   - 2xx : schéma JSON obligatoire dans la spécification, puis respecté ;
//   - ≥ 400 : corps d'erreur standard (components.schemas.Erreur).
// La couverture indique quelles réponses documentées ont été vérifiées.
// ════════════════════════════════════════════════════════════

const fs = require('fs')
const path = require('path')
const YAML = require('yaml')
const Ajv2020 = require('ajv/dist/2020')

const METHODES = ['get', 'post', 'put', 'delete', 'patch']
const ID_SPEC = 'openapi'

const chargerSpecification = (racine) => YAML.parse(fs.readFileSync(path.join(racine, 'docs', 'openapi.yaml'), 'utf8'))

// Les références internes (#/components/…) sont rattachées au document complet.
const rattacherReferences = (noeud) => {
  if (Array.isArray(noeud)) return noeud.map(rattacherReferences)
  if (!noeud || typeof noeud !== 'object') return noeud
  return Object.fromEntries(Object.entries(noeud).map(([cle, valeur]) => [
    cle,
    cle === '$ref' && typeof valeur === 'string' && valeur.startsWith('#/') ? `${ID_SPEC}${valeur}` : rattacherReferences(valeur)
  ]))
}

const schemaJSON = (reponse) => reponse && reponse.content && reponse.content['application/json'] && reponse.content['application/json'].schema

const creerVerificateurContrat = (racine) => {
  const spec = chargerSpecification(racine)
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateSchema: false })
  ajv.addSchema(spec, ID_SPEC)

  // Chemin modèle → expression régulière ; les chemins sans paramètre passent en premier.
  const operations = []
  for (const [modele, item] of Object.entries(spec.paths)) {
    for (const methode of METHODES) {
      if (!item[methode]) continue
      operations.push({
        methode: methode.toUpperCase(),
        modele,
        parametres: (modele.match(/\{/g) || []).length,
        regex: new RegExp(`^${modele.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\?\{[^}]+\\?\}/g, '[^/]+')}$`),
        reponses: item[methode].responses || {}
      })
    }
  }
  operations.sort((a, b) => a.parametres - b.parametres)

  const validateurs = new Map()
  const valider = (cle, schema, corps) => {
    if (!validateurs.has(cle)) validateurs.set(cle, ajv.compile(rattacherReferences(schema)))
    const validateur = validateurs.get(cle)
    return validateur(corps) ? null : ajv.errorsText(validateur.errors, { separator: ' ; ' })
  }

  const problemes = []
  const couvertes = new Set()

  const verifier = (methode, chemin, statut, corps) => {
    const cheminSeul = chemin.split('?')[0]
    const operation = operations.find((o) => o.methode === methode && o.regex.test(cheminSeul))
    // Erreurs (y compris route inconnue) : corps standard { erreur, … }.
    if (statut >= 400) {
      const erreurs = valider('Erreur', spec.components.schemas.Erreur, corps)
      if (erreurs) problemes.push(`${methode} ${cheminSeul} ${statut} : corps d'erreur non conforme (${erreurs})`)
      return
    }
    if (!operation) {
      problemes.push(`${methode} ${cheminSeul} : opération absente de la spécification`)
      return
    }
    const nom = `${methode} ${operation.modele} ${statut}`
    const schema = schemaJSON(operation.reponses[String(statut)])
    if (!schema) {
      problemes.push(`${nom} : réponse sans schéma dans la spécification`)
      return
    }
    couvertes.add(nom)
    const erreurs = valider(nom, schema, corps)
    if (erreurs) problemes.push(`${nom} : ${erreurs}`)
  }

  // Réponses 2xx documentées avec un schéma JSON (à couvrir par les tests).
  const reponsesDocumentees = operations.flatMap((operation) => Object.entries(operation.reponses)
    .filter(([statut, reponse]) => statut.startsWith('2') && schemaJSON(reponse))
    .map(([statut]) => `${operation.methode} ${operation.modele} ${statut}`))

  return { verifier, problemes, couvertes, reponsesDocumentees }
}

module.exports = { creerVerificateurContrat }
