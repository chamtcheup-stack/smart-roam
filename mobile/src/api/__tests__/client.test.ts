import { describe, expect, jest, test } from '@jest/globals'
import { creerClient, ErreurApi, messageErreur, MESSAGE_REPONSE_INVALIDE } from '../client'
import { construireChemin } from '../contrat'
import type { Jetons } from '../types'

// Réponse HTTP minimale (le client n'utilise que ok, status, headers.get et text).
const reponse = (status: number, corps: unknown, { type = 'application/json', entetes = {} }: { type?: string; entetes?: Record<string, string> } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (nom: string) => ({ 'content-type': type, ...entetes } as Record<string, string>)[nom.toLowerCase()] ?? null },
  text: async () => (typeof corps === 'string' ? corps : JSON.stringify(corps))
})

const jetonsRenouveles: Jetons = { token_type: 'Bearer', access_token: 'acces-2', expires_in: 900, refresh_token: 'refresh-2', refresh_expires_in: 604800 }

const preparer = () => {
  const etat = { acces: 'acces-1' as string | null, renouvellement: 'refresh-1' as string | null, expiree: 0 }
  const appels: { url: string; methode: string; autorisation?: string }[] = []
  const fetchSimule = jest.fn<(url: string, init: RequestInit) => Promise<unknown>>()
  globalThis.fetch = fetchSimule as unknown as typeof fetch
  fetchSimule.mockImplementation(async (url: string, init: RequestInit) => {
    const entetes = (init.headers || {}) as Record<string, string>
    appels.push({ url, methode: String(init.method), autorisation: entetes.Authorization })
    return gestionnaire(url, init)
  })
  let gestionnaire: (url: string, init: RequestInit) => unknown = () => reponse(200, {})
  const client = creerClient({
    obtenirBase: () => 'http://api.test',
    obtenirJetons: () => ({ acces: etat.acces, renouvellement: etat.renouvellement }),
    enregistrerJetons: async (jetons) => {
      etat.acces = jetons.access_token
      etat.renouvellement = jetons.refresh_token
    },
    surSessionExpiree: () => { etat.expiree += 1 }
  })
  return { client, etat, appels, repondre: (fonction: typeof gestionnaire) => { gestionnaire = fonction } }
}

describe('client HTTP', () => {
  test('jeton expiré : un seul renouvellement, puis la requête est rejouée avec le nouveau jeton', async () => {
    const { client, etat, appels, repondre } = preparer()
    repondre((url, init) => {
      if (url.endsWith('/api/auth/refresh')) return reponse(200, { message: 'ok', tokens: jetonsRenouveles })
      const autorisation = ((init.headers || {}) as Record<string, string>).Authorization
      return autorisation === 'Bearer acces-2' ? reponse(200, { valeur: 42 }) : reponse(401, { erreur: 'Jeton expiré', code: 'TOKEN_EXPIRE' })
    })
    // Deux requêtes simultanées : le renouvellement n'a lieu qu'une fois.
    const [a, b] = await Promise.all([client.executer<{ valeur: number }>('/api/a'), client.executer<{ valeur: number }>('/api/b')])
    expect([a.valeur, b.valeur]).toEqual([42, 42])
    expect(appels.filter((appel) => appel.url.endsWith('/api/auth/refresh'))).toHaveLength(1)
    expect(etat.acces).toBe('acces-2')
  })

  test('renouvellement impossible : session expirée signalée et erreur 401 remontée', async () => {
    const { client, etat, repondre } = preparer()
    repondre((url) => (url.endsWith('/api/auth/refresh')
      ? reponse(401, { erreur: 'Refresh token invalide ou expiré', code: 'REFRESH_INVALIDE' })
      : reponse(401, { erreur: 'Jetons révoqués', code: 'TOKENS_REVOQUES' })))
    await expect(client.executer('/api/a')).rejects.toMatchObject({ statut: 401, code: 'TOKENS_REVOQUES' })
    expect(etat.expiree).toBe(1)
  })

  test('confirmation par PIN requise ou jeton explicite : jamais de renouvellement', async () => {
    const { client, appels, repondre } = preparer()
    repondre(() => reponse(401, { erreur: 'Confirmation par PIN requise', code: 'CONFIRMATION_PIN_REQUISE' }))
    await expect(client.executer('/api/currency/confirm', { methode: 'POST', corps: {} })).rejects.toMatchObject({ code: 'CONFIRMATION_PIN_REQUISE' })
    await expect(client.executer('/api/x', { jeton: 'jeton-sensible' })).rejects.toBeInstanceOf(ErreurApi)
    expect(appels.some((appel) => appel.url.endsWith('/api/auth/refresh'))).toBe(false)
    expect(appels[1].autorisation).toBe('Bearer jeton-sensible')
  })

  test('réponse non JSON (mauvaise adresse de serveur) : erreur explicite', async () => {
    const { client, repondre } = preparer()
    repondre(() => reponse(200, '<!doctype html><html></html>', { type: 'text/html' }))
    await expect(client.executer('/api/pays')).rejects.toMatchObject({ code: 'REPONSE_INVALIDE', message: MESSAGE_REPONSE_INVALIDE })
  })

  test('serveur injoignable : statut 0, message réseau', async () => {
    const { client, repondre } = preparer()
    repondre(() => { throw new TypeError('Network request failed') })
    await expect(client.executer('/api/health', { authentifie: false })).rejects.toMatchObject({ statut: 0, code: 'RESEAU' })
  })

  test('aucune requête avant que l\'adresse du serveur soit connue', async () => {
    const appels: string[] = []
    globalThis.fetch = (async (url: string) => {
      appels.push(url)
      return reponse(200, { ok: true })
    }) as unknown as typeof fetch
    let fournirBase: () => void = () => {}
    const basePrete = new Promise<void>((resolve) => { fournirBase = resolve })
    let base = ''
    const client = creerClient({
      obtenirBase: () => base,
      attendreBase: () => basePrete,
      obtenirJetons: () => ({ acces: null, renouvellement: null }),
      enregistrerJetons: async () => {},
      surSessionExpiree: () => {}
    })
    const requete = client.executer('/api/pays', { authentifie: false })
    await Promise.resolve()
    expect(appels).toEqual([])
    base = 'http://api.test'
    fournirBase()
    await requete
    expect(appels).toEqual(['http://api.test/api/pays'])
  })

  test('messages d\'erreur lisibles (délai indiqué en cas de limitation)', () => {
    expect(messageErreur(new ErreurApi(429, 'Trop de tentatives', undefined, {}, 900))).toBe('Trop de tentatives (réessayez dans 15 minutes)')
    expect(messageErreur(new ErreurApi(429, 'Trop de codes', undefined, {}, 30))).toBe('Trop de codes (réessayez dans une minute)')
    expect(messageErreur(new Error('boum'))).toBe('boum')
  })
})

describe('construction des chemins', () => {
  test('paramètres encodés, paramètres de requête vides ignorés', () => {
    expect(construireChemin('/api/users/{userId}/numbers', { userId: 'a b' }, { limit: 100, offset: undefined })).toBe('/api/users/a%20b/numbers?limit=100')
    expect(construireChemin('/api/users', {}, { telephone: '+221770000002' })).toBe('/api/users?telephone=%2B221770000002')
    expect(() => construireChemin('/api/users/{userId}', {})).toThrow(/userId/)
  })
})
