'use strict'

// ════════════════════════════════════════════════════════════
// Base de données en mémoire imitant le client Supabase (sous-ensemble
// de PostgREST) : tables, filtres, insert/update/delete/upsert,
// single/maybeSingle, count/head, order/limit/range, or().
//
// Utilisée par le MODE DÉMO (aucune base réelle) et par les tests.
// Fidélité au schéma (facultative) : une colonne inconnue est refusée
// avec les codes d'erreur de PostgREST (42703 / PGRST204). Avec la
// photographie de la base réelle (database/schema_reel.json), ses règles
// s'appliquent aussi : valeurs autorisées (23514), champs obligatoires
// (23502), identifiants uuid (22P02), unicités et valeurs par défaut.
// ════════════════════════════════════════════════════════════

const crypto = require('crypto')

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Valeur par défaut PostgreSQL simple (littéral, now(), gen_random_uuid()) ;
// undefined pour une expression non reproduite.
const valeurParDefaut = (defaut) => {
  if (defaut === null || defaut === undefined) return undefined
  if (defaut === 'now()') return new Date().toISOString()
  if (defaut === 'gen_random_uuid()') return crypto.randomUUID()
  if (defaut === 'true' || defaut === 'false') return defaut === 'true'
  if (/^-?\d+(\.\d+)?$/.test(defaut)) return Number(defaut)
  const texte = /^'(.*)'::[a-z ]+$/.exec(defaut)
  return texte ? texte[1] : undefined
}

// Règles d'une table de la photographie (schema_reel.json → tables[nom]).
const reglesDepuisPhotographie = ({ cle, uniques, colonnes, valeurs }) => ({
  cle,
  colonnes: Object.keys(colonnes),
  uniques: uniques || [],
  valeurs: valeurs || {},
  obligatoires: Object.entries(colonnes).filter(([, c]) => !c.nul && c.defaut === null).map(([nom]) => nom),
  defauts: Object.entries(colonnes).filter(([, c]) => c.defaut !== null).map(([nom, c]) => [nom, c.defaut]),
  uuids: Object.entries(colonnes).filter(([, c]) => c.type === 'uuid').map(([nom]) => nom)
})

const CLES_PRIMAIRES = Object.freeze({
  users: 'user_id',
  virtual_number: 'number_id',
  forwarding_rule: 'rule_id',
  trip_declaration: 'declaration_id',
  did_pool: 'pool_id',
  esim_profile: 'esim_id',
  currency_transaction: 'transaction_id',
  currency_exchange_corridor: 'corridor_id',
  data_sovereignty_consent: 'consent_id',
  fraud_profile: 'profile_id',
  fraud_alert: 'alert_id',
  travel_history: 'travel_id',
  audit_log: 'log_id',
  session: 'session_id',
  mvno_partner: 'partner_id',
  device: 'device_id',
  country: 'country_iso',
  subscription_plan: 'plan_id',
  notification: 'notification_id'
})

const estDateISO = (valeur) => typeof valeur === 'string' && /^\d{4}-\d{2}-\d{2}/.test(valeur) && !Number.isNaN(Date.parse(valeur))

const normaliser = (valeur) => {
  if (valeur instanceof Date) return valeur.getTime()
  if (estDateISO(valeur)) return Date.parse(valeur)
  if (typeof valeur === 'number') return valeur
  if (typeof valeur === 'string' && valeur.trim() !== '' && !Number.isNaN(Number(valeur))) return Number(valeur)
  return valeur
}

const estNul = (valeur) => valeur === null || valeur === undefined

const egal = (a, b) => {
  if (estNul(a) || estNul(b)) return estNul(a) && estNul(b)
  if (typeof a === 'boolean' || typeof b === 'boolean') return String(a) === String(b)
  return String(a) === String(b) || normaliser(a) === normaliser(b)
}

const comparer = (a, b) => {
  const na = normaliser(a)
  const nb = normaliser(b)
  if (na === nb) return 0
  if (estNul(na)) return -1
  if (estNul(nb)) return 1
  return na < nb ? -1 : 1
}

const vers = (valeur) => (valeur instanceof Date ? valeur.toISOString() : valeur)

// schemas (facultatif) : { table: [colonnes] } → une colonne inconnue renvoie
// l'erreur PostgreSQL 42703 (lecture, filtre) ou PGRST204 (écriture).
// contraintesUniques : { table: [colonnes] } → violation = erreur 23505.
// journaliser : conserve la trace des requêtes (tests) ; désactivé en démo
// (un serveur de démonstration ne doit pas accumuler de mémoire).
// valeursParDefaut : les lignes chargées par reinitialiser() reçoivent, comme
// dans PostgreSQL, leur clé primaire et leur date de création si elles manquent.
// photographie : tables de database/schema_reel.json ; ses colonnes, clés,
// unicités, valeurs autorisées, champs obligatoires et valeurs par défaut
// remplacent les options précédentes pour les tables qu'elle décrit.
const creerBaseMemoire = (tablesInitiales = {}, { contraintesUniques = {}, schemas = {}, journaliser = true, valeursParDefaut = false, photographie = null } = {}) => {
  const tables = {}
  const erreursForcees = new Map()
  const journal = []
  const regles = {}
  const clesPrimaires = { ...CLES_PRIMAIRES }
  schemas = { ...schemas }
  contraintesUniques = { ...contraintesUniques }
  for (const [nom, description] of Object.entries(photographie || {})) {
    const r = reglesDepuisPhotographie(description)
    regles[nom] = r
    schemas[nom] = r.colonnes
    contraintesUniques[nom] = r.uniques
    if (r.cle) clesPrimaires[nom] = r.cle
  }

  // Valeurs par défaut des colonnes absentes de la ligne insérée (comme PostgreSQL).
  const appliquerDefauts = (nomTable, ligne) => {
    for (const [colonne, defaut] of (regles[nomTable] || {}).defauts || []) {
      if (ligne[colonne] !== undefined) continue
      const valeur = valeurParDefaut(defaut)
      if (valeur !== undefined) ligne[colonne] = valeur
    }
  }

  // Règles de la base réelle sur les valeurs écrites : uuid, valeurs autorisées,
  // champs obligatoires (complet : insertion ; partiel : mise à jour).
  const verifierValeurs = (nomTable, ligne, complet) => {
    const r = regles[nomTable]
    if (!r) return null
    for (const colonne of r.uuids) {
      const valeur = ligne[colonne]
      if (valeur !== null && valeur !== undefined && !REGEX_UUID.test(String(valeur))) {
        return { code: '22P02', message: `invalid input syntax for type uuid: "${valeur}"` }
      }
    }
    for (const [colonne, autorisees] of Object.entries(r.valeurs)) {
      const valeur = ligne[colonne]
      if (valeur !== null && valeur !== undefined && !autorisees.includes(valeur)) {
        return { code: '23514', message: `new row for relation "${nomTable}" violates check constraint "${nomTable}_${colonne}_check"` }
      }
    }
    for (const colonne of r.obligatoires) {
      if ((complet || colonne in ligne) && (ligne[colonne] === null || ligne[colonne] === undefined)) {
        return { code: '23502', message: `null value in column "${colonne}" of relation "${nomTable}" violates not-null constraint` }
      }
    }
    return null
  }

  const table = (nom) => {
    if (!tables[nom]) tables[nom] = []
    return tables[nom]
  }
  for (const [nom, lignes] of Object.entries(tablesInitiales)) tables[nom] = lignes.map((ligne) => ({ ...ligne }))

  const filtreDepuisExpression = (expression) => {
    // Format PostgREST simple : "col.op.valeur" (op : eq, neq, gt, gte, lt, lte, is)
    const [colonne, operateur, ...reste] = expression.split('.')
    const valeur = reste.join('.')
    const v = valeur === 'null' ? null : valeur
    switch (operateur) {
      case 'eq': return (l) => egal(l[colonne], v)
      case 'neq': return (l) => !egal(l[colonne], v)
      case 'gt': return (l) => l[colonne] != null && comparer(l[colonne], v) > 0
      case 'gte': return (l) => l[colonne] != null && comparer(l[colonne], v) >= 0
      case 'lt': return (l) => l[colonne] != null && comparer(l[colonne], v) < 0
      case 'lte': return (l) => l[colonne] != null && comparer(l[colonne], v) <= 0
      case 'is': return (l) => (v === null ? l[colonne] == null : String(l[colonne]) === v)
      default: throw new Error(`Opérateur or() non supporté : ${operateur}`)
    }
  }

  class Requete {
    constructor (nomTable) {
      this.nomTable = nomTable
      this.operation = 'select'
      this.filtres = []
      this.optionsSelect = {}
      this.retourLignes = false
      this.unique = null
      this.ordres = []
      this.limite = null
      this.plage = null
      this.valeurs = null
      this.optionsUpsert = {}
      this.colonnesUtilisees = new Set() // filtres et tris
      this.valeursFiltrees = [] // [colonne, valeur] des filtres d'égalité (contrôle des uuid)
    }

    select (colonnes = '*', options = {}) {
      if (this.operation === 'select') {
        this.optionsSelect = options
        this.colonnesDemandees = colonnes
      } else {
        this.retourLignes = true
      }
      return this
    }

    insert (lignes) { this.operation = 'insert'; this.valeurs = Array.isArray(lignes) ? lignes : [lignes]; return this }
    upsert (lignes, options = {}) { this.operation = 'upsert'; this.valeurs = Array.isArray(lignes) ? lignes : [lignes]; this.optionsUpsert = options; return this }
    update (patch) { this.operation = 'update'; this.valeurs = patch; return this }
    delete () { this.operation = 'delete'; return this }

    eq (c, v) { this.colonnesUtilisees.add(c); this.valeursFiltrees.push([c, v]); this.filtres.push((l) => egal(l[c], v)); return this }
    neq (c, v) { this.colonnesUtilisees.add(c); this.valeursFiltrees.push([c, v]); this.filtres.push((l) => !egal(l[c], v)); return this }
    gt (c, v) { this.colonnesUtilisees.add(c); this.filtres.push((l) => l[c] != null && comparer(l[c], vers(v)) > 0); return this }
    gte (c, v) { this.colonnesUtilisees.add(c); this.filtres.push((l) => l[c] != null && comparer(l[c], vers(v)) >= 0); return this }
    lt (c, v) { this.colonnesUtilisees.add(c); this.filtres.push((l) => l[c] != null && comparer(l[c], vers(v)) < 0); return this }
    lte (c, v) { this.colonnesUtilisees.add(c); this.filtres.push((l) => l[c] != null && comparer(l[c], vers(v)) <= 0); return this }
    in (c, valeurs) {
      this.colonnesUtilisees.add(c)
      for (const v of valeurs) this.valeursFiltrees.push([c, v])
      this.filtres.push((l) => valeurs.some((v) => egal(l[c], v)))
      return this
    }
    is (c, v) { this.colonnesUtilisees.add(c); this.filtres.push((l) => (v === null ? l[c] == null : l[c] === v)); return this }
    not (c, operateur, v) {
      this.colonnesUtilisees.add(c)
      if (operateur === 'is') this.filtres.push((l) => !(v === null ? l[c] == null : l[c] === v))
      else if (operateur === 'eq') this.filtres.push((l) => !egal(l[c], v))
      else if (operateur === 'in') {
        const valeurs = String(v).replace(/^\(|\)$/g, '').split(',').map((x) => x.trim().replace(/^"|"$/g, ''))
        this.filtres.push((l) => !valeurs.some((x) => egal(l[c], x)))
      } else throw new Error(`not(${operateur}) non supporté`)
      return this
    }

    like (c, motif) { return this.ilike(c, motif, false) }
    ilike (c, motif, insensible = true) {
      this.colonnesUtilisees.add(c)
      const regex = new RegExp(`^${String(motif).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.')}$`, insensible ? 'i' : '')
      this.filtres.push((l) => l[c] != null && regex.test(String(l[c])))
      return this
    }

    or (expression) {
      for (const partie of expression.split(',')) this.colonnesUtilisees.add(partie.split('.')[0])
      const sousFiltres = expression.split(',').map(filtreDepuisExpression)
      this.filtres.push((l) => sousFiltres.some((f) => f(l)))
      return this
    }

    // Comme PostgreSQL : NULL en dernier en ordre croissant, en premier en décroissant.
    order (c, { ascending = true, nullsFirst } = {}) {
      this.colonnesUtilisees.add(c)
      this.ordres.push({ c, ascending, nullsFirst: nullsFirst === undefined ? !ascending : Boolean(nullsFirst) })
      return this
    }

    limit (n) { this.limite = n; return this }
    range (debut, fin) { this.plage = [debut, fin]; return this }
    single () { this.unique = 'single'; return this }
    maybeSingle () { this.unique = 'maybe'; return this }
    retry () { return this } // compatibilité postgrest-js (aucune nouvelle tentative en mémoire)

    // Requête « thenable » comme celles de postgrest-js : await supabase.from(…)…
    // et, comme une promesse, then() renvoie une promesse du résultat du rappel.
    // eslint-disable-next-line unicorn/no-thenable
    then (resolve, reject) {
      let resultat
      try {
        resultat = this.executer()
      } catch (erreur) {
        return reject ? Promise.resolve(reject(erreur)) : Promise.reject(erreur)
      }
      return Promise.resolve(resolve ? resolve(resultat) : resultat)
    }

    correspondances () {
      return table(this.nomTable).filter((ligne) => this.filtres.every((f) => f(ligne)))
    }

    finaliser (lignes, count) {
      if (this.unique === 'single') {
        if (lignes.length !== 1) return { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }, count }
        return { data: { ...lignes[0] }, error: null, count }
      }
      if (this.unique === 'maybe') {
        if (lignes.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows returned' }, count }
        return { data: lignes[0] ? { ...lignes[0] } : null, error: null, count }
      }
      return { data: lignes.map((l) => ({ ...l })), error: null, count }
    }

    // Unicité simple (« colonne ») ou composée (« a,b ») ; NULL n'entre jamais en conflit.
    verifierUnicite (ligne, ignorer) {
      for (const contrainte of contraintesUniques[this.nomTable] || []) {
        const colonnes = contrainte.split(',').map((c) => c.trim())
        if (colonnes.some((c) => ligne[c] == null)) continue
        const doublon = table(this.nomTable).find((autre) => autre !== ignorer && colonnes.every((c) => egal(autre[c], ligne[c])))
        if (doublon) return { code: '23505', message: `duplicate key value violates unique constraint (${contrainte})=(${colonnes.map((c) => ligne[c]).join(',')})` }
      }
      return null
    }

    // Comparaison d'une colonne uuid à un texte qui n'en est pas un : erreur PostgreSQL.
    verifierFiltres () {
      const uuids = (regles[this.nomTable] || {}).uuids || []
      const fautive = this.valeursFiltrees.find(([c, v]) => uuids.includes(c) && v !== null && v !== undefined && !REGEX_UUID.test(String(v)))
      return fautive ? { code: '22P02', message: `invalid input syntax for type uuid: "${fautive[1]}"` } : null
    }

    // Erreur PostgREST pour une colonne inconnue du schéma déclaré (si déclaré).
    verifierColonnes () {
      const connues = schemas[this.nomTable]
      if (!connues) return null
      const inconnue = [...this.colonnesUtilisees].find((c) => !connues.includes(c))
      if (inconnue) return { code: '42703', message: `column ${this.nomTable}.${inconnue} does not exist` }
      const ecrites = this.operation === 'update'
        ? Object.keys(this.valeurs || {})
        : (this.operation === 'insert' || this.operation === 'upsert') ? this.valeurs.flatMap((ligne) => Object.keys(ligne)) : []
      const absente = ecrites.find((c) => !connues.includes(c))
      if (absente) return { code: 'PGRST204', message: `Could not find the '${absente}' column of '${this.nomTable}' in the schema cache` }
      return null
    }

    trier (lignes) {
      let triees = lignes
      for (const { c, ascending, nullsFirst } of [...this.ordres].reverse()) {
        triees = [...triees].sort((a, b) => {
          const nulA = estNul(a[c])
          const nulB = estNul(b[c])
          if (nulA || nulB) {
            if (nulA && nulB) return 0
            return (nulA ? -1 : 1) * (nullsFirst ? 1 : -1)
          }
          return comparer(a[c], b[c]) * (ascending ? 1 : -1)
        })
      }
      return triees
    }

    executer () {
      if (journaliser) journal.push({ table: this.nomTable, operation: this.operation })
      const forcee = erreursForcees.get(this.nomTable)
      const erreurSchema = !forcee && (this.verifierColonnes() || this.verifierFiltres())
      if (erreurSchema) return { data: null, error: erreurSchema, count: null }
      if (forcee && (!forcee.operations || forcee.operations.includes(this.operation))) {
        return { data: null, error: { ...forcee.erreur }, count: null }
      }

      const cle = clesPrimaires[this.nomTable] || 'id'

      if (this.operation === 'select') {
        const connues = schemas[this.nomTable]
        if (connues && this.colonnesDemandees && this.colonnesDemandees !== '*') {
          const inconnue = this.colonnesDemandees.split(',').map((c) => c.trim()).find((c) => c && !connues.includes(c))
          if (inconnue) return { data: null, error: { code: '42703', message: `column ${this.nomTable}.${inconnue} does not exist` }, count: null }
        }
        let lignes = this.trier(this.correspondances())
        const count = this.optionsSelect.count ? lignes.length : null
        if (this.plage) lignes = lignes.slice(this.plage[0], this.plage[1] + 1)
        if (this.limite !== null) lignes = lignes.slice(0, this.limite)
        if (this.optionsSelect.head) return { data: null, error: null, count }
        return this.finaliser(lignes, count)
      }

      if (this.operation === 'insert' || this.operation === 'upsert') {
        const resultats = []
        for (const brute of this.valeurs) {
          const ligne = Object.fromEntries(Object.entries(brute).map(([k, v]) => [k, vers(v)]))
          if (this.operation === 'upsert') {
            const colonnes = (this.optionsUpsert.onConflict || cle).split(',').map((c) => c.trim())
            const existante = table(this.nomTable).find((l) => colonnes.every((c) => egal(l[c], ligne[c])))
            if (existante) {
              const erreurValeurs = verifierValeurs(this.nomTable, ligne, false)
              if (erreurValeurs) return { data: null, error: erreurValeurs, count: null }
              Object.assign(existante, ligne)
              resultats.push(existante)
              continue
            }
          }
          appliquerDefauts(this.nomTable, ligne)
          if (ligne[cle] === undefined) ligne[cle] = crypto.randomUUID()
          const avecDate = !schemas[this.nomTable] || schemas[this.nomTable].includes('created_at')
          if (avecDate && ligne.created_at === undefined) ligne.created_at = new Date().toISOString()
          const erreur = verifierValeurs(this.nomTable, ligne, true) || this.verifierUnicite(ligne)
          if (erreur) return { data: null, error: erreur, count: null }
          table(this.nomTable).push(ligne)
          resultats.push(ligne)
        }
        return this.retourLignes ? this.finaliser(resultats, null) : { data: null, error: null, count: null }
      }

      if (this.operation === 'update') {
        const lignes = this.correspondances()
        const patch = Object.fromEntries(Object.entries(this.valeurs).map(([k, v]) => [k, vers(v)]))
        const erreurValeurs = verifierValeurs(this.nomTable, patch, false)
        if (erreurValeurs) return { data: null, error: erreurValeurs, count: null }
        for (const ligne of lignes) {
          const erreur = this.verifierUnicite({ ...ligne, ...patch }, ligne)
          if (erreur) return { data: null, error: erreur, count: null }
        }
        for (const ligne of lignes) Object.assign(ligne, patch)
        return this.retourLignes ? this.finaliser(lignes, null) : { data: null, error: null, count: null }
      }

      if (this.operation === 'delete') {
        const lignes = this.correspondances()
        tables[this.nomTable] = table(this.nomTable).filter((l) => !lignes.includes(l))
        return this.retourLignes ? this.finaliser(lignes, null) : { data: null, error: null, count: null }
      }

      throw new Error(`Opération inconnue : ${this.operation}`)
    }
  }

  return {
    from: (nomTable) => new Requete(nomTable),
    tables,
    journal,
    table,
    forcerErreur: (nomTable, erreur, operations = null) => erreursForcees.set(nomTable, { erreur, operations }),
    retirerErreur: (nomTable) => erreursForcees.delete(nomTable),
    // Remplace tout le contenu de la base (copie profonde) : isolation entre tests,
    // réinitialisation du mode démo.
    reinitialiser: (nouvellesTables = {}) => {
      for (const nom of Object.keys(tables)) delete tables[nom]
      for (const [nom, lignes] of Object.entries(structuredClone(nouvellesTables))) {
        if (valeursParDefaut) {
          const cle = clesPrimaires[nom] || 'id'
          const avecDate = !schemas[nom] || schemas[nom].includes('created_at')
          for (const ligne of lignes) {
            appliquerDefauts(nom, ligne)
            if (ligne[cle] === undefined) ligne[cle] = crypto.randomUUID()
            if (avecDate && ligne.created_at === undefined) ligne.created_at = new Date().toISOString()
          }
        }
        tables[nom] = lignes
      }
      erreursForcees.clear()
      journal.length = 0
    }
  }
}

module.exports = { creerBaseMemoire, CLES_PRIMAIRES }
