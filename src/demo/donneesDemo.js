'use strict'

// ════════════════════════════════════════════════════════════
// Jeu de données du MODE DÉMO — entièrement fictif.
//
//   Awa Ngono (Cameroun)   voyage chaque année à Paris à cette période ;
//                          son numéro français l'attend en parking.
//   Moussa Diop (Sénégal)  en mission à Bruxelles : numéro belge actif,
//                          eSIM data en cours, renvoi vers sa messagerie.
//   Support Orange (ADMIN) exploitation : stocks de numéros, fraude.
//
// Numéros français dans la plage 06 39 98 xx xx (réservée par l'ARCEP aux
// œuvres de fiction) ; autres numéros fictifs. Aucun appel ni SMS n'est
// émis en mode démo. Domaines partenaires en .invalid (RFC 2606).
// Les dates sont relatives à « maintenant » : la démo reste cohérente
// quel que soit le jour de la présentation (ex. prédiction saisonnière).
// ════════════════════════════════════════════════════════════

const { hacherPIN } = require('../algorithms/algo11_hachagePIN')
const { genererICCID, QUOTA_DATA_MO } = require('../algorithms/algo05_selectionReseauESIM')
const { calculerConversion, PARITES_FIXES_EUR } = require('../algorithms/algo17_conversionDevises')
const { resoudreRegionCloud } = require('../algorithms/algo14_cloisonnementSouverainete')

const MS_PAR_JOUR = 24 * 60 * 60 * 1000

const ID = Object.freeze({
  awa: 'de000000-0000-4000-8000-000000000001',
  moussa: 'de000000-0000-4000-8000-000000000002',
  support: 'de000000-0000-4000-8000-0000000000ad',
  poolFR: 'de000000-0000-4000-8001-000000000033',
  poolBE: 'de000000-0000-4000-8001-000000000032',
  poolMA: 'de000000-0000-4000-8001-000000000212',
  numeroAwaFR: 'de000000-0000-4000-8002-000000000001',
  numeroMoussaBE: 'de000000-0000-4000-8002-000000000002',
  voyageAwaFR: 'de000000-0000-4000-8003-000000000001',
  voyageMoussaBE: 'de000000-0000-4000-8003-000000000002',
  regleMoussa: 'de000000-0000-4000-8004-000000000001',
  partenaireFR1: 'de000000-0000-4000-8005-000000000001',
  partenaireFR2: 'de000000-0000-4000-8005-000000000002',
  partenaireBE: 'de000000-0000-4000-8005-000000000003',
  partenaireMA: 'de000000-0000-4000-8005-000000000004',
  profilFraudeAwa: 'de000000-0000-4000-8006-000000000001',
  profilFraudeMoussa: 'de000000-0000-4000-8006-000000000002',
  forfaitFree: 'de000000-0000-4000-8008-000000000001',
  forfaitResidence: 'de000000-0000-4000-8008-000000000002',
  forfaitPlus: 'de000000-0000-4000-8008-000000000003',
  forfaitEssentiel: 'de000000-0000-4000-8008-000000000004',
  forfaitPremium: 'de000000-0000-4000-8008-000000000005',
  forfaitFamille: 'de000000-0000-4000-8008-000000000006',
  forfaitBusiness: 'de000000-0000-4000-8008-000000000007'
})

// Catalogue de forfaits identique à celui de la base réelle (subscription_plan).
const FORFAITS_DEMO = Object.freeze([
  { plan_id: ID.forfaitFree, name: 'Smart Roam Free', price_xaf: 0, billing_type: 'FREE', max_virtual_numbers: 1, includes_esim: false, includes_cda: false, includes_mhnv: false },
  { plan_id: ID.forfaitResidence, name: 'Smart Roam Résidence', price_xaf: 0, billing_type: 'MONTHLY', max_virtual_numbers: 2, includes_esim: true, includes_cda: true, includes_mhnv: true },
  { plan_id: ID.forfaitPlus, name: 'Smart Roam Plus', price_xaf: 2500, billing_type: 'MONTHLY', max_virtual_numbers: 3, includes_esim: false, includes_cda: true, includes_mhnv: true },
  { plan_id: ID.forfaitEssentiel, name: 'Pack Mobilité Essentiel', price_xaf: 4500, billing_type: 'PER_TRIP', max_virtual_numbers: 2, includes_esim: true, includes_cda: true, includes_mhnv: false },
  { plan_id: ID.forfaitPremium, name: 'Smart Roam Premium', price_xaf: 6000, billing_type: 'MONTHLY', max_virtual_numbers: 10, includes_esim: true, includes_cda: true, includes_mhnv: true },
  { plan_id: ID.forfaitFamille, name: 'Pack Mobilité Famille', price_xaf: 9000, billing_type: 'MONTHLY', max_virtual_numbers: 3, includes_esim: true, includes_cda: true, includes_mhnv: true },
  { plan_id: ID.forfaitBusiness, name: 'Pack Mobilité Business', price_xaf: 12000, billing_type: 'MONTHLY', max_virtual_numbers: 5, includes_esim: true, includes_cda: true, includes_mhnv: true }
].map((forfait) => Object.freeze({ ...forfait, is_active: true })))

// Forfait choisi par chaque personnage.
const FORFAIT_COMPTE = Object.freeze({ awa: ID.forfaitEssentiel, moussa: ID.forfaitBusiness })
const PROFIL_FRAUDE_COMPTE = Object.freeze({ awa: ID.profilFraudeAwa, moussa: ID.profilFraudeMoussa })
const DEVISES = Object.freeze({ CM: 'XAF', SN: 'XOF', CI: 'XOF', FR: 'EUR', BE: 'EUR', MA: 'MAD' })

// Comptes présentés publiquement par GET /api/demo (PIN compris : démo uniquement).
const COMPTES_DEMO = Object.freeze([
  {
    cle: 'awa',
    userId: ID.awa,
    nom: 'Awa Ngono',
    telephone: '+237690000001',
    pin: '2580',
    role: 'USER',
    pays: 'CM',
    deviceId: 'demo-telephone-awa',
    couleur: '#FF7900',
    presentation: 'Commerciale à Douala. Elle part à Paris chaque année à cette période : son numéro français l\'attend en parking.'
  },
  {
    cle: 'moussa',
    userId: ID.moussa,
    nom: 'Moussa Diop',
    telephone: '+221770000002',
    pin: '3691',
    role: 'USER',
    pays: 'SN',
    deviceId: 'demo-telephone-moussa',
    couleur: '#4BB4E6',
    presentation: 'Ingénieur à Dakar, en mission à Bruxelles : numéro belge actif, eSIM data en cours.'
  },
  {
    cle: 'support',
    userId: ID.support,
    nom: 'Support Orange (démo)',
    telephone: '+237690000099',
    pin: '1470',
    role: 'ADMIN',
    pays: 'CM',
    deviceId: 'demo-poste-support',
    couleur: '#595959',
    presentation: 'Exploitation : stocks de numéros, réapprovisionnement, levée des suspensions après fraude.'
  }
].map((compte) => Object.freeze(compte)))

// Numéros utiles au scénario.
const NUMEROS_DEMO = Object.freeze({
  awaFR: '+33639980007', // numéro français persistant d'Awa
  soeurAwaParis: '+33639980042', // renvoi en cas de non-réponse
  moussaBE: '+32460990042',
  correspondantParis: '+33639980311'
})

const AFFILIATIONS = Object.freeze({ CM: 'Orange Cameroun', SN: 'Orange Sénégal' })

const transactionPassee = ({ userId, deviseSource, deviseCible, montant, date }) => {
  const taux = PARITES_FIXES_EUR[deviseCible] / PARITES_FIXES_EUR[deviseSource]
  const { montantBrut, commission, montantNet } = calculerConversion({ montant, tauxChange: taux, deviseCible })
  return {
    user_id: userId,
    source_currency: deviseSource,
    target_currency: deviseCible,
    source_amount: montant,
    gross_amount: montantBrut,
    commission_amount: commission,
    net_amount: montantNet,
    exchange_rate: Number(taux.toPrecision(8)),
    rate_source: 'BEAC', // parité fixe du franc CFA (valeurs admises : BCE, BEAC, XE)
    rate_timestamp: date,
    status: 'CONFIRMED',
    created_at: date
  }
}

// Construit toutes les tables (PIN hachés avec la configuration courante).
const construireDonneesDemo = async ({ maintenant = new Date() } = {}) => {
  const t = maintenant.getTime()
  const date = (jours) => new Date(t + jours * MS_PAR_JOUR).toISOString()
  const jour = (jours) => date(jours).slice(0, 10)
  const region = (pays) => resoudreRegionCloud(pays).region

  const hachages = await Promise.all(COMPTES_DEMO.map((compte) => hacherPIN(compte.pin)))

  const users = COMPTES_DEMO.map((compte, i) => ({
    user_id: compte.userId,
    phone_number: compte.telephone,
    country_of_residence: compte.pays,
    kyc_status: 'VERIFIED',
    kyc_verified_at: date(-400),
    data_region: region(compte.pays),
    pin_hash: hachages[i].hash,
    pin_salt: hachages[i].sel,
    deleted_at: null,
    plan_id: FORFAIT_COMPTE[compte.cle] || null,
    residence_status: 'RESIDENT',
    current_residence_country: compte.pays,
    orange_money_account_id: compte.role === 'USER' ? compte.telephone : null,
    behavior_profile_id: PROFIL_FRAUDE_COMPTE[compte.cle] || null,
    global_identity_status: 'SYNCED',
    user_origin_type: 'ORANGE_NATIVE',
    display_name: compte.nom,
    avatar_url: `/api/demo/avatars/${compte.cle}.svg`,
    home_orange_affiliate: AFFILIATIONS[compte.pays] || null,
    role: compte.role,
    created_at: date(-800)
  }))

  const pays = [
    { country_iso: 'CM', name_fr: 'Cameroun', did_enabled: false, roaming_zone: 'CEMAC' },
    { country_iso: 'SN', name_fr: 'Sénégal', did_enabled: false, roaming_zone: 'UEMOA' },
    { country_iso: 'CI', name_fr: 'Côte d\'Ivoire', did_enabled: false, roaming_zone: 'UEMOA' },
    { country_iso: 'FR', name_fr: 'France', did_enabled: true, roaming_zone: 'EU_FREE' },
    { country_iso: 'BE', name_fr: 'Belgique', did_enabled: true, roaming_zone: 'EU_FREE' },
    { country_iso: 'MA', name_fr: 'Maroc', did_enabled: true, roaming_zone: null }
  ].map((ligne) => ({
    ...ligne,
    data_region: region(ligne.country_iso),
    currency_iso: DEVISES[ligne.country_iso],
    esim_enabled: ligne.did_enabled
  }))

  // Pool français à 90,5 % : le JIT Stock Manager doit commander (algo 19).
  // reorder_status « NONE » : aucune commande en cours (valeur par défaut de la base).
  const pools = [
    { pool_id: ID.poolFR, country_iso: 'FR', range_start: '+33639980000', range_end: '+33639989999', total_numbers: 10000, allocated_count: 9050, status: 'ACTIVE', reorder_status: 'NONE' },
    { pool_id: ID.poolBE, country_iso: 'BE', range_start: '+32460990000', range_end: '+32460990999', total_numbers: 1000, allocated_count: 120, status: 'ACTIVE', reorder_status: 'NONE' },
    { pool_id: ID.poolMA, country_iso: 'MA', range_start: '+212600990000', range_end: '+212600990999', total_numbers: 1000, allocated_count: 3, status: 'ACTIVE', reorder_status: 'NONE' }
  ]

  const numeros = [
    {
      number_id: ID.numeroAwaFR,
      user_id: ID.awa,
      did_number: NUMEROS_DEMO.awaFR,
      country_iso: 'FR',
      did_pool_id: ID.poolFR,
      status: 'PARKED', // conservé entre deux voyages (forfait payant : à vie, règle hybride)
      parked_at: date(-140),
      is_permanent_owner: true,
      activated_at: date(-154),
      suspended_at: null,
      mirror_display_name: 'Awa Ngono',
      mirror_avatar_url: null,
      mirror_synced_at: date(-154),
      created_at: date(-721)
    },
    {
      number_id: ID.numeroMoussaBE,
      user_id: ID.moussa,
      did_number: NUMEROS_DEMO.moussaBE,
      country_iso: 'BE',
      did_pool_id: ID.poolBE,
      status: 'ACTIVE',
      is_permanent_owner: true,
      activated_at: date(-3),
      suspended_at: null,
      mirror_display_name: 'Moussa Diop',
      mirror_avatar_url: null,
      mirror_synced_at: date(-3),
      created_at: date(-5)
    }
  ]

  const voyages = [
    {
      declaration_id: ID.voyageAwaFR,
      user_id: ID.awa,
      destination_country: 'FR',
      departure_date: jour(-154),
      return_date: jour(-140),
      status: 'COMPLETED',
      number_id: ID.numeroAwaFR,
      vault_prepared: false,
      has_own_esim: false,
      declaration_time: date(-157),
      arrival_confirmed_at: date(-154),
      return_confirmed_at: date(-140)
    },
    {
      declaration_id: ID.voyageMoussaBE,
      user_id: ID.moussa,
      destination_country: 'BE',
      departure_date: jour(-3),
      return_date: jour(11),
      status: 'CONFIRMED',
      number_id: ID.numeroMoussaBE,
      vault_prepared: false,
      has_own_esim: false,
      declaration_time: date(-5),
      arrival_confirmed_at: date(-3),
      return_confirmed_at: null
    }
  ]

  // Historique d'Awa : Paris à cette période il y a 1 et 2 ans, Paris il y a
  // 5 mois, Dakar il y a 3 mois. Multiples de 7 jours : même jour de semaine
  // qu'aujourd'hui → prédiction « France » à 77,5 % (algo 06).
  const voyagePasse = (userId, paysISO, joursArrivee, methode = 'MCC_MNC') => ({
    user_id: userId,
    country_iso: paysISO,
    declared_destination: paysISO,
    declaration_time: date(joursArrivee - 3),
    arrival_detected_at: date(joursArrivee),
    detection_method: methode,
    confidence_score: methode === 'MANUAL' ? null : 100,
    created_at: date(joursArrivee - 3)
  })
  const historique = [
    voyagePasse(ID.awa, 'FR', -721),
    voyagePasse(ID.awa, 'FR', -364),
    voyagePasse(ID.awa, 'FR', -154),
    voyagePasse(ID.awa, 'SN', -98, 'MANUAL'),
    voyagePasse(ID.moussa, 'BE', -210),
    voyagePasse(ID.moussa, 'BE', -3)
  ]

  const partenaires = [
    { partner_id: ID.partenaireFR1, name: 'Démo Alpha Mobile', country_iso: 'FR', agreement_status: 'ACTIVE', failover_priority: 1, coverage_score: 92, latency_ms: 45, cost_per_day_xaf: 1500, esim_sm_dp_url: 'https://smdp.alpha.demo.invalid', api_endpoint: 'https://api.alpha.demo.invalid/commandes', sip_endpoint: 'sip:commandes@alpha.demo.invalid' },
    { partner_id: ID.partenaireFR2, name: 'Démo Bêta Télécom', country_iso: 'FR', agreement_status: 'ACTIVE', failover_priority: 2, coverage_score: 85, latency_ms: 30, cost_per_day_xaf: 900, esim_sm_dp_url: 'https://smdp.beta.demo.invalid', api_endpoint: 'https://api.beta.demo.invalid/commandes', sip_endpoint: 'sip:commandes@beta.demo.invalid' },
    { partner_id: ID.partenaireBE, name: 'Démo Gamma Belgique', country_iso: 'BE', agreement_status: 'ACTIVE', failover_priority: 1, coverage_score: 88, latency_ms: 40, cost_per_day_xaf: 1200, esim_sm_dp_url: 'https://smdp.gamma.demo.invalid', api_endpoint: 'https://api.gamma.demo.invalid/commandes', sip_endpoint: 'sip:commandes@gamma.demo.invalid' },
    { partner_id: ID.partenaireMA, name: 'Démo Delta Maroc', country_iso: 'MA', agreement_status: 'ACTIVE', failover_priority: 1, coverage_score: 80, latency_ms: 60, cost_per_day_xaf: 1100, esim_sm_dp_url: 'https://smdp.delta.demo.invalid', api_endpoint: 'https://api.delta.demo.invalid/commandes', sip_endpoint: 'sip:commandes@delta.demo.invalid' }
  ]

  const corridors = [['XAF', 'EUR'], ['EUR', 'XAF'], ['XAF', 'XOF'], ['XOF', 'XAF'], ['XOF', 'EUR'], ['EUR', 'XOF']]
    .map(([source, cible], i) => ({
      corridor_id: `de000000-0000-4000-8007-00000000000${i + 1}`,
      source_currency: source,
      target_currency: cible,
      is_active: true,
      circuit_breaker_status: 'OPEN',
      circuit_breaker_tripped_at: null,
      last_rate_checked: null
    }))

  const transactions = [
    transactionPassee({ userId: ID.awa, deviseSource: 'XAF', deviseCible: 'EUR', montant: 150000, date: date(-152) }),
    transactionPassee({ userId: ID.awa, deviseSource: 'XAF', deviseCible: 'EUR', montant: 40000, date: date(-145) }),
    transactionPassee({ userId: ID.moussa, deviseSource: 'XOF', deviseCible: 'EUR', montant: 60000, date: date(-2) })
  ]

  const profilsFraude = [
    { profile_id: ID.profilFraudeAwa, user_id: ID.awa, avg_transaction_amount: 60000, avg_daily_transactions: 0.1, typical_countries: ['CM', 'FR', 'SN'], typical_hours: [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20], anomaly_score: 0, total_alerts: 0, last_alert_at: null, model_version: '1.0' },
    { profile_id: ID.profilFraudeMoussa, user_id: ID.moussa, avg_transaction_amount: 40000, avg_daily_transactions: 0.2, typical_countries: ['SN', 'BE'], typical_hours: [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21], anomaly_score: 0, total_alerts: 0, last_alert_at: null, model_version: '1.0' }
  ]

  return {
    users,
    country: pays,
    did_pool: pools,
    virtual_number: numeros,
    trip_declaration: voyages,
    travel_history: historique,
    forwarding_rule: [
      { rule_id: ID.regleMoussa, user_id: ID.moussa, number_id: ID.numeroMoussaBE, trigger_condition: 'NO_ANSWER', action: 'VOICEMAIL', target_number: null, priority: 1, is_active: true, updated_at: date(-5) }
    ],
    esim_profile: [
      { user_id: ID.moussa, number_id: ID.numeroMoussaBE, iccid: genererICCID('BE'), provider_id: ID.partenaireBE, country_iso: 'BE', plan_type: 'WEEK', data_quota_mb: QUOTA_DATA_MO.WEEK, data_used_mb: 312, status: 'ACTIVE', activated_at: date(-3) }
    ],
    mvno_partner: partenaires,
    currency_exchange_corridor: corridors,
    currency_transaction: transactions,
    data_sovereignty_consent: [
      { user_id: ID.moussa, destination_country: 'BE', data_type: 'PROFILE', is_granted: true, granted_at: date(-3), expires_at: date(27), legal_basis: 'RGPD_CONSENT' }
    ],
    fraud_profile: profilsFraude,
    fraud_alert: [],
    // Appareils habituels : empreinte envoyée par l'application (device_fingerprint).
    device: COMPTES_DEMO.map((compte, i) => ({
      user_id: compte.userId,
      device_fingerprint: compte.deviceId,
      platform: compte.role === 'USER' ? 'ANDROID' : null,
      last_seen_at: date(-1 - i)
    })),
    subscription_plan: FORFAITS_DEMO.map((forfait) => ({ ...forfait })),
    // Abonnements en cours : Awa paie au voyage, Moussa au mois (renouvelé automatiquement).
    subscription: [
      { user_id: ID.awa, plan_id: ID.forfaitEssentiel, status: 'ACTIVE', billing_cycle: 'PER_TRIP', current_period_start: date(-800), current_period_end: null, auto_renew: false, orange_money_mandate_id: 'OM-MANDAT-SIMULE-DEMO0000AWA1', created_at: date(-800) },
      { user_id: ID.moussa, plan_id: ID.forfaitBusiness, status: 'ACTIVE', billing_cycle: 'MONTHLY', current_period_start: date(-10), current_period_end: date(20), auto_renew: true, orange_money_mandate_id: 'OM-MANDAT-SIMULE-DEMO0000MOU1', created_at: date(-400) }
    ],
    residence_declaration: [],
    // Centre de notifications : quelques messages déjà reçus.
    notification: [
      { user_id: ID.awa, type: 'KYC', title: 'Identité vérifiée', body: 'Vos pièces sont validées : toutes les fonctions sont disponibles.', data: { kycStatus: 'VERIFIED' }, read_at: date(-399), created_at: date(-400) },
      { user_id: ID.awa, type: 'RETURN', title: 'Bon retour', body: 'Votre voyage est terminé : votre numéro local est mis en veille et reste à vous pour le prochain séjour.', data: null, read_at: null, created_at: date(-30) },
      { user_id: ID.moussa, type: 'PLAN_RENEWAL', title: 'Forfait « Pack Mobilité Business » renouvelé', body: 'Paiement Orange Money (simulé) pour un nouveau mois.', data: { reference: 'OM-PAIEMENT-SIMULE-DEMO00000001' }, read_at: null, created_at: date(-10) }
    ],
    local_vault: [],
    session: [],
    audit_log: []
  }
}

module.exports = { ID, COMPTES_DEMO, NUMEROS_DEMO, FORFAITS_DEMO, construireDonneesDemo }
