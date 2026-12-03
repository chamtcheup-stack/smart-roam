'use strict'

// ════════════════════════════════════════════════════════════
// Orange Money : paiement des forfaits (mandat de prélèvement) et règlement
// des conversions de devises. L'API Orange Money est payante : elle est
// SIMULÉE (ORANGE_MONEY_PROVIDER=simule, seul fournisseur disponible).
// Chaque opération simulée reçoit une référence unique, conservée en base
// (subscription.orange_money_mandate_id, currency_transaction.orange_money_ref)
// et journalisée. Pour brancher l'API réelle : remplacer les fonctions du
// fournisseur « simule » par des appels HTTPS (mêmes entrées et sorties).
// ════════════════════════════════════════════════════════════

const crypto = require('crypto')
const config = require('../config')
const logger = require('./logger')
const { requeteInvalide } = require('./http')

const reference = (prefixe) => `${prefixe}-SIMULE-${crypto.randomBytes(6).toString('hex').toUpperCase()}`

const FOURNISSEURS = {
  simule: {
    // Mandat de prélèvement récurrent (forfait mensuel ou par voyage).
    creerMandat: async ({ compte, montant, devise, motif }) => {
      const mandat = reference('OM-MANDAT')
      logger.info('Orange Money simulé : mandat de prélèvement créé', { compte: logger.masquerTelephone(compte), montant, devise, motif, mandat })
      return { statut: 'ACCEPTE', mandat, simulation: true }
    },
    // Débit (ou crédit, montant négatif) du porte-monnaie.
    debiter: async ({ compte, montant, devise, motif }) => {
      const ref = reference('OM-PAIEMENT')
      logger.info('Orange Money simulé : paiement effectué', { compte: logger.masquerTelephone(compte), montant, devise, motif, reference: ref })
      return { statut: 'REUSSI', reference: ref, simulation: true }
    }
  }
}

const fournisseur = () => FOURNISSEURS[config.orangeMoney.fournisseur] || FOURNISSEURS.simule

// Le compte Orange Money du client est requis pour tout paiement.
const exigerCompte = (utilisateur) => {
  const compte = utilisateur && utilisateur.orange_money_account_id
  if (!compte) {
    throw requeteInvalide('Ajoutez d\'abord votre numéro Orange Money à votre profil', { champ: 'orangeMoneyAccountId', code: 'ORANGE_MONEY_REQUIS' })
  }
  return compte
}

const creerMandat = (args) => fournisseur().creerMandat(args)
const debiter = (args) => fournisseur().debiter(args)

module.exports = { exigerCompte, creerMandat, debiter, estSimule: () => config.orangeMoney.fournisseur === 'simule' }
