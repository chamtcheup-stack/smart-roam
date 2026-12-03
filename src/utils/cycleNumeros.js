'use strict'

// ════════════════════════════════════════════════════════════
// Cycle de vie d'un numéro local (règle hybride, algo 23) :
//   ACTIVE / AWAITING_ARRIVAL → PARKED (parked_at : début du délai de
//   conservation) → QUARANTINE (30 jours, encore récupérable par son
//   propriétaire) → EXPIRED sans propriétaire (réattribuable, algo 15).
// Les colonnes du cycle sont optionnelles : une base qui ne les a pas encore
// garde le comportement antérieur (numéro parqué conservé sans échéance).
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const { mettreAJourAvecColonnesOptionnelles, ErreurBase } = require('./db')

const COLONNES_CYCLE = Object.freeze(['parked_at', 'released_at', 'quarantine_until', 'warning_1_sent_at', 'warning_2_sent_at', 'keep_forever'])

// Marqueurs du parking et de la quarantaine, effacés quand le numéro reprend
// du service (nouveau voyage) : le délai de conservation repartira de zéro.
const MARQUEURS_PARKING_EFFACES = Object.freeze({
  parked_at: null,
  released_at: null,
  quarantine_until: null,
  warning_1_sent_at: null,
  warning_2_sent_at: null
})

// Met en parking les numéros désignés par filtrer (qui précise les statuts de
// départ, ex. .in('status', ['ACTIVE', 'AWAITING_ARRIVAL'])). parked_at date
// le début de la conservation. Retourne les lignes parquées.
const parquerNumeros = async (filtrer, { maintenant = new Date(), contexte = 'mise en parking des numéros' } = {}) => {
  const { data, error } = await mettreAJourAvecColonnesOptionnelles(
    supabase, 'virtual_number', { status: 'PARKED', parked_at: maintenant.toISOString() }, ['parked_at'], filtrer
  )
  if (error) throw new ErreurBase(contexte, error)
  return data || []
}

module.exports = { COLONNES_CYCLE, MARQUEURS_PARKING_EFFACES, parquerNumeros }
