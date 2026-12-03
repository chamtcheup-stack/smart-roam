'use strict'

// ════════════════════════════════════════════════════════════
// Photo de profil (users.avatar_url) : envoyée en base64 par l'application,
// vérifiée (vrai JPEG / PNG / WebP, 2 Mo au plus), stockée dans l'espace
// privé « avatars » sous un nom impossible à deviner, puis servie par l'API.
// Les profils miroir publiés sont resynchronisés (consentement AVATAR).
// ════════════════════════════════════════════════════════════

const crypto = require('crypto')
const supabase = require('../supabase')
const v = require('../utils/validation')
const logger = require('../utils/logger')
const { requeteInvalide, introuvable } = require('../utils/http')
const { donnees } = require('../utils/db')
const { auditerRequete } = require('../utils/audit')
const { ESPACE_AVATARS, TAILLE_MAX_OCTETS, enregistrerFichier, lireFichier, supprimerFichier } = require('../utils/stockageFichiers')
const { synchroniserProfilMiroir } = require('../algorithms/algo18_synchronisationMiroir')
const { determinerRole } = require('../algorithms/algo10_zeroTrustJWT')
const { chargerUtilisateurActif, profilPublic } = require('./usersController')

const PREFIXE_URL = '/api/medias/avatars/'
const REGEX_FICHIER = /^[a-f0-9]{32}\.(jpg|png|webp)$/
const TYPES_PAR_EXTENSION = Object.freeze({ jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' })

// Type réel de l'image d'après ses premiers octets (jamais d'après l'extension annoncée).
const detecterImage = (octets) => {
  if (octets.length > 3 && octets[0] === 0xff && octets[1] === 0xd8 && octets[2] === 0xff) return 'jpg'
  if (octets.length > 8 && octets.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (octets.length > 12 && octets.toString('latin1', 0, 4) === 'RIFF' && octets.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  return null
}

const decoderImage = (valeur) => {
  const texte = v.chaine(valeur, 'image', { max: Math.ceil(TAILLE_MAX_OCTETS * 4 / 3) + 100 })
  // Accepte une URL data:image/…;base64, ou le base64 seul.
  const base64 = texte.replace(/^data:image\/[a-z+.-]+;base64,/i, '').replace(/\s/g, '')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw requeteInvalide('image : contenu base64 attendu', { champ: 'image' })
  const octets = Buffer.from(base64, 'base64')
  if (octets.length === 0) throw requeteInvalide('image vide', { champ: 'image' })
  if (octets.length > TAILLE_MAX_OCTETS) throw requeteInvalide('Photo trop lourde : 2 Mo au plus', { champ: 'image' })
  const extension = detecterImage(octets)
  if (!extension) throw requeteInvalide('Format non pris en charge : JPEG, PNG ou WebP', { champ: 'image' })
  return { octets, extension }
}

// Chemin dans l'espace de stockage d'une photo servie par l'API (sinon null :
// URL externe ou ancienne valeur, laissée telle quelle).
const cheminStocke = (url, userId) => {
  const texte = String(url || '')
  if (!texte.startsWith(`${PREFIXE_URL}${userId}/`)) return null
  const fichier = texte.slice(`${PREFIXE_URL}${userId}/`.length)
  return REGEX_FICHIER.test(fichier) ? `${userId}/${fichier}` : null
}

const resynchroniserMiroirs = async (userId) => {
  const { data } = await supabase.from('virtual_number').select('number_id').eq('user_id', userId).not('mirror_display_name', 'is', null)
  for (const { number_id: numberId } of data || []) {
    try {
      await synchroniserProfilMiroir(userId, numberId)
    } catch (erreur) {
      logger.warn('Resynchronisation du profil miroir impossible', erreur)
    }
  }
}

const enregistrerAvatar = async (userId, url) => donnees(
  await supabase.from('users').update({ avatar_url: url }).eq('user_id', userId).select().single(),
  'mise à jour de la photo de profil'
)

// ════════════════════════════════════════════
// PUT /api/users/:userId/photo   { image }  (base64 ou data:image/…;base64,…)
// ════════════════════════════════════════════
const modifierPhoto = async (req, res) => {
  const { userId } = req.params
  const { octets, extension } = decoderImage(req.body.image)
  const utilisateur = await chargerUtilisateurActif(userId)
  if (!utilisateur) throw introuvable('Utilisateur introuvable')

  const fichier = `${crypto.randomBytes(16).toString('hex')}.${extension}`
  await enregistrerFichier(ESPACE_AVATARS, `${userId}/${fichier}`, octets, TYPES_PAR_EXTENSION[extension])
  const misAJour = await enregistrerAvatar(userId, `${PREFIXE_URL}${userId}/${fichier}`)

  const ancien = cheminStocke(utilisateur.avatar_url, userId)
  if (ancien) await supprimerFichier(ESPACE_AVATARS, ancien)
  await resynchroniserMiroirs(userId)

  void auditerRequete(req, { userId, entite: 'USER', action: 'PHOTO_MODIFIEE' })
  return res.status(200).json({
    message: 'Photo de profil mise à jour',
    avatarUrl: misAJour.avatar_url,
    user: { ...profilPublic(misAJour), role: determinerRole(misAJour) }
  })
}

// ════════════════════════════════════════════
// DELETE /api/users/:userId/photo
// ════════════════════════════════════════════
const supprimerPhoto = async (req, res) => {
  const { userId } = req.params
  const utilisateur = await chargerUtilisateurActif(userId)
  if (!utilisateur) throw introuvable('Utilisateur introuvable')

  const misAJour = await enregistrerAvatar(userId, null)
  const ancien = cheminStocke(utilisateur.avatar_url, userId)
  if (ancien) await supprimerFichier(ESPACE_AVATARS, ancien)
  await resynchroniserMiroirs(userId)

  void auditerRequete(req, { userId, entite: 'USER', action: 'PHOTO_SUPPRIMEE' })
  return res.status(200).json({
    message: 'Photo de profil retirée',
    avatarUrl: null,
    user: { ...profilPublic(misAJour), role: determinerRole(misAJour) }
  })
}

// ════════════════════════════════════════════
// GET /api/medias/avatars/:userId/:fichier   (public)
// Nom de fichier aléatoire (128 bits) : seule une personne qui connaît l'URL
// (profil, profil miroir) peut afficher la photo.
// ════════════════════════════════════════════
const servirAvatar = async (req, res) => {
  const userId = v.identifiant(req.params.userId, 'userId')
  const { fichier } = req.params
  if (!REGEX_FICHIER.test(String(fichier))) throw introuvable('Photo introuvable')
  const contenu = await lireFichier(ESPACE_AVATARS, `${userId}/${fichier}`)
  if (!contenu) throw introuvable('Photo introuvable')
  res.set('Content-Type', TYPES_PAR_EXTENSION[fichier.split('.').pop()])
  res.set('Cache-Control', 'public, max-age=86400, immutable')
  res.set('Cross-Origin-Resource-Policy', 'cross-origin')
  return res.status(200).send(contenu.octets)
}

// Suppression du compte : la photo stockée est effacée.
const effacerPhotoStockee = async (utilisateur) => {
  const chemin = utilisateur && cheminStocke(utilisateur.avatar_url, utilisateur.user_id)
  if (chemin) await supprimerFichier(ESPACE_AVATARS, chemin).catch((erreur) => logger.warn('Effacement de la photo impossible', erreur))
}

module.exports = { modifierPhoto, supprimerPhoto, servirAvatar, effacerPhotoStockee, detecterImage, PREFIXE_URL }
