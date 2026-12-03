import { describe, expect, test } from '@jest/globals'
import { presentationNotification } from '../notifications'
import { conservationNumero } from '../numeros'

const MAINTENANT = new Date('2026-12-03T12:00:00Z')
const ilYa = (jours: number) => new Date(MAINTENANT.getTime() - jours * 86400000).toISOString()

describe('règle hybride : ce que deviendra un numéro', () => {
  const parque = (jours: number, champs = {}) => ({ status: 'PARKED' as const, parked_at: ilYa(jours), quarantine_until: null, keep_forever: false, ...champs })

  test('forfait payant ou keep_forever : conservé à vie', () => {
    expect(conservationNumero(parque(300), 'MONTHLY', MAINTENANT)).toEqual({ texte: 'Conservé à vie grâce à votre forfait.', ton: 'succes' })
    expect(conservationNumero(parque(300), 'PER_TRIP', MAINTENANT)?.ton).toBe('succes')
    expect(conservationNumero(parque(300, { keep_forever: true }), 'FREE', MAINTENANT)).toEqual({ texte: 'Conservé à vie.', ton: 'succes' })
  })

  test('forfait gratuit (ou aucun) : date de libération au jour 180, en alerte dans les 60 derniers jours', () => {
    const loin = conservationNumero(parque(10), 'FREE', MAINTENANT)
    // Parqué le 23 novembre 2026 : libéré 180 jours plus tard.
    expect(loin?.texte).toMatch(/^Conservé jusqu’au 22 mai 2027 avec le forfait gratuit/)
    expect(loin?.ton).toBe('neutre')
    expect(conservationNumero(parque(130), null, MAINTENANT)?.ton).toBe('alerte')
  })

  test('quarantaine : récupérable jusqu’à sa fin ; autres statuts : rien à signaler', () => {
    const libere = conservationNumero({ status: 'QUARANTINE', parked_at: null, quarantine_until: '2026-12-20T00:00:00Z', keep_forever: false }, 'FREE', MAINTENANT)
    expect(libere).toEqual({ texte: 'Libéré : vous pouvez encore le récupérer jusqu’au 20 décembre 2026 en déclarant un voyage vers ce pays.', ton: 'alerte' })
    expect(conservationNumero({ status: 'ACTIVE', parked_at: null, quarantine_until: null, keep_forever: false }, 'FREE', MAINTENANT)).toBeNull()
    expect(conservationNumero(parque(10, { parked_at: null }), 'FREE', MAINTENANT)).toBeNull()
  })

  test('notifications de la règle : catégorie « Numéro » d’après le motif', () => {
    expect(presentationNotification('PLAN', { motif: 'NUMERO_A_LIBERER' })).toEqual({ categorie: 'Numéro en veille', ton: 'alerte' })
    expect(presentationNotification('PLAN', { motif: 'NUMERO_LIBERE' }).categorie).toBe('Numéro libéré')
    expect(presentationNotification('PLAN', null).categorie).toBe('Forfait')
  })
})
