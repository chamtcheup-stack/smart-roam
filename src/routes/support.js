'use strict'

const express = require('express')
const { tableauDeBord } = require('../controllers/supportControllers')
const { authentifier, exigerRole, ROLES } = require('../middlewares/auth')

const router = express.Router()

router.use(authentifier, exigerRole(ROLES.ADMIN, ROLES.SERVICE))
// Indicateurs du support : ce qui demande une action et l'activité.
router.get('/tableau-de-bord', tableauDeBord)

module.exports = router
