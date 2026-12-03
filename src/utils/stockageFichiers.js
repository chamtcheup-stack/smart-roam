'use strict'

// ════════════════════════════════════════════════════════════
// Stockage des fichiers (photos de profil) :
//   - Supabase Storage, espace privé « avatars » (créé au premier envoi s'il
//     manque, voir aussi database/migrations/003_notifications_photos.sql) ;
//   - en mémoire en démonstration et en test (aucun fichier réel).
// Les fichiers sont servis par l'API (GET /api/medias/avatars/…), jamais
// directement depuis le stockage.
// ════════════════════════════════════════════════════════════

const config = require('../config')
const supabase = require('../supabase')
const logger = require('./logger')
const { ErreurBase } = require('./db')

const ESPACE_AVATARS = 'avatars'
const TAILLE_MAX_OCTETS = 2 * 1024 * 1024
const TYPES_IMAGES = Object.freeze(['image/jpeg', 'image/png', 'image/webp'])

// ── Mémoire (démonstration, tests) ──────────────────────────
const fichiersEnMemoire = new Map()
const stockageMemoire = {
  enregistrer: async (espace, chemin, octets, typeMime) => {
    fichiersEnMemoire.set(`${espace}/${chemin}`, { octets: Buffer.from(octets), typeMime })
  },
  lire: async (espace, chemin) => fichiersEnMemoire.get(`${espace}/${chemin}`) || null,
  supprimer: async (espace, chemin) => {
    fichiersEnMemoire.delete(`${espace}/${chemin}`)
  }
}

// ── Supabase Storage ────────────────────────────────────────
let espaceVerifie = false
const creerEspaceSiAbsent = async (espace) => {
  if (espaceVerifie) return
  const { error } = await supabase.storage.createBucket(espace, {
    public: false,
    fileSizeLimit: TAILLE_MAX_OCTETS,
    allowedMimeTypes: [...TYPES_IMAGES]
  })
  // Déjà existant (cas normal une fois la migration appliquée) : ignoré.
  if (error && !/exist|duplicate/i.test(String(error.message || ''))) {
    logger.warn('Création de l\'espace de stockage impossible', { espace, message: error.message })
  }
  espaceVerifie = true
}

const stockageSupabase = {
  enregistrer: async (espace, chemin, octets, typeMime) => {
    await creerEspaceSiAbsent(espace)
    const { error } = await supabase.storage.from(espace).upload(chemin, octets, { contentType: typeMime, upsert: true })
    if (error) throw new ErreurBase('enregistrement du fichier', { code: error.statusCode || 'STORAGE', message: error.message })
  },
  lire: async (espace, chemin) => {
    const { data, error } = await supabase.storage.from(espace).download(chemin)
    if (error || !data) return null
    return { octets: Buffer.from(await data.arrayBuffer()), typeMime: data.type || 'application/octet-stream' }
  },
  supprimer: async (espace, chemin) => {
    const { error } = await supabase.storage.from(espace).remove([chemin])
    if (error) logger.warn('Suppression du fichier impossible', { espace, message: error.message })
  }
}

const fournisseur = () => (config.demo || config.estTest || !supabase.storage ? stockageMemoire : stockageSupabase)

module.exports = {
  ESPACE_AVATARS,
  TAILLE_MAX_OCTETS,
  TYPES_IMAGES,
  enregistrerFichier: (espace, chemin, octets, typeMime) => fournisseur().enregistrer(espace, chemin, octets, typeMime),
  lireFichier: (espace, chemin) => fournisseur().lire(espace, chemin),
  supprimerFichier: (espace, chemin) => fournisseur().supprimer(espace, chemin),
  viderStockageMemoire: () => fichiersEnMemoire.clear()
}
