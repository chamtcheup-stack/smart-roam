'use strict'

const express = require('express')
const { servirAvatar } = require('../controllers/photoControllers')

const router = express.Router()

// Public : photo de profil, nom de fichier aléatoire non devinable.
router.get('/avatars/:userId/:fichier', servirAvatar)

module.exports = router
