import { describe, expect, test } from '@jest/globals'
import { libelleStatutResidence, normaliserNom, verifierNom } from '../profil'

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
  test('libellés', () => {
    expect(libelleStatutResidence('RESIDENT')).toBe('Résident')
    expect(libelleStatutResidence('NON_RESIDENT')).toBe('Non-résident')
    expect(libelleStatutResidence(null)).toBe('—')
  })
})
