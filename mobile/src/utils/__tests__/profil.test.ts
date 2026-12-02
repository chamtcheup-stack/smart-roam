import { describe, expect, test } from '@jest/globals'
import type { Forfait } from '../../api/types'
import { atoutsForfait, forfaitParDefaut, libelleStatutResidence, normaliserNom, prixForfait, STATUTS_RESIDENCE, verifierNom } from '../profil'

const ESPACE_FINE = ' '
const INSECABLE = ' '

const forfait = (champs: Partial<Forfait>): Forfait => ({
  id: 'f', nom: 'Forfait', prix: 0, facturation: 'FREE', numerosMax: 1, esimIncluse: false, cdaIncluse: false, mhnvIncluse: false, ...champs
})

describe('nom affiché', () => {
  test('espaces superflus retirés', () => {
    expect(normaliserNom('  Awa   Ngono ')).toBe('Awa Ngono')
  })

  test('noms acceptés : accents, apostrophes droites ou typographiques, tirets, points', () => {
    for (const nom of ['Awa Ngono', 'Ndèye N’Diaye', "Aya N'Guessan", 'Jean-Pierre Mballa', 'M. Diop', 'Ὀδυσσεύς']) {
      expect(verifierNom(nom)).toBeNull()
    }
  })

  test('noms refusés : trop court, trop long, chiffres, symboles, ponctuation en tête', () => {
    expect(verifierNom(' A ')).toBe('Au moins 2 lettres')
    expect(verifierNom('A'.repeat(61))).toBe('60 caractères au plus')
    for (const nom of ['Awa 2', 'awa@orange', 'Awa_Ngono', '-Awa', "'Awa"]) {
      expect(verifierNom(nom)).toBe('Lettres, espaces, apostrophes, points et tirets uniquement')
    }
  })
})

describe('statut de résidence', () => {
  test('les quatre valeurs admises par la base, avec leurs libellés', () => {
    expect(STATUTS_RESIDENCE.map((s) => s.valeur)).toEqual(['RESIDENT', 'EXPAT_PERMANENT', 'STUDENT_ABROAD', 'DIGITAL_NOMAD'])
    expect(libelleStatutResidence('STUDENT_ABROAD')).toBe('Étudiant à l’étranger')
    expect(libelleStatutResidence(null)).toBe('—')
  })
})

describe('forfaits', () => {
  test('prix : gratuit, par mois, par voyage', () => {
    expect(prixForfait(forfait({ prix: 0, facturation: 'MONTHLY' }))).toBe('Gratuit')
    expect(prixForfait(forfait({ prix: 2500, facturation: 'MONTHLY' }))).toBe(`2${ESPACE_FINE}500${INSECABLE}FCFA par mois`)
    expect(prixForfait(forfait({ prix: 4500, facturation: 'PER_TRIP' }))).toBe(`4${ESPACE_FINE}500${INSECABLE}FCFA par voyage`)
  })

  test('atouts : numéros locaux et eSIM', () => {
    expect(atoutsForfait(forfait({ numerosMax: 1 }))).toEqual(['1 numéro local'])
    expect(atoutsForfait(forfait({ numerosMax: 5, esimIncluse: true }))).toEqual(['Jusqu’à 5 numéros locaux', 'eSIM incluse'])
  })

  test('par défaut : le forfait gratuit, sinon le premier ; aucun sans catalogue', () => {
    const gratuit = forfait({ id: 'free', facturation: 'FREE' })
    const plus = forfait({ id: 'plus', prix: 2500, facturation: 'MONTHLY' })
    expect(forfaitParDefaut([plus, gratuit])?.id).toBe('free')
    expect(forfaitParDefaut([plus])?.id).toBe('plus')
    expect(forfaitParDefaut([])).toBeNull()
  })
})
