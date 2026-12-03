'use strict'

// ════════════════════════════════════════════════════════════
// Coffre hors connexion (local_vault) : avant le départ, l'application
// télécharge de quoi fonctionner sans réseau à l'arrivée (numéro local,
// eSIM, nom affiché). Une copie chiffrée (AES-256-GCM, contexte = compte)
// est conservée en base pour la resynchronisation ; l'application garde le
// contenu dans le stockage sécurisé du téléphone. Le voyage est marqué
// vault_prepared, le numéro is_offline_mode. Purge à l'échéance (maintenance).
// ════════════════════════════════════════════════════════════

const supabase = require('../supabase')
const v = require('../utils/validation')
const logger = require('../utils/logger')
const { introuvable, conflit } = require('../utils/http')
const { donnees, executerSansEchec } = require('../utils/db')
const { auditerRequete } = require('../utils/audit')
const { chiffrerAuRepos, versBytea } = require('../utils/chiffrementRepos')
const { DELAI_GRACE_JOURS } = require('../algorithms/algo23_nettoyageAutomatique')

const MS_PAR_JOUR = 24 * 60 * 60 * 1000
// Le coffre vit jusqu'à la clôture du voyage par le nettoyage automatique (algo 23).
const GRACE_RETOUR_JOURS = DELAI_GRACE_JOURS
const DUREE_SANS_RETOUR_JOURS = 30

// Échéance du coffre : retour prévu + 3 jours, sinon départ + 30 jours.
const echeanceCoffre = (voyage, maintenant = new Date()) => {
  const base = voyage.return_date || voyage.departure_date
  const jours = voyage.return_date ? GRACE_RETOUR_JOURS : DUREE_SANS_RETOUR_JOURS
  const debut = base ? new Date(`${String(base).slice(0, 10)}T23:59:59Z`) : maintenant
  return new Date(Math.max(debut.getTime(), maintenant.getTime()) + jours * MS_PAR_JOUR)
}

const lireAppareil = async (userId, empreinte) => {
  if (!empreinte) return null
  const { data } = await supabase.from('device').select('device_id')
    .eq('user_id', userId).eq('device_fingerprint', empreinte).limit(1)
  return (data || [])[0] ? data[0].device_id : null
}

const chiffrer = (valeur, userId) => (valeur ? versBytea(chiffrerAuRepos(JSON.stringify(valeur), userId)) : null)

// ════════════════════════════════════════════
// POST /api/declarations/:declarationId/coffre   { deviceId? }
// ════════════════════════════════════════════
const preparerCoffre = async (req, res) => {
  const declarationId = v.identifiant(req.params.declarationId, 'declarationId')
  const empreinte = v.chaine(req.body && req.body.deviceId, 'deviceId', { optionnel: true, max: 128 }) || (req.auth && req.auth.deviceId) || null

  const voyage = donnees(
    await supabase.from('trip_declaration').select('*').eq('declaration_id', declarationId).maybeSingle(),
    'lecture du voyage'
  )
  if (!voyage) throw introuvable('Déclaration introuvable')
  if (!['PENDING', 'CONFIRMED'].includes(voyage.status)) throw conflit('Ce voyage est terminé ou annulé : aucun coffre à préparer', { statut: voyage.status })
  const userId = voyage.user_id

  const numero = voyage.number_id
    ? donnees(await supabase.from('virtual_number').select('*').eq('number_id', voyage.number_id).maybeSingle(), 'lecture du numéro')
    : null
  const esims = donnees(
    await supabase.from('esim_profile').select('*').eq('user_id', userId).eq('country_iso', voyage.destination_country)
      .eq('status', 'ACTIVE').order('created_at', { ascending: false }).limit(1),
    'lecture de l\'eSIM'
  ) || []
  const utilisateur = donnees(await supabase.from('users').select('display_name').eq('user_id', userId).maybeSingle(), 'lecture du compte')
  const appareil = await lireAppareil(userId, empreinte)
  const esim = esims[0] || null
  const maintenant = new Date()
  const expiration = echeanceCoffre(voyage, maintenant)

  const contenu = {
    declarationId,
    pays: voyage.destination_country,
    numero: numero ? { numberId: numero.number_id, didNumber: numero.did_number, statut: numero.status } : null,
    esim: voyage.has_own_esim
      ? { personnelle: true, fournisseur: voyage.own_esim_provider || null }
      : esim ? { personnelle: false, iccid: esim.iccid, forfait: esim.plan_type, quotaMo: esim.data_quota_mb } : null,
    nomAffiche: (utilisateur && utilisateur.display_name) || null,
    prepareLe: maintenant.toISOString(),
    expireLe: expiration.toISOString()
  }

  // Un seul coffre par compte et par pays : l'ancien est remplacé (version + 1).
  const anciens = donnees(
    await supabase.from('local_vault').select('vault_id, sync_version').eq('user_id', userId).eq('country_iso', voyage.destination_country),
    'lecture des coffres existants'
  ) || []
  const version = anciens.reduce((max, coffre) => Math.max(max, Number(coffre.sync_version) || 0), 0) + 1
  if (anciens.length > 0) {
    donnees(await supabase.from('local_vault').delete().in('vault_id', anciens.map((coffre) => coffre.vault_id)), 'remplacement du coffre')
  }

  const coffre = donnees(
    await supabase.from('local_vault').insert([{
      user_id: userId,
      device_id: appareil,
      country_iso: voyage.destination_country,
      virtual_number_encrypted: chiffrer(contenu.numero, userId),
      esim_profile_encrypted: chiffrer(contenu.esim, userId),
      display_name_encrypted: chiffrer(contenu.nomAffiche, userId),
      prepared_at: maintenant.toISOString(),
      expires_at: expiration.toISOString(),
      sync_version: version
    }]).select('vault_id, sync_version, expires_at').single(),
    'enregistrement du coffre'
  )

  await executerSansEchec(
    supabase.from('trip_declaration').update({ vault_prepared: true }).eq('declaration_id', declarationId),
    'marquage du voyage (coffre prêt)'
  )
  if (numero) {
    await executerSansEchec(
      supabase.from('virtual_number').update({ is_offline_mode: true }).eq('number_id', numero.number_id),
      'mode hors connexion du numéro'
    )
  }

  void auditerRequete(req, { userId, entite: 'VAULT', action: `COFFRE_PREPARE_${voyage.destination_country}` })
  logger.info('Coffre hors connexion préparé', { userId, pays: voyage.destination_country, version })
  return res.status(201).json({
    message: 'Coffre hors connexion prêt : votre numéro reste disponible même sans réseau à l\'arrivée',
    coffre: { vaultId: coffre.vault_id, version: coffre.sync_version, expireLe: coffre.expires_at, appareilLie: Boolean(appareil) },
    contenu
  })
}

module.exports = { preparerCoffre, echeanceCoffre }
