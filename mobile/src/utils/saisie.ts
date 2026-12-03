// Clé de double authentification lisible pour une saisie manuelle : groupes de 4 caractères.
export const grouperCle = (secret: string): string => secret.replace(/(.{4})/g, '$1 ').trim()

// Pièces d'identité saisies par le support : une par ligne, lignes vides ignorées.
export const lirePieces = (saisie: string): string[] =>
  saisie.split('\n').map((ligne) => ligne.trim().replace(/\s+/g, ' ')).filter(Boolean)
