'use strict'

const supabase = require('../supabase')
const { estTableAbsente, ErreurBase } = require('../utils/db')
const { forfaitPublic, comparerForfaits } = require('../utils/forfaits')

// ════════════════════════════════════════════
// GET /api/forfaits   (public)
// Forfaits Smart Roam proposés (table subscription_plan, is_active), du moins
// cher au plus cher : choix du forfait à l'inscription (users.plan_id).
// Base sans catalogue de forfaits : liste vide, l'inscription s'en passe.
// ════════════════════════════════════════════
const listerForfaits = async (req, res) => {
  const { data, error } = await supabase.from('subscription_plan').select('*').eq('is_active', true)
  if (error && !estTableAbsente(error)) throw new ErreurBase('lecture des forfaits', error)

  const forfaits = (error ? [] : data || []).map(forfaitPublic).sort(comparerForfaits)

  // Catalogue quasi statique : mis en cache côté client pendant 5 minutes.
  res.set('Cache-Control', 'public, max-age=300')
  return res.status(200).json({ forfaits, total: forfaits.length })
}

module.exports = { listerForfaits }
