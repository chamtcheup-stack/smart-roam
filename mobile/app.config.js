// Configuration dynamique : complète app.json (qui reste la configuration de
// référence, modifiée par « eas init »).
//
// Notifications push sur Android : Firebase (FCM) exige le fichier
// google-services.json de l'application Android « com.smartroam.app ».
// Il est pris en compte s'il existe :
//   - dans le dossier mobile/ (construction locale ou fichier versionné) ;
//   - ou fourni par EAS dans la variable de fichier GOOGLE_SERVICES_JSON
//     (fichier non versionné : `eas env:create --type file`).
// Sans lui, l'application se construit et fonctionne, sans push sur Android.
const fs = require('fs')
const path = require('path')

const fichierGoogleServices = () => {
  if (process.env.GOOGLE_SERVICES_JSON) return process.env.GOOGLE_SERVICES_JSON
  return fs.existsSync(path.join(__dirname, 'google-services.json')) ? './google-services.json' : null
}

module.exports = ({ config }) => {
  const googleServicesFile = fichierGoogleServices()
  return {
    ...config,
    android: { ...config.android, ...(googleServicesFile ? { googleServicesFile } : {}) }
  }
}
