import { describe, expect, test } from '@jest/globals'
import { libelleNonLues, presentationNotification } from '../notifications'
import { grouperCle, lirePieces } from '../saisie'

describe('double authentification', () => {
  test('clé affichée par groupes de 4 caractères', () => {
    expect(grouperCle('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')
    expect(grouperCle('ABCDEF')).toBe('ABCD EF')
  })
})

describe('pièces d’identité saisies par le support', () => {
  test('une pièce par ligne, espaces superflus et lignes vides retirés', () => {
    expect(lirePieces('  Passeport  \n\n Justificatif   de domicile\n ')).toEqual(['Passeport', 'Justificatif de domicile'])
    expect(lirePieces('')).toEqual([])
  })
})

describe('notifications', () => {
  test('catégorie et couleur par type, repli pour un type inconnu', () => {
    expect(presentationNotification('ARRIVAL')).toEqual({ categorie: 'Arrivée', ton: 'succes' })
    expect(presentationNotification('NUMBER_SUSPENDED').ton).toBe('danger')
    expect(presentationNotification('NOUVEAU_TYPE')).toEqual({ categorie: 'Information', ton: 'neutre' })
  })

  test('nombre de non lues abrégé au-delà de 99', () => {
    expect(libelleNonLues(3)).toBe('3')
    expect(libelleNonLues(120)).toBe('99+')
  })
})
