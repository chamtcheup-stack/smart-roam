import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { useSession } from '../session/SessionContext'
import { api } from './services'

// Requêtes partagées entre écrans (cache React Query par compte).
const useIdentifiant = () => useSession().utilisateur?.user_id ?? ''

export const usePays = () => useQuery({ queryKey: ['pays'], queryFn: api.pays, staleTime: 5 * 60_000 })

// Catalogue des forfaits (table subscription_plan) : inscription, profil, support.
export const useForfaits = () => useQuery({ queryKey: ['forfaits'], queryFn: async () => (await api.forfaits()).forfaits, staleTime: 5 * 60_000 })

// Forfait et abonnement du compte (subscription).
export const useAbonnement = () => {
  const userId = useIdentifiant()
  return useQuery({ queryKey: ['abonnement', userId], queryFn: () => api.abonnement(userId), enabled: Boolean(userId) })
}

// Lieu de vie et installations à l'étranger (residence_declaration).
export const useResidence = (userId?: string) => {
  const moi = useIdentifiant()
  const id = userId || moi
  return useQuery({ queryKey: ['residence', id], queryFn: () => api.residence(id), enabled: Boolean(id) })
}

export const useNumeros = () => {
  const userId = useIdentifiant()
  return useQuery({ queryKey: ['numeros', userId], queryFn: async () => (await api.numeros(userId)).numeros, enabled: Boolean(userId) })
}

export const useDeclarations = () => {
  const userId = useIdentifiant()
  return useQuery({ queryKey: ['declarations', userId], queryFn: async () => (await api.declarations(userId)).declarations, enabled: Boolean(userId) })
}

export const useRegles = () => {
  const userId = useIdentifiant()
  return useQuery({ queryKey: ['regles', userId], queryFn: async () => (await api.regles(userId)).regles, enabled: Boolean(userId) })
}

export const useEsims = () => {
  const userId = useIdentifiant()
  return useQuery({ queryKey: ['esims', userId], queryFn: async () => (await api.esims(userId)).esims, enabled: Boolean(userId) })
}

export const useConsentements = () => {
  const userId = useIdentifiant()
  return useQuery({ queryKey: ['consentements', userId], queryFn: async () => (await api.consentements(userId)).consentements, enabled: Boolean(userId) })
}

export const useHistoriqueChange = () => {
  const userId = useIdentifiant()
  return useQuery({ queryKey: ['change', userId], queryFn: async () => (await api.historiqueChange(userId)).transactions, enabled: Boolean(userId) })
}

export const useHistoriqueVoyages = () => {
  const userId = useIdentifiant()
  return useQuery({ queryKey: ['historique-voyages', userId], queryFn: async () => (await api.historiqueVoyages(userId)).historique, enabled: Boolean(userId) })
}

// Centre de notifications : relu chaque minute (nombre de non lues de l'accueil).
export const useNotifications = () => {
  const userId = useIdentifiant()
  return useQuery({ queryKey: ['notifications', userId], queryFn: () => api.notifications(userId), enabled: Boolean(userId), refetchInterval: 60_000 })
}

// Tableau de bord du support (ADMIN).
export const useTableauDeBord = (actif: boolean) =>
  useQuery({ queryKey: ['tableau-de-bord'], queryFn: api.tableauDeBord, enabled: actif, refetchInterval: 60_000 })

export const useSuggestion = (active: boolean) => useQuery({ queryKey: ['suggestion'], queryFn: api.suggestion, enabled: active, staleTime: 60_000 })

// Après une action, toutes les données affichées sont rechargées.
export const useActualiserTout = () => {
  const client = useQueryClient()
  return useCallback(() => client.invalidateQueries(), [client])
}
