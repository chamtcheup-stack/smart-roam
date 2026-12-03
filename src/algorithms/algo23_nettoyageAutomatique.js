'use strict'

// ════════════════════════════════════════════════════════════
// ALGO 23 — Nettoyage automatique (règle hybride)
// Tourne une fois par jour (NETTOYAGE_INTERVAL_HEURES), sans aucune action
// de l'utilisateur.
//
//   1. Voyages échus : retour dépassé de 3 jours → CONFIRMED clôturé
//      (COMPLETED), PENDING annulé (CANCELLED). Un voyage jamais commencé et
//      sans date de retour est annulé 30 jours après le départ. Leur numéro
//      est parqué s'il ne sert à aucun autre voyage actif.
//   2. eSIM échues → EXPIRED (expires_at dépassé ; sans échéance enregistrée,
//      durée du forfait DAY / WEEK / MONTH depuis activated_at ; BYOE jamais).
//   3. Numéros parqués, règle hybride :
//        abonné payant ou keep_forever → gardé à vie ;
//        compte supprimé              → libéré après 730 jours de parking ;
//        utilisateur Free             → rappels aux jours 120 et 165,
//                                        libéré au jour 180.
//      Libéré = QUARANTINE pendant 30 jours : son propriétaire peut encore le
//      récupérer en déclarant un voyage vers ce pays (algo 15).
//   4. Fin de quarantaine → EXPIRED sans propriétaire : profil miroir, règles
//      de renvoi et eSIM de l'ancien propriétaire effacés ; le numéro est
//      réattribuable (algo 15, numéro recyclé).
// Chaque mise à jour est conditionnelle (statut attendu) : rejouer le
// nettoyage, ou le lancer sur deux serveurs à la fois, ne fait rien de plus.
// Base sans les colonnes du cycle (parked_at…) : étapes 3 et 4 inactives,
// les numéros parqués sont conservés comme avant.
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const logger = require('../utils/logger')
const { donnees, executerSansEchec, estColonneAbsente, mettreAJourAvecColonnesOptionnelles, ErreurBase } = require('../utils/db')
const { journaliserAudit } = require('../utils/audit')
const { notifier } = require('../utils/notifications')
const { COLONNES_CYCLE, parquerNumeros } = require('../utils/cycleNumeros')
const { DUREE_FORFAIT_JOURS } = require('./algo05_selectionReseauESIM')
const { invaliderCacheRegles } = require('./algo16_moteurForwarding')

// ════════════════════════════════════════════
// CONSTANTES
// ════════════════════════════════════════════
const DELAI_GRACE_JOURS = 3             // après return_date
const DELAI_MAX_SANS_ARRIVEE_JOURS = 30 // voyage sans date de retour, jamais commencé
const PARKING_MAX_FREE_JOURS = 180      // utilisateur Free
const RAPPEL_1_JOURS = 120
const RAPPEL_2_JOURS = 165
const QUARANTAINE_JOURS = 30
const PARKING_MAX_RESILIE = 730         // compte supprimé

const MS_PAR_JOUR = 24 * 60 * 60 * 1000
const TAILLE_PAGE = 500
const ENTITE_AUDIT = 'NETTOYAGE_AUTO'
const DECISIONS = Object.freeze({ GARDER: 'GARDER', RAPPEL_1: 'RAPPEL_1', RAPPEL_2: 'RAPPEL_2', LIBERER: 'LIBERER' })

// ════════════════════════════════════════════
// FONCTIONS (lisent ou calculent, ne modifient rien)
// ════════════════════════════════════════════
const ajouterJours = (date, nbJours) => new Date(date.getTime() + nbJours * MS_PAR_JOUR)
const dateISO = (date) => date.toISOString().slice(0, 10)
const dateLisible = (date) => date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

const calculerJoursEcoules = (dateDebut, maintenant = new Date()) =>
  Math.floor((maintenant.getTime() - new Date(dateDebut).getTime()) / MS_PAR_JOUR)

// Début du parking (parked_at ; à défaut suspended_at, comme dans la règle).
const debutParking = (numero) => numero.parked_at || numero.suspended_at || null

// Décide ce qu'il faut faire d'un numéro parqué : GARDER, RAPPEL_1, RAPPEL_2 ou LIBERER.
const decider = (numero, utilisateur, typePlan, maintenant = new Date()) => {
  if (numero.keep_forever) return DECISIONS.GARDER

  const depart = debutParking(numero)
  if (!depart) return DECISIONS.GARDER

  const jours = calculerJoursEcoules(depart, maintenant)

  // Compte supprimé : délai long
  if (utilisateur && utilisateur.deleted_at) {
    return jours >= PARKING_MAX_RESILIE ? DECISIONS.LIBERER : DECISIONS.GARDER
  }

  // Abonné payant : gardé à vie
  if (typePlan !== 'FREE') return DECISIONS.GARDER

  // Utilisateur Free
  if (jours >= PARKING_MAX_FREE_JOURS) return DECISIONS.LIBERER
  if (jours >= RAPPEL_2_JOURS && !numero.warning_2_sent_at) return DECISIONS.RAPPEL_2
  if (jours >= RAPPEL_1_JOURS && !numero.warning_1_sent_at) return DECISIONS.RAPPEL_1

  return DECISIONS.GARDER
}

// Colonnes du cycle présentes dans la base ? (lecture sans donnée)
const regleHybrideDisponible = async () => {
  const { error } = await supabase.from('virtual_number').select(['number_id', ...COLONNES_CYCLE].join(', ')).limit(1)
  if (!error) return true
  if (estColonneAbsente(error)) return false
  throw new ErreurBase('vérification des colonnes du cycle des numéros', error)
}

// Numéros d'un statut, par pages (clé number_id croissante : un numéro qui
// change de statut pendant le parcours ne décale pas les pages suivantes).
async function * parcourirNumeros (filtrer, contexte) {
  let dernier = null
  for (;;) {
    let requete = filtrer(supabase.from('virtual_number').select('*'))
    if (dernier) requete = requete.gt('number_id', dernier)
    const page = donnees(await requete.order('number_id', { ascending: true }).limit(TAILLE_PAGE), contexte) || []
    if (page.length > 0) yield page
    if (page.length < TAILLE_PAGE) return
    dernier = page[page.length - 1].number_id
  }
}

const lireNumerosParques = () => parcourirNumeros((requete) => requete.eq('status', 'PARKED'), 'lecture des numéros parqués')

const lireNumerosEnQuarantaineTerminee = (maintenant) => parcourirNumeros(
  (requete) => requete.eq('status', 'QUARANTINE').lt('quarantine_until', maintenant.toISOString()),
  'lecture des numéros en fin de quarantaine'
)

// Propriétaires d'une page de numéros : user_id → { plan_id, deleted_at }.
// Une erreur de lecture arrête l'étape : jamais de numéro libéré « par défaut ».
const lireUtilisateurs = async (userIds) => {
  const ids = [...new Set(userIds.filter(Boolean))]
  if (ids.length === 0) return new Map()
  const lignes = donnees(
    await supabase.from('users').select('user_id, plan_id, deleted_at').in('user_id', ids),
    'lecture des propriétaires des numéros'
  ) || []
  return new Map(lignes.map((utilisateur) => [utilisateur.user_id, utilisateur]))
}

// Catalogue des forfaits : plan_id → billing_type (FREE, MONTHLY, PER_TRIP).
const lireTypesPlan = async () => {
  const lignes = donnees(
    await supabase.from('subscription_plan').select('plan_id, billing_type'),
    'lecture des forfaits'
  ) || []
  return new Map(lignes.map((forfait) => [forfait.plan_id, forfait.billing_type || 'FREE']))
}

// « FREE » si le compte n'a pas de forfait (ou un forfait inconnu).
const lireTypePlan = (planId, typesPlan) => (planId && typesPlan.get(planId)) || 'FREE'

// ════════════════════════════════════════════
// PROCÉDURES (modifient la base)
// ════════════════════════════════════════════
const journaliser = (typeAction, entiteId, userId = null) => journaliserAudit({
  userId,
  entite: ENTITE_AUDIT,
  action: typeAction,
  acteur: 'SYSTEM',
  extra: entiteId ? { entity_id: entiteId } : {}
})

// Parque un numéro libéré par un voyage, s'il ne sert à aucun autre voyage actif.
const parquerNumero = async (numberId, maintenant = new Date()) => {
  const voyagesActifs = donnees(
    await supabase.from('trip_declaration').select('declaration_id')
      .eq('number_id', numberId).in('status', ['PENDING', 'CONFIRMED']).limit(1),
    'recherche des voyages actifs du numéro'
  ) || []
  if (voyagesActifs.length > 0) return 0
  const parques = await parquerNumeros(
    (requete) => requete.eq('number_id', numberId).in('status', ['ACTIVE', 'AWAITING_ARRIVAL']),
    { maintenant, contexte: 'mise en parking du numéro' }
  )
  return parques.length
}

// Numéros de voyages terminés ou annulés : mis en parking s'ils sont libres.
const parquerNumerosLiberes = async (numberIds, maintenant = new Date()) => {
  let parques = 0
  for (const numberId of new Set(numberIds.filter(Boolean))) parques += await parquerNumero(numberId, maintenant)
  return parques
}

// Clôture (CONFIRMED → COMPLETED) ou annulation (PENDING → CANCELLED) des
// voyages échus. Mises à jour conditionnelles : les lignes modifiées sont
// retournées, une arrivée ou un retour détecté entre-temps n'est pas écrasé.
const cloturerVoyagesEchus = async (maintenant) => {
  const limiteRetour = dateISO(ajouterJours(maintenant, -DELAI_GRACE_JOURS))
  const limiteDepart = dateISO(ajouterJours(maintenant, -DELAI_MAX_SANS_ARRIVEE_JOURS))
  const colonnes = 'declaration_id, user_id, number_id'
  const termines = donnees(
    await supabase.from('trip_declaration').update({ status: 'COMPLETED' })
      .eq('status', 'CONFIRMED').lt('return_date', limiteRetour).select(colonnes),
    'clôture des voyages terminés'
  ) || []
  const annulesRetour = donnees(
    await supabase.from('trip_declaration').update({ status: 'CANCELLED' })
      .eq('status', 'PENDING').lt('return_date', limiteRetour).select(colonnes),
    'annulation des voyages jamais commencés'
  ) || []
  const annulesDepart = donnees(
    await supabase.from('trip_declaration').update({ status: 'CANCELLED' })
      .eq('status', 'PENDING').is('return_date', null).lt('departure_date', limiteDepart).select(colonnes),
    'annulation des voyages sans arrivée'
  ) || []
  return { termines, annules: [...annulesRetour, ...annulesDepart] }
}

// eSIM échues → EXPIRED. Lignes expirées retournées.
const expirerESIMEchues = async (maintenant) => {
  const colonnes = 'esim_id, user_id'
  const expirees = []
  // Échéance enregistrée (esim_profile.expires_at, colonne facultative).
  const { data, error } = await supabase.from('esim_profile').update({ status: 'EXPIRED' })
    .eq('status', 'ACTIVE').lt('expires_at', maintenant.toISOString()).select(colonnes)
  if (error && !estColonneAbsente(error)) throw new ErreurBase('expiration des eSIM échues', error)
  expirees.push(...(data || []))
  // Sans échéance enregistrée : durée du forfait depuis l'activation.
  for (const [plan, jours] of Object.entries(DUREE_FORFAIT_JOURS)) {
    const lignes = donnees(
      await supabase.from('esim_profile').update({ status: 'EXPIRED' })
        .eq('status', 'ACTIVE').eq('plan_type', plan)
        .lt('activated_at', ajouterJours(maintenant, -jours).toISOString()).select(colonnes),
      `expiration des forfaits eSIM ${plan}`
    ) || []
    expirees.push(...lignes)
  }
  return expirees
}

// Numéro parqué sans date (parqué avant la règle hybride) : le délai de
// conservation commence maintenant, jamais dans le passé.
const horodaterParking = async (numero, maintenant) => (donnees(
  await supabase.from('virtual_number').update({ parked_at: maintenant.toISOString() })
    .eq('number_id', numero.number_id).eq('status', 'PARKED').is('parked_at', null).select('number_id'),
  'datation du parking'
) || []).length > 0

// Rappel n° 1 ou 2 au propriétaire (centre de notifications et push), puis
// warning_n_sent_at. Le rappel 2 vaut aussi rappel 1 s'il n'a pas été envoyé
// (sinon le rappel 1, plus ancien, arriverait après lui). Faux si déjà envoyé.
const envoyerRappel = async (numero, numeroRappel, maintenant) => {
  const champ = numeroRappel === 1 ? 'warning_1_sent_at' : 'warning_2_sent_at'
  const horodatage = maintenant.toISOString()
  const champs = { [champ]: horodatage, ...(numeroRappel === 2 && !numero.warning_1_sent_at ? { warning_1_sent_at: horodatage } : {}) }
  const lignes = donnees(
    await supabase.from('virtual_number').update(champs)
      .eq('number_id', numero.number_id).eq('status', 'PARKED').is(champ, null).select('number_id'),
    'enregistrement du rappel'
  ) || []
  if (lignes.length === 0) return false

  const liberation = ajouterJours(new Date(debutParking(numero)), PARKING_MAX_FREE_JOURS)
  const joursRestants = Math.max(1, Math.ceil((liberation.getTime() - maintenant.getTime()) / MS_PAR_JOUR))
  await notifier(numero.user_id, {
    type: 'PLAN',
    titre: numeroRappel === 1 ? 'Votre numéro local sera bientôt libéré' : 'Dernier rappel : votre numéro local va être libéré',
    message: `Le numéro ${numero.did_number} sera libéré dans ${joursRestants} jours (le ${dateLisible(liberation)}). ` +
      'Pour le garder, déclarez un voyage vers ce pays ou passez à un forfait payant, qui le conserve à vie.',
    donnees: { motif: 'NUMERO_A_LIBERER', numberId: numero.number_id, rappel: numeroRappel, liberationLe: liberation.toISOString() }
  })
  return true
}

// Le numéro quitte son propriétaire et entre en quarantaine (30 jours) :
// il ne reçoit plus d'appels, mais son propriétaire peut encore le récupérer.
const mettreEnQuarantaine = async (numero, utilisateur, maintenant) => {
  const finQuarantaine = ajouterJours(maintenant, QUARANTAINE_JOURS)
  const lignes = donnees(
    await supabase.from('virtual_number').update({
      status: 'QUARANTINE',
      released_at: maintenant.toISOString(),
      quarantine_until: finQuarantaine.toISOString()
    }).eq('number_id', numero.number_id).eq('status', 'PARKED').select('number_id'),
    'mise en quarantaine du numéro'
  ) || []
  if (lignes.length === 0) return false
  // Compte supprimé : personne à prévenir.
  if (!(utilisateur && utilisateur.deleted_at)) {
    await notifier(numero.user_id, {
      type: 'PLAN',
      titre: 'Votre numéro local a été libéré',
      message: `Le numéro ${numero.did_number} n'est plus réservé à votre compte. Vous pouvez encore le récupérer jusqu'au ` +
        `${dateLisible(finQuarantaine)} en déclarant un voyage vers ce pays.`,
      donnees: { motif: 'NUMERO_LIBERE', numberId: numero.number_id, recuperableJusquau: finQuarantaine.toISOString() }
    })
  }
  return true
}

// Fin de quarantaine : le numéro devient réattribuable (EXPIRED, sans
// propriétaire : c'est ce que l'algo 15 recycle). Rien de l'ancien
// propriétaire ne doit suivre le numéro : profil miroir (nom, photo),
// règles de renvoi, eSIM, mode hors connexion.
const rendreReutilisable = async (numero, maintenant) => {
  const { data, error } = await mettreAJourAvecColonnesOptionnelles(supabase, 'virtual_number', {
    status: 'EXPIRED',
    user_id: null,
    quarantine_until: null,
    parked_at: null,
    warning_1_sent_at: null,
    warning_2_sent_at: null,
    keep_forever: false,
    activated_at: null,
    suspended_at: null,
    mirror_display_name: null,
    mirror_avatar_url: null,
    mirror_synced_at: null,
    last_used_at: null,
    is_offline_mode: false
  }, ['last_used_at', 'is_offline_mode'], (requete) => requete
    .eq('number_id', numero.number_id).eq('status', 'QUARANTINE').lt('quarantine_until', maintenant.toISOString()))
  if (error) throw new ErreurBase('remise en circulation du numéro', error)
  if (!data || data.length === 0) return false

  await executerSansEchec(
    supabase.from('forwarding_rule').delete().eq('number_id', numero.number_id),
    'suppression des règles de renvoi de l\'ancien propriétaire'
  )
  if (numero.user_id) invaliderCacheRegles(numero.user_id)
  await executerSansEchec(
    supabase.from('esim_profile').update({ status: 'EXPIRED' }).eq('number_id', numero.number_id).eq('status', 'ACTIVE'),
    'expiration des eSIM de l\'ancien propriétaire'
  )
  return true
}

// ════════════════════════════════════════════
// ALGORITHME PRINCIPAL
// ════════════════════════════════════════════
const nettoyageAutomatique = async ({ maintenant = new Date() } = {}) => {
  const bilan = {
    voyagesClotures: 0,
    voyagesAnnules: 0,
    numerosParques: 0,
    esimExpirees: 0,
    parkingsDates: 0,
    rappels: 0,
    misEnQuarantaine: 0,
    rendusReutilisables: 0,
    regleHybride: 'ACTIVE',
    erreurs: 0
  }
  const echec = (etape, erreur) => {
    bilan.erreurs += 1
    logger.error(`Nettoyage automatique : étape « ${etape} » en échec`, erreur)
  }

  // ── ÉTAPE 1 : clôturer les voyages dont le retour est dépassé
  try {
    const { termines, annules } = await cloturerVoyagesEchus(maintenant)
    for (const voyage of termines) await journaliser('VOYAGE_CLOTURE', voyage.declaration_id, voyage.user_id)
    for (const voyage of annules) await journaliser('VOYAGE_ANNULE', voyage.declaration_id, voyage.user_id)
    bilan.voyagesClotures = termines.length
    bilan.voyagesAnnules = annules.length
    bilan.numerosParques = await parquerNumerosLiberes([...termines, ...annules].map((voyage) => voyage.number_id), maintenant)
  } catch (erreur) { echec('voyages', erreur) }

  // ── ÉTAPE 2 : expirer les eSIM terminées
  try {
    const esims = await expirerESIMEchues(maintenant)
    for (const esim of esims) await journaliser('ESIM_EXPIREE', esim.esim_id, esim.user_id)
    bilan.esimExpirees = esims.length
  } catch (erreur) { echec('eSIM', erreur) }

  // Règle hybride (étapes 3 et 4) : seulement si la base a les colonnes du cycle.
  try {
    if (!(await regleHybrideDisponible())) bilan.regleHybride = 'INACTIVE'
  } catch (erreur) {
    bilan.regleHybride = 'NON_VERIFIEE'
    echec('règle hybride', erreur)
  }
  if (bilan.regleHybride === 'INACTIVE') {
    logger.warn('Règle hybride inactive : colonnes du cycle des numéros absentes (parked_at…), numéros parqués conservés')
  }
  if (bilan.regleHybride === 'ACTIVE') {
    // ── ÉTAPE 3 : rappels et libération des numéros parqués
    try {
      const typesPlan = await lireTypesPlan()
      for await (const page of lireNumerosParques()) {
        const utilisateurs = await lireUtilisateurs(page.map((numero) => numero.user_id))
        for (const numero of page) {
          if (!debutParking(numero)) {
            if (await horodaterParking(numero, maintenant)) bilan.parkingsDates += 1
            continue
          }
          const utilisateur = utilisateurs.get(numero.user_id) || null
          const typePlan = utilisateur ? lireTypePlan(utilisateur.plan_id, typesPlan) : 'FREE'
          const decision = decider(numero, utilisateur, typePlan, maintenant)

          if (decision === DECISIONS.RAPPEL_1 || decision === DECISIONS.RAPPEL_2) {
            const rappel = decision === DECISIONS.RAPPEL_1 ? 1 : 2
            if (await envoyerRappel(numero, rappel, maintenant)) {
              await journaliser(`RAPPEL_${rappel}_ENVOYE`, numero.number_id, numero.user_id)
              bilan.rappels += 1
            }
          }
          if (decision === DECISIONS.LIBERER && await mettreEnQuarantaine(numero, utilisateur, maintenant)) {
            await journaliser('NUMERO_MIS_EN_QUARANTAINE', numero.number_id, numero.user_id)
            bilan.misEnQuarantaine += 1
          }
        }
      }
    } catch (erreur) { echec('numéros parqués', erreur) }

    // ── ÉTAPE 4 : sortir de quarantaine les numéros prêts
    try {
      for await (const page of lireNumerosEnQuarantaineTerminee(maintenant)) {
        for (const numero of page) {
          if (await rendreReutilisable(numero, maintenant)) {
            await journaliser('NUMERO_REUTILISABLE', numero.number_id, numero.user_id)
            bilan.rendusReutilisables += 1
          }
        }
      }
    } catch (erreur) { echec('fin de quarantaine', erreur) }
  }

  logger.info('Nettoyage automatique terminé', bilan)
  return bilan
}

module.exports = {
  DELAI_GRACE_JOURS,
  PARKING_MAX_FREE_JOURS,
  RAPPEL_1_JOURS,
  RAPPEL_2_JOURS,
  QUARANTAINE_JOURS,
  PARKING_MAX_RESILIE,
  DECISIONS,
  calculerJoursEcoules,
  decider,
  parquerNumerosLiberes,
  nettoyageAutomatique
}
