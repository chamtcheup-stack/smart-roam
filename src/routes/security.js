'use strict'

const express = require('express')
const {
  creerPIN,
  verifierPIN,
  deverrouillerCompte,
  analyserRequeteWAF,
  listerAlertesFraude,
  resoudreAlerteFraude,
  reactiverNumero
} = require('../controllers/securityControllers')
const { preparerMFA, activerMFA, desactiverMFA, reinitialiserMFA } = require('../controllers/mfaControllers')
const { authentifier, exigerRole, exigerProprietaireCorps, exigerOperationSensible, ROLES } = require('../middlewares/auth')
const { limiterDebit } = require('../utils/limiteur')

const router = express.Router()

// Routes authentifiées : limitation par compte (et non par IP, partagée en CGNAT),
// en complément du verrou progressif anti-force brute.
const limiteurPIN = limiterDebit({
  fenetreMs: 15 * 60 * 1000,
  max: 30,
  message: "Trop d'opérations sur le PIN pour ce compte, réessayez plus tard",
  cle: (req) => (req.auth && req.auth.userId ? `compte:${req.auth.userId}` : `ip:${req.ip}`)
})

router.use(authentifier)

router.post('/pin/create', limiteurPIN, exigerProprietaireCorps('userId'), creerPIN)
router.post('/pin/verify', limiteurPIN, exigerProprietaireCorps('userId'), verifierPIN)
router.post('/pin/unlock', exigerRole(ROLES.ADMIN, ROLES.SERVICE), deverrouillerCompte)
router.post('/waf/analyze', exigerRole(ROLES.ADMIN, ROLES.SERVICE), analyserRequeteWAF)
// Support : alertes de fraude et levée de suspension d'un numéro.
router.get('/fraud-alerts', exigerRole(ROLES.ADMIN, ROLES.SERVICE), listerAlertesFraude)
router.put('/fraud-alerts/:alertId/resolve', exigerRole(ROLES.ADMIN, ROLES.SERVICE), resoudreAlerteFraude)
router.put('/numbers/:numberId/reactivate', exigerRole(ROLES.ADMIN, ROLES.SERVICE), reactiverNumero)

// Double authentification (users.mfa_secret) : le client l'active pour son
// propre compte ; la désactivation exige le PIN (jeton sensible) ; le support
// la retire si le téléphone est perdu.
router.post('/mfa/preparer', limiteurPIN, exigerRole(ROLES.USER, ROLES.ADMIN), preparerMFA)
router.post('/mfa/activer', limiteurPIN, exigerRole(ROLES.USER, ROLES.ADMIN), activerMFA)
router.post('/mfa/desactiver', limiteurPIN, exigerRole(ROLES.USER, ROLES.ADMIN), exigerOperationSensible, desactiverMFA)
router.post('/mfa/reinitialiser', exigerRole(ROLES.ADMIN, ROLES.SERVICE), reinitialiserMFA)

module.exports = router
