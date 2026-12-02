'use strict'

const express = require('express')
const { listerForfaits } = require('../controllers/forfaitsControllers')

const router = express.Router()

// Public : le forfait se choisit à l'inscription, avant toute connexion.
router.get('/', listerForfaits)

module.exports = router
