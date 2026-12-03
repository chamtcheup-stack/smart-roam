'use strict'

// ════════════════════════════════════════════════════════════
// Codes à usage unique basés sur le temps (TOTP, RFC 6238) : double
// authentification avec une application comme Google Authenticator,
// Microsoft Authenticator ou Authy. HMAC-SHA1, 6 chiffres, pas de 30 s,
// tolérance d'un pas avant ou après (décalage d'horloge du téléphone).
// ════════════════════════════════════════════════════════════

const crypto = require('crypto')

const ALPHABET_BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const PAS_SECONDES = 30
const CHIFFRES = 6

const encoderBase32 = (octets) => {
  let bits = ''
  for (const octet of octets) bits += octet.toString(2).padStart(8, '0')
  let texte = ''
  for (let i = 0; i < bits.length; i += 5) texte += ALPHABET_BASE32[Number.parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]
  return texte
}

const decoderBase32 = (texte) => {
  const propre = String(texte).toUpperCase().replace(/[\s=]/g, '')
  let bits = ''
  for (const caractere of propre) {
    const valeur = ALPHABET_BASE32.indexOf(caractere)
    if (valeur < 0) throw new Error('secret base32 invalide')
    bits += valeur.toString(2).padStart(5, '0')
  }
  const octets = []
  for (let i = 0; i + 8 <= bits.length; i += 8) octets.push(Number.parseInt(bits.slice(i, i + 8), 2))
  return Buffer.from(octets)
}

const genererSecret = () => encoderBase32(crypto.randomBytes(20))

// Code du pas « compteur » (RFC 4226, troncature dynamique).
const codeHOTP = (secret, compteur) => {
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(compteur))
  const hmac = crypto.createHmac('sha1', decoderBase32(secret)).update(message).digest()
  const decalage = hmac[hmac.length - 1] & 0x0f
  const binaire = ((hmac[decalage] & 0x7f) << 24) | (hmac[decalage + 1] << 16) | (hmac[decalage + 2] << 8) | hmac[decalage + 3]
  return String(binaire % 10 ** CHIFFRES).padStart(CHIFFRES, '0')
}

const codeTOTP = (secret, maintenant = Date.now()) => codeHOTP(secret, Math.floor(maintenant / 1000 / PAS_SECONDES))

// Comparaison en temps constant, pas courant ± 1.
const verifierTOTP = (secret, code, maintenant = Date.now()) => {
  const saisi = Buffer.from(String(code || '').replace(/\s/g, ''))
  if (saisi.length !== CHIFFRES) return false
  const pas = Math.floor(maintenant / 1000 / PAS_SECONDES)
  return [-1, 0, 1].some((ecart) => crypto.timingSafeEqual(saisi, Buffer.from(codeHOTP(secret, pas + ecart))))
}

// Lien d'ajout à une application d'authentification (otpauth://).
const lienOtpauth = (secret, compte, emetteur = 'Smart Roam') =>
  `otpauth://totp/${encodeURIComponent(`${emetteur}:${compte}`)}?secret=${secret}&issuer=${encodeURIComponent(emetteur)}&algorithm=SHA1&digits=${CHIFFRES}&period=${PAS_SECONDES}`

module.exports = { genererSecret, codeTOTP, verifierTOTP, lienOtpauth, encoderBase32, decoderBase32 }
