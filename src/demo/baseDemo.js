'use strict'

// ════════════════════════════════════════════════════════════
// Base de données du mode démo : en mémoire, avec la structure et les règles
// de la base Supabase réelle (database/schema_reel.json) : colonnes, valeurs
// autorisées, champs obligatoires, unicités, valeurs par défaut. Une écriture
// que la vraie base refuserait est refusée ici aussi. Remplie par
// pilotageDemo.js. Ne dépend d'aucun autre module applicatif (chargée par
// src/supabase.js).
// ════════════════════════════════════════════════════════════

const { creerBaseMemoire } = require('./baseMemoire')
const { tables: photographie } = require('../../database/schema_reel.json')

module.exports = creerBaseMemoire({}, { photographie, journaliser: false, valeursParDefaut: true })
