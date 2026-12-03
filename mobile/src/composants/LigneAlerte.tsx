import { useMutation, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { View } from 'react-native'
import { messageErreur } from '../api/client'
import { api } from '../api/services'
import type { AlerteFraude } from '../api/types'
import { Badge, Bouton, Message, Rangee, Texte } from '../ui/composants'
import { espace } from '../ui/theme'
import { drapeau, formaterDateHeure, formaterMontant } from '../utils/format'
import { ACTIONS_ALERTE, origineAlerte, TYPES_ALERTE } from '../utils/fraude'

// Alerte de fraude pour le support : type, score, transaction en cause ;
// une fois examinée, elle est marquée comme traitée (fraud_alert.resolved_at).
export function LigneAlerte ({ alerte, lienFiche = false }: { alerte: AlerteFraude; lienFiche?: boolean }) {
  const client = useQueryClient()
  const traitement = useMutation({
    mutationFn: () => api.resoudreAlerte(alerte.alert_id || ''),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['alertes'] }) }
  })
  const declencheur = alerte.triggered_by
  const traiteeLe = traitement.data?.alerte.resolved_at ?? alerte.resolved_at
  return (
    <View style={{ gap: espace.xs, paddingVertical: espace.xs, opacity: traiteeLe ? 0.7 : 1 }}>
      <Rangee>
        <Texte gras>{TYPES_ALERTE[alerte.alert_type] || alerte.alert_type}</Texte>
        <Badge texte={`Score ${alerte.anomaly_score}/100`} ton={alerte.anomaly_score >= 80 ? 'danger' : 'alerte'} />
        {traiteeLe ? <Badge texte='Traitée' ton='succes' /> : null}
      </Rangee>
      <Texte petit secondaire>
        {ACTIONS_ALERTE[alerte.action_taken] || alerte.action_taken}
        {origineAlerte(declencheur?.origine)}
        {declencheur?.montant ? ` · ${formaterMontant(declencheur.montant, declencheur.devise || 'XAF')}` : ''}
        {declencheur?.pays ? ` · ${drapeau(declencheur.pays)} ${declencheur.pays}` : ''}
        {alerte.created_at ? ` · ${formaterDateHeure(alerte.created_at)}` : ''}
      </Texte>
      {traiteeLe ? <Texte petit secondaire>Traitée le {formaterDateHeure(traiteeLe)}</Texte> : null}
      <Rangee>
        {lienFiche
          ? <Bouton compact variante='secondaire' icone='person-outline' titre='Ouvrir la fiche du client' surAppui={() => router.push(`/client/${alerte.user_id}`)} />
          : null}
        {!traiteeLe && alerte.alert_id
          ? <Bouton compact variante='discret' icone='checkmark-done-outline' titre='Marquer comme traitée' chargement={traitement.isPending} surAppui={() => traitement.mutate()} />
          : null}
      </Rangee>
      <Message texte={traitement.error ? messageErreur(traitement.error) : null} ton='danger' />
    </View>
  )
}
