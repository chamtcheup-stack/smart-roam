'use strict'

// ════════════════════════════════════════════════════════════
// Référentiel de la base Supabase réelle, relevé en lecture seule le
// 2026-12-02 (après la migration 002) : pays, forfaits, partenaires, stocks
// de numéros et couloirs de change, tels quels. Aucune donnée client. Les
// identifiants sont ceux des tests, pas ceux de la base.
// ════════════════════════════════════════════════════════════

const ID = Object.freeze({
  forfaitFree: 'b1000000-0000-4000-8000-000000000001',
  forfaitResidence: 'b1000000-0000-4000-8000-000000000002',
  forfaitPlus: 'b1000000-0000-4000-8000-000000000003',
  forfaitEssentiel: 'b1000000-0000-4000-8000-000000000004',
  forfaitPremium: 'b1000000-0000-4000-8000-000000000005',
  forfaitFamille: 'b1000000-0000-4000-8000-000000000006',
  forfaitBusiness: 'b1000000-0000-4000-8000-000000000007',
  partenaireBE: 'b2000000-0000-4000-8000-000000000001',
  partenaireCI: 'b2000000-0000-4000-8000-000000000002',
  partenaireCM: 'b2000000-0000-4000-8000-000000000003',
  partenaireFR: 'b2000000-0000-4000-8000-000000000004',
  partenaireSN: 'b2000000-0000-4000-8000-000000000005',
  poolBE: 'b3000000-0000-4000-8000-000000000001',
  poolCI: 'b3000000-0000-4000-8000-000000000002',
  poolCM: 'b3000000-0000-4000-8000-000000000003',
  poolFR: 'b3000000-0000-4000-8000-000000000004',
  poolSN: 'b3000000-0000-4000-8000-000000000005'
})

const pays = (country_iso, name_fr, data_region, regulator_name, currency_iso, roaming_zone) => ({
  country_iso, name_fr, data_region, regulator_name, kyc_requirements: {}, did_enabled: true, esim_enabled: true, currency_iso, phase: 1, roaming_zone
})

const forfait = (plan_id, name, price_xaf, billing_type, max_virtual_numbers, includes_esim, includes_cda, includes_mhnv) => ({
  plan_id, name, price_xaf, billing_type, max_virtual_numbers, includes_esim, includes_cda, includes_mhnv, is_active: true
})

const partenaire = (partner_id, country_iso, name) => ({
  partner_id, country_iso, name, partner_type: 'ORANGE_GROUP', sip_endpoint: null, smpp_endpoint: null, esim_sm_dp_url: null,
  agreement_status: 'ACTIVE', failover_priority: 1, coverage_score: null, latency_ms: null, cost_per_day_xaf: null, api_endpoint: null
})

const stock = (pool_id, country_iso, range_start, range_end) => ({
  pool_id, country_iso, provider_id: null, range_start, range_end, total_numbers: 10000, allocated_count: 0,
  alert_threshold_pct: 90, reorder_quantity: 10000, reorder_status: 'NONE', status: 'ACTIVE', is_exclusive: true, reserved_for: 'SMART_ROAM'
})

const couloir = (i, source_currency, target_currency) => ({
  corridor_id: `b4000000-0000-4000-8000-00000000000${i}`, source_currency, target_currency, commission_rate: 0.015,
  min_amount_xaf: 500, max_amount_xaf: 10000000, circuit_breaker_status: 'OPEN', circuit_breaker_tripped_at: null, last_rate_checked: null, is_active: true
})

const referentielReel = () => ({
  country: [
    pays('BE', 'Belgique', 'eu-west-1', 'IBPT', 'EUR', 'EU_FREE'),
    pays('CI', 'Côte d\'Ivoire', 'af-south-1', 'ART-CI', 'XOF', null),
    pays('CM', 'Cameroun', 'af-south-1', 'ARTAC', 'XAF', null),
    pays('FR', 'France', 'eu-west-1', 'ARCEP', 'EUR', 'EU_FREE'),
    pays('SN', 'Sénégal', 'af-south-1', 'ARTP', 'XOF', null)
  ],
  subscription_plan: [
    forfait(ID.forfaitFree, 'Smart Roam Free', 0, 'FREE', 1, false, false, false),
    forfait(ID.forfaitResidence, 'Smart Roam Résidence', 0, 'MONTHLY', 2, true, true, true),
    forfait(ID.forfaitPlus, 'Smart Roam Plus', 2500, 'MONTHLY', 3, false, true, true),
    forfait(ID.forfaitEssentiel, 'Pack Mobilité Essentiel', 4500, 'PER_TRIP', 2, true, true, false),
    forfait(ID.forfaitPremium, 'Smart Roam Premium', 6000, 'MONTHLY', 10, true, true, true),
    forfait(ID.forfaitFamille, 'Pack Mobilité Famille', 9000, 'MONTHLY', 3, true, true, true),
    forfait(ID.forfaitBusiness, 'Pack Mobilité Business', 12000, 'MONTHLY', 5, true, true, true)
  ],
  mvno_partner: [
    partenaire(ID.partenaireBE, 'BE', 'Orange Belgique'),
    partenaire(ID.partenaireCI, 'CI', 'Orange Côte d\'Ivoire'),
    partenaire(ID.partenaireCM, 'CM', 'Orange Cameroun'),
    partenaire(ID.partenaireFR, 'FR', 'Orange France'),
    partenaire(ID.partenaireSN, 'SN', 'Orange Sénégal')
  ],
  did_pool: [
    stock(ID.poolBE, 'BE', '+32460000000', '+32460009999'),
    stock(ID.poolCI, 'CI', '+225070000000', '+225070009999'),
    stock(ID.poolCM, 'CM', '+237690000000', '+237690009999'),
    stock(ID.poolFR, 'FR', '+33700000000', '+33700009999'),
    stock(ID.poolSN, 'SN', '+221760000000', '+221760009999')
  ],
  currency_exchange_corridor: [
    couloir(1, 'EUR', 'XAF'), couloir(2, 'EUR', 'XOF'), couloir(3, 'XAF', 'EUR'),
    couloir(4, 'XAF', 'XOF'), couloir(5, 'XOF', 'EUR'), couloir(6, 'XOF', 'XAF')
  ]
})

module.exports = { referentielReel, ID_REFERENTIEL: ID }
