import { describe, expect, test } from '@jest/globals'
import {
  dateLocale,
  drapeau,
  formaterDate,
  formaterDuree,
  formaterMontant,
  formaterNombre,
  formaterTelephone,
  normaliserTelephone,
  statutNumero,
  telephoneValide
} from '../format'
import { verifierNouveauPin } from '../pin'

const ESPACE_FINE = ' '
const INSECABLE = ' '

describe('téléphones', () => {
  test('format lisible des indicatifs utilisés', () => {
    expect(formaterTelephone('+33639980007')).toBe('+33 6 39 98 00 07')
    expect(formaterTelephone('+237690000001')).toBe('+237 6 90 00 00 01')
    expect(formaterTelephone('+221770000002')).toBe('+221 77 000 00 02')
    expect(formaterTelephone('+32460990042')).toBe('+32 460 99 00 42')
    expect(formaterTelephone('+2250700000003')).toBe('+225 07 00 00 00 03')
    expect(formaterTelephone('+15551234567')).toBe('+15551234567') // indicatif non référencé : inchangé
    expect(formaterTelephone(null)).toBe('—')
  })

  test('saisie libre normalisée au format E.164', () => {
    expect(normaliserTelephone('00237 6 90 00 00 01')).toBe('+237690000001')
    expect(normaliserTelephone('237.690-000(001)')).toBe('+237690000001')
    expect(telephoneValide('+237690000001')).toBe(true)
    expect(telephoneValide('+0123')).toBe(false)
  })
})

describe('montants et nombres', () => {
  test('FCFA sans décimales, euros à deux décimales, espaces insécables', () => {
    expect(formaterMontant(100000, 'XAF')).toBe(`100${ESPACE_FINE}000${INSECABLE}FCFA`)
    expect(formaterMontant(150.16, 'EUR')).toBe(`150,16${INSECABLE}€`)
    expect(formaterMontant(150, 'EUR')).toBe(`150${INSECABLE}€`)
    expect(formaterMontant('abc', 'EUR')).toBe('—')
  })

  test('nombres négatifs et décimales', () => {
    expect(formaterNombre(-1234.5, 1)).toBe(`−1${ESPACE_FINE}234,5`)
    expect(formaterNombre(0.905 * 100, 1)).toBe('90,5')
  })
})

describe('dates et durées', () => {
  test('dates courtes en français, date locale AAAA-MM-JJ', () => {
    expect(formaterDate('2026-12-24')).toBe('24 déc. 2026')
    expect(formaterDate(null)).toBe('—')
    expect(dateLocale(0)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  test('durées de verrouillage', () => {
    expect(formaterDuree(30)).toBe('moins d\'une minute')
    expect(formaterDuree(900)).toBe('15 min')
    expect(formaterDuree(5400)).toBe('1 h 30')
    expect(formaterDuree(14400)).toBe('4 h')
  })
})

describe('libellés', () => {
  test('drapeaux et statuts (valeur inconnue tolérée)', () => {
    expect(drapeau('fr')).toBe('🇫🇷')
    expect(drapeau('FRA')).toBe('🌐')
    expect(statutNumero('ACTIVE')).toEqual({ texte: 'Actif', ton: 'succes' })
    expect(statutNumero('NOUVEAU_STATUT')).toEqual({ texte: 'NOUVEAU_STATUT', ton: 'neutre' })
  })
})

describe('PIN', () => {
  test('mêmes règles que le serveur : suites et chiffres identiques refusés', () => {
    expect(verifierNouveauPin('1234', '')).toMatch(/trop simple/)
    expect(verifierNouveauPin('0000', '')).toMatch(/trop simple/)
    expect(verifierNouveauPin('2580', '2581')).toMatch(/ne correspondent pas/)
    expect(verifierNouveauPin('2580', '2580')).toBeNull()
    expect(verifierNouveauPin('258', '')).toMatch(/4 chiffres/)
  })
})
