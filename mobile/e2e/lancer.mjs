// ════════════════════════════════════════════════════════════
// Lanceur du parcours de bout en bout (npm run test:e2e) :
//   1. serveur de démonstration (API complète sur données fictives en mémoire),
//   2. export web de l'application, servi en local,
//   3. navigateur Chrome ou Edge piloté (puppeteer-core) qui joue e2e/parcours.mjs.
// Ports libres choisis au hasard : rien d'autre ne doit être démarré.
//
// Options : --sans-export  réutilise dist/ (export déjà fait)
//           --visible      affiche le navigateur
// Navigateur : détecté automatiquement, ou chemin dans la variable NAVIGATEUR.
// Captures d'écran : e2e/captures/ (echec.png en cas d'échec).
// ════════════════════════════════════════════════════════════

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launch } from 'puppeteer-core'
import { jouerParcours } from './parcours.mjs'

const DOSSIER_MOBILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RACINE_DEPOT = path.resolve(DOSSIER_MOBILE, '..')
const DIST = path.join(DOSSIER_MOBILE, 'dist')
const CAPTURES = path.join(DOSSIER_MOBILE, 'e2e', 'captures')
const sansExport = process.argv.includes('--sans-export')
const visible = process.argv.includes('--visible')

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const secondes = (debut) => `${((Date.now() - debut) / 1000).toFixed(1)} s`

// ── Ports et processus ─────────────────────────────────────
const portLibre = () => new Promise((resolve, reject) => {
  const sonde = net.createServer()
  sonde.on('error', reject)
  sonde.listen(0, '127.0.0.1', () => {
    const { port } = sonde.address()
    sonde.close(() => resolve(port))
  })
})

// Serveur de démo isolé : NODE_ENV=test (le fichier .env local n'est jamais
// lu), seule l'origine de l'application web est autorisée (CORS).
const demarrerApi = (port, origineApp) => {
  const journal = []
  const processus = spawn(process.execPath, [path.join(RACINE_DEPOT, 'scripts', 'demo-serveur.js')], {
    cwd: RACINE_DEPOT,
    env: { ...process.env, NODE_ENV: 'test', PORT: String(port), LOG_LEVEL: 'warn', CORS_ORIGINS: origineApp },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  processus.stdout.on('data', (morceau) => journal.push(String(morceau)))
  processus.stderr.on('data', (morceau) => journal.push(String(morceau)))
  return { processus, journal }
}

const attendreApi = async (urlApi, processus) => {
  const limite = Date.now() + 30000
  while (Date.now() < limite) {
    if (processus.exitCode !== null) throw new Error(`le serveur de démo s'est arrêté (code ${processus.exitCode})`)
    const sante = await fetch(`${urlApi}/api/health`).then((reponse) => (reponse.ok ? reponse.json() : null)).catch(() => null)
    if (sante) {
      // Garde-fou : le parcours crée, modifie et supprime des comptes.
      if (sante.mode !== 'demo') throw new Error(`le serveur ${urlApi} n'est pas en mode démo (mode : ${sante.mode})`)
      return
    }
    await pause(250)
  }
  throw new Error('serveur de démo injoignable après 30 s')
}

const exporterApplication = () => new Promise((resolve, reject) => {
  // Commande fixe, sans argument extérieur : le shell sert seulement à trouver npm (npm.cmd sous Windows).
  const processus = spawn('npm run export:web', { cwd: DOSSIER_MOBILE, stdio: 'inherit', shell: true })
  processus.on('error', reject)
  processus.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`export web en échec (code ${code})`))))
})

// ── Application web (export statique) ──────────────────────
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
}

const servirApplication = (port) => new Promise((resolve, reject) => {
  const serveur = http.createServer((requete, reponse) => {
    let chemin = '/'
    try {
      chemin = decodeURIComponent(new URL(requete.url, 'http://local').pathname)
    } catch {
      // URL mal formée : page d'accueil
    }
    let fichier = path.join(DIST, chemin)
    const existe = fichier.startsWith(DIST + path.sep) && fs.existsSync(fichier) && fs.statSync(fichier).isFile()
    if (!existe) {
      // Fichier manquant : erreur visible. Route de l'application : index.html.
      if (path.extname(chemin)) {
        reponse.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        reponse.end('introuvable')
        return
      }
      fichier = path.join(DIST, 'index.html')
    }
    reponse.writeHead(200, { 'Content-Type': TYPES[path.extname(fichier)] || 'application/octet-stream' })
    fs.createReadStream(fichier).pipe(reponse)
  })
  serveur.on('error', reject)
  serveur.listen(port, '127.0.0.1', () => resolve(serveur))
})

// ── Navigateur ─────────────────────────────────────────────
const CANDIDATS = {
  win32: [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe') : null
  ],
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium'
  ],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge']
}

const trouverNavigateur = () => {
  if (process.env.NAVIGATEUR) return process.env.NAVIGATEUR
  const trouve = (CANDIDATS[process.platform] || []).find((chemin) => chemin && fs.existsSync(chemin))
  if (!trouve) throw new Error('aucun navigateur Chrome ou Edge trouvé : indiquez son chemin dans la variable NAVIGATEUR')
  return trouve
}

// Erreurs réseau attendues (401, 404… vérifiés par les étapes) : le navigateur
// les journalise en « Failed to load resource ». Toute autre erreur fait échouer.
const erreurConsoleAttendue = (texte) => texte.startsWith('Failed to load resource')

// ── Déroulé ────────────────────────────────────────────────
const principal = async () => {
  const debut = Date.now()
  const ressources = { api: null, application: null, navigateur: null }
  const arreter = async () => {
    await ressources.navigateur?.close().catch(() => {})
    ressources.application?.closeAllConnections()
    ressources.application?.close()
    ressources.api?.processus.kill()
  }
  process.once('SIGINT', () => { void arreter().then(() => process.exit(130)) })

  try {
    if (sansExport) {
      if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('dist/index.html absent : lancez d’abord npm run export:web (ou retirez --sans-export)')
    } else {
      console.log('Export web de l’application…')
      await exporterApplication()
    }

    const [portApi, portApp] = [await portLibre(), await portLibre()]
    const urlApi = `http://127.0.0.1:${portApi}`
    const urlApp = `http://127.0.0.1:${portApp}`
    ressources.api = demarrerApi(portApi, urlApp)
    ressources.application = await servirApplication(portApp)
    await attendreApi(urlApi, ressources.api.processus)
    console.log(`Serveur de démo : ${urlApi} · application web : ${urlApp}`)

    const executable = trouverNavigateur()
    console.log(`Navigateur : ${executable}`)
    ressources.navigateur = await launch({
      executablePath: executable,
      headless: !visible,
      // Conteneurs d'intégration continue : bac à sable Chrome indisponible.
      args: ['--no-first-run', '--no-default-browser-check', '--disable-extensions', ...(process.env.CI ? ['--no-sandbox'] : [])]
    })
    const page = await ressources.navigateur.newPage()
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
    page.setDefaultNavigationTimeout(30000)
    // L'application lit l'adresse de l'API dans son stockage : aucun nouvel export par port.
    await page.evaluateOnNewDocument((url) => {
      try {
        localStorage.setItem('smartroam.serveur', url)
      } catch {
        // stockage indisponible : adresse par défaut
      }
    }, urlApi)

    const erreursPage = []
    page.on('pageerror', (erreur) => erreursPage.push(`exception : ${erreur.message}`))
    page.on('console', (message) => {
      if (message.type() === 'error' && !erreurConsoleAttendue(message.text())) erreursPage.push(`console : ${message.text()}`)
    })

    fs.rmSync(CAPTURES, { recursive: true, force: true })
    fs.mkdirSync(CAPTURES, { recursive: true })

    let numero = 0
    const etape = async (nom, action) => {
      numero += 1
      const debutEtape = Date.now()
      try {
        await action()
        if (erreursPage.length) throw new Error(`erreur dans la page :\n      ${erreursPage.join('\n      ')}`)
        console.log(`  ✓ ${String(numero).padStart(2)}. ${nom} (${secondes(debutEtape)})`)
      } catch (erreur) {
        console.log(`  ✗ ${String(numero).padStart(2)}. ${nom}\n      ${erreur.message}`)
        await page.screenshot({ path: path.join(CAPTURES, 'echec.png') }).catch(() => {})
        const texte = await page.evaluate(() => document.body?.innerText || '').catch(() => '')
        console.log(`\n  Écran au moment de l’échec (${page.url()}) :\n${texte.slice(0, 1500).replace(/^/gm, '    | ')}`)
        throw new Error(`étape « ${nom} » en échec`, { cause: erreur })
      }
    }

    console.log('\nParcours :')
    await jouerParcours({ page, urlApp, urlApi, dossierCaptures: CAPTURES, etape })
    console.log(`\nParcours de bout en bout réussi : ${numero} étapes en ${secondes(debut)}.`)
    console.log(`Captures d’écran : ${path.relative(process.cwd(), CAPTURES) || '.'}`)
  } catch (erreur) {
    console.error(`\nÉCHEC : ${erreur.message}`)
    const journal = ressources.api?.journal.join('').trim()
    if (journal) console.error(`\nJournal du serveur de démo (fin) :\n${journal.split('\n').slice(-25).join('\n')}`)
    process.exitCode = 1
  } finally {
    await arreter()
  }
}

await principal()
