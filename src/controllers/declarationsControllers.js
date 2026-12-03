'use strict'

const supabase = require('../supabase')
const v = require('../utils/validation')
const { introuvable, requeteInvalide, conflit } = require('../utils/http')
const logger = require('../utils/logger')
const { donnees, paginer } = require('../utils/db')
const { executerEnExclusion } = require('../utils/exclusion')
const { parquerNumerosLiberes } = require('../algorithms/algo23_nettoyageAutomatique')
const { tarifVoyage, facturerVoyage } = require('../utils/forfaits')
const { declarerDestination: declarer } = require('../algorithms/algo20_declarationDestination')

// ════════════════════════════════════════════
// POST /api/declarations/new   (en-tête Idempotency-Key recommandé)
// Déclarer un voyage (algo 20 → attribution du numéro, algo 15)
// ════════════════════════════════════════════
const declarerDestination = async (req, res) => {
  v.exigerChamps(req.body, ['userId', 'paysISO', 'dateDepart'])
  const userId = v.identifiant(req.body.userId, 'userId')
  const paysISO = v.paysISO(req.body.paysISO, 'paysISO')
  const dateDepart = v.date(req.body.dateDepart, 'dateDepart')
  const dateRetour = v.date(req.body.dateRetour, 'dateRetour', { optionnel: true }) || null
  // eSIM achetée ailleurs (mode BYOE) : aucune eSIM locale ne sera fournie.
  const esimPersonnelle = v.booleen(req.body.esimPersonnelle, 'esimPersonnelle', { optionnel: true, defaut: false })
  const fournisseurEsim = esimPersonnelle ? v.chaine(req.body.fournisseurEsim, 'fournisseurEsim', { optionnel: true, max: 60 }) || null : null

  // Forfait « par voyage » : compte Orange Money vérifié avant d'enregistrer.
  const utilisateur = donnees(
    await supabase.from('users').select('user_id, orange_money_account_id').eq('user_id', userId).maybeSingle(),
    'lecture du compte'
  )
  const tarif = utilisateur ? await tarifVoyage(utilisateur) : null

  // Deux déclarations simultanées du même voyage : la seconde retrouve la première.
  const resultat = await executerEnExclusion(`declaration:${userId}`, () => declarer({ userId, paysISO, dateDepart, dateRetour, esimPersonnelle, fournisseurEsim }))

  if (resultat.statut === 'EXISTANTE') {
    return res.status(200).json({
      message: resultat.declaration.status === 'CONFIRMED'
        ? 'Vous êtes déjà en voyage dans ce pays'
        : 'Déclaration déjà active pour ce pays',
      declaration: resultat.declaration
    })
  }

  // Le voyage n'est payé qu'une fois enregistré (une déclaration retrouvée ne l'est pas deux fois).
  let paiement = null
  if (tarif) {
    try {
      paiement = await facturerVoyage(userId, tarif, { paysISO })
    } catch (erreur) {
      logger.error('Prélèvement Orange Money du voyage impossible', erreur)
    }
  }

  return res.status(201).json({
    message: 'Déclaration enregistrée avec succès',
    declaration: resultat.declaration,
    numeroVirtuel: resultat.numeroVirtuel,
    pays: resultat.pays.name_fr || paysISO,
    paiement
  })
}

// ════════════════════════════════════════════
// GET /api/declarations/:userId
// ════════════════════════════════════════════
const getDeclarations = async (req, res) => {
  const page = v.pagination(req.query)
  const { lignes, total } = await paginer(
    supabase
      .from('trip_declaration')
      .select('*', { count: 'exact' })
      .eq('user_id', req.params.userId)
      .order('declaration_time', { ascending: false }),
    page,
    'lecture des déclarations'
  )

  return res.status(200).json({ declarations: lignes, total, ...page })
}

// ════════════════════════════════════════════
// PUT /api/declarations/:declarationId/cancel
// ════════════════════════════════════════════
const annulerDeclaration = async (req, res) => {
  const declarationId = v.identifiant(req.params.declarationId, 'declarationId')

  const existante = donnees(
    await supabase.from('trip_declaration').select('*').eq('declaration_id', declarationId).maybeSingle(),
    'lecture de la déclaration'
  )
  if (!existante) throw introuvable('Déclaration introuvable')
  if (existante.status === 'COMPLETED') throw requeteInvalide('Impossible d\'annuler un voyage terminé')
  if (existante.status === 'CANCELLED') {
    return res.status(200).json({ message: 'Déclaration déjà annulée', declaration: existante })
  }

  // Mise à jour conditionnelle : aucun changement concurrent de statut écrasé.
  const lignes = donnees(
    await supabase
      .from('trip_declaration')
      .update({ status: 'CANCELLED' })
      .eq('declaration_id', declarationId)
      .eq('status', existante.status)
      .select(),
    'annulation de la déclaration'
  ) || []
  if (lignes.length === 0) throw conflit('La déclaration a été modifiée entre-temps : réessayez')

  // Le numéro reste la propriété de l'utilisateur mais ne reçoit plus d'appels,
  // sauf s'il sert encore à un autre voyage actif.
  if (existante.number_id) {
    try {
      await parquerNumerosLiberes([existante.number_id])
    } catch (erreur) {
      logger.warn('Mise en parking du numéro après annulation impossible', erreur)
    }
  }

  return res.status(200).json({ message: 'Déclaration annulée', declaration: lignes[0] })
}

module.exports = {
  declarerDestination,
  getDeclarations,
  annulerDeclaration
}
