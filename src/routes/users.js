'use strict'

const express = require('express')
const {
  inscrireUtilisateur,
  getUtilisateur,
  rechercherUtilisateur,
  modifierProfil,
  mettreAJourKYC,
  getMesNumeros,
  supprimerUtilisateur
} = require('../controllers/usersController')
const { lireMonAbonnement, modifierAbonnement } = require('../controllers/abonnementControllers')
const { lireResidence, declarerChangementResidence, suivreDeclarationResidence } = require('../controllers/residenceControllers')
const { listerNotifications, marquerNotificationsLues, enregistrerJetonPush } = require('../controllers/notificationsControllers')
const { modifierPhoto, supprimerPhoto } = require('../controllers/photoControllers')
const config = require('../config')
const {
  authentifier,
  exigerRole,
  exigerOperationSensible,
  exigerProprietaireParam,
  ROLES
} = require('../middlewares/auth')
const { limiterDebit } = require('../utils/limiteur')

const router = express.Router()

// Seuil par IP réglable (LIMITE_INSCRIPTIONS_IP_HEURE) : IP partagées (CGNAT).
const limiteurInscription = limiterDebit({
  fenetreMs: 60 * 60 * 1000,
  max: config.limites.inscriptionsParIPHeure,
  message: 'Trop d\'inscriptions depuis cette adresse, réessayez plus tard'
})

// ── Public ───────────────────────────────────────────────────
router.post('/register', limiteurInscription, inscrireUtilisateur)
router.post('/', limiteurInscription, inscrireUtilisateur) // compatibilité avec l'ancienne route

// ── Authentifié ──────────────────────────────────────────────
router.use(authentifier)

// Support : recherche d'un client par numéro de téléphone.
router.get('/', exigerRole(ROLES.ADMIN, ROLES.SERVICE), rechercherUtilisateur)
router.get('/:userId', exigerProprietaireParam('userId'), getUtilisateur)
router.put('/:userId', exigerProprietaireParam('userId'), modifierProfil)
router.get('/:userId/numbers', exigerProprietaireParam('userId'), getMesNumeros)
// Suppression du compte : confirmation par PIN exigée (jeton sensible).
router.delete('/:userId', exigerProprietaireParam('userId'), exigerOperationSensible, supprimerUtilisateur)
router.put('/:userId/kyc', exigerRole(ROLES.ADMIN, ROLES.SERVICE), exigerProprietaireParam('userId'), mettreAJourKYC)

// Forfait et abonnement (subscription_plan, subscription).
router.get('/:userId/abonnement', exigerProprietaireParam('userId'), lireMonAbonnement)
router.put('/:userId/abonnement', exigerProprietaireParam('userId'), modifierAbonnement)

// Lieu de vie et déclarations d'installation à l'étranger (residence_declaration).
router.get('/:userId/residence', exigerProprietaireParam('userId'), lireResidence)
router.post('/:userId/residence', exigerProprietaireParam('userId'), declarerChangementResidence)
router.put('/:userId/residence/:declarationId', exigerRole(ROLES.ADMIN, ROLES.SERVICE), exigerProprietaireParam('userId'), suivreDeclarationResidence)

// Photo de profil (users.avatar_url, espace de stockage « avatars »).
router.put('/:userId/photo', exigerProprietaireParam('userId'), modifierPhoto)
router.delete('/:userId/photo', exigerProprietaireParam('userId'), supprimerPhoto)

// Centre de notifications et jeton push de l'appareil (device.push_token).
router.get('/:userId/notifications', exigerProprietaireParam('userId'), listerNotifications)
router.put('/:userId/notifications/lues', exigerProprietaireParam('userId'), marquerNotificationsLues)
router.put('/:userId/push-token', exigerProprietaireParam('userId'), enregistrerJetonPush)

module.exports = router
