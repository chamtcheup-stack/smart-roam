'use strict'

// ════════════════════════════════════════════════════════════
// Chiffrement des secrets stockés en base (secret de double authentification,
// coffre hors connexion) : AES-256-GCM, avec un contexte authentifié (ex.
// identifiant du compte) qui empêche de recopier une valeur d'une ligne à
// l'autre.
//   - clé : trousseau ENCRYPTION_KEYS (algo 09) s'il est configuré ;
//   - sinon, clé dérivée de JWT_SECRET (HKDF) : changer JWT_SECRET rendrait
//     ces valeurs illisibles, configurer ENCRYPTION_KEYS en production.
// Format : « aes:<charge JSON de l'algo 09> » ou « jwt:<iv>.<tag>.<données> ».
// ════════════════════════════════════════════════════════════

const crypto = require('crypto')
const config = require('../config')
const { chiffrerMessage, dechiffrerMessage } = require('../algorithms/algo09_chiffrementAES')

const cleDerivee = () => Buffer.from(crypto.hkdfSync('sha256', config.jwt.secret, 'smart-roam', 'donnees-au-repos', 32))

const chiffrerAuRepos = (texte, contexte = '') => {
  if (config.chiffrement.cles) {
    return `aes:${JSON.stringify(chiffrerMessage(texte, { donneesAssociees: contexte }))}`
  }
  const iv = crypto.randomBytes(12)
  const chiffreur = crypto.createCipheriv('aes-256-gcm', cleDerivee(), iv)
  chiffreur.setAAD(Buffer.from(String(contexte)))
  const donnees = Buffer.concat([chiffreur.update(String(texte), 'utf8'), chiffreur.final()])
  return `jwt:${iv.toString('base64')}.${chiffreur.getAuthTag().toString('base64')}.${donnees.toString('base64')}`
}

// Texte clair, ou null si la valeur est altérée ou la clé inconnue.
const dechiffrerAuRepos = (valeur, contexte = '') => {
  const texte = String(valeur || '')
  try {
    if (texte.startsWith('aes:')) return dechiffrerMessage(JSON.parse(texte.slice(4)), { donneesAssociees: contexte })
    if (!texte.startsWith('jwt:')) return null
    const [iv, tag, donnees] = texte.slice(4).split('.').map((partie) => Buffer.from(partie, 'base64'))
    const dechiffreur = crypto.createDecipheriv('aes-256-gcm', cleDerivee(), iv)
    dechiffreur.setAAD(Buffer.from(String(contexte)))
    dechiffreur.setAuthTag(tag)
    return Buffer.concat([dechiffreur.update(donnees), dechiffreur.final()]).toString('utf8')
  } catch {
    return null
  }
}

// Colonnes bytea (PostgREST) : texte encodé en hexadécimal « \x… ».
const versBytea = (texte) => `\\x${Buffer.from(String(texte), 'utf8').toString('hex')}`
const depuisBytea = (valeur) => {
  const texte = String(valeur || '')
  return texte.startsWith('\\x') ? Buffer.from(texte.slice(2), 'hex').toString('utf8') : texte
}

module.exports = { chiffrerAuRepos, dechiffrerAuRepos, versBytea, depuisBytea }
