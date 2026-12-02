'use strict'

// ════════════════════════════════════════════════════════════
// Filiale Orange d'origine du client (users.home_orange_affiliate), déduite
// de l'indicatif de son numéro : un numéro +237… est un numéro Orange
// Cameroun. Elle est présentée aux correspondants à l'étranger dans le
// profil miroir (algo 18).
//
// Pays où le groupe Orange exploite un réseau mobile (liste à tenir à jour).
// Numéro d'un autre pays : aucune filiale enregistrée.
// ════════════════════════════════════════════════════════════

const FILIALES = Object.freeze([
  // Europe
  { indicatif: '33', nom: 'Orange France' },
  { indicatif: '32', nom: 'Orange Belgique' },
  { indicatif: '352', nom: 'Orange Luxembourg' },
  { indicatif: '34', nom: 'Orange Espagne' },
  { indicatif: '48', nom: 'Orange Pologne' },
  { indicatif: '40', nom: 'Orange Roumanie' },
  { indicatif: '421', nom: 'Orange Slovaquie' },
  { indicatif: '373', nom: 'Orange Moldavie' },
  // Afrique et Moyen-Orient
  { indicatif: '267', nom: 'Orange Botswana' },
  { indicatif: '226', nom: 'Orange Burkina Faso' },
  { indicatif: '237', nom: 'Orange Cameroun' },
  { indicatif: '236', nom: 'Orange Centrafrique' },
  { indicatif: '225', nom: 'Orange Côte d\'Ivoire' },
  { indicatif: '243', nom: 'Orange RDC' },
  { indicatif: '20', nom: 'Orange Égypte' },
  { indicatif: '224', nom: 'Orange Guinée' },
  { indicatif: '245', nom: 'Orange Guinée-Bissau' },
  { indicatif: '962', nom: 'Orange Jordanie' },
  { indicatif: '231', nom: 'Orange Liberia' },
  { indicatif: '261', nom: 'Orange Madagascar' },
  { indicatif: '223', nom: 'Orange Mali' },
  { indicatif: '212', nom: 'Orange Maroc' },
  { indicatif: '221', nom: 'Orange Sénégal' },
  { indicatif: '232', nom: 'Orange Sierra Leone' },
  { indicatif: '216', nom: 'Orange Tunisie' }
])

// Numéro E.164 (+237699123456) → « Orange Cameroun », ou null. Les indicatifs
// internationaux ne sont jamais le début d'un autre : une seule filiale possible.
const filialeOrange = (telephoneE164) => {
  const chiffres = String(telephoneE164 || '').replace(/\D/g, '')
  const filiale = FILIALES.find(({ indicatif }) => chiffres.startsWith(indicatif))
  return filiale ? filiale.nom : null
}

module.exports = { filialeOrange, FILIALES }
