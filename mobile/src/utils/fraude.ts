// Libellés des alertes de fraude (algo 07 du backend, table fraud_alert).
export const TYPES_ALERTE: Record<string, string> = {
  AMOUNT: 'Montant inhabituel',
  FREQUENCY: 'Fréquence anormale',
  LOCATION: 'Pays inhabituel',
  DEVICE: 'Nouvel appareil',
  ML_DETECTION: 'Comportement atypique' // anciennes alertes, avant l'alignement sur la base
}

export const ACTIONS_ALERTE: Record<string, string> = {
  SUSPEND_NUMBER: 'Numéro suspendu',
  ALERT_ONLY: 'Alerte silencieuse',
  BLOCK_ACCOUNT: 'Compte bloqué'
}

// Alerte levée par le score statistique plutôt que par une règle.
export const origineAlerte = (origine: string | null | undefined): string =>
  origine === 'STATISTIQUE' ? ' · détection statistique' : ''
