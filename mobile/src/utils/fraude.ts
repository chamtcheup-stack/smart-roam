// Libellés des alertes de fraude (algo 07 du backend).
export const TYPES_ALERTE: Record<string, string> = {
  AMOUNT: 'Montant inhabituel',
  FREQUENCY: 'Fréquence anormale',
  LOCATION: 'Pays inhabituel',
  DEVICE: 'Nouvel appareil',
  ML_DETECTION: 'Comportement atypique'
}

export const ACTIONS_ALERTE: Record<string, string> = {
  SUSPEND_NUMBER: 'Numéro suspendu',
  ALERT_ONLY: 'Alerte silencieuse'
}
