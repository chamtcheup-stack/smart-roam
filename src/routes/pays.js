'use strict'

const express = require('express')
const { listerPays, modifierExigencesKYC } = require('../controllers/paysControllers')
const { authentifier, exigerRole, ROLES } = require('../middlewares/auth')

const router = express.Router()

// Public : nécessaire avant toute connexion (écran d'inscription).
router.get('/', listerPays)
// Support : pièces d'identité exigées par le régulateur du pays.
router.put('/:code/kyc', authentifier, exigerRole(ROLES.ADMIN, ROLES.SERVICE), modifierExigencesKYC)

module.exports = router
