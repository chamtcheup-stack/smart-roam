'use strict'

// Briques des fonctions ajoutées : codes TOTP (vecteurs officiels de la
// RFC 6238), chiffrement des secrets en base, Orange Money simulé, contrôle
// des images, échéance du coffre hors connexion.

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const { preparer } = require('../helpers/contexte')

const { requerir } = preparer()
const totp = requerir('src/utils/totp')
const { chiffrerAuRepos, dechiffrerAuRepos, versBytea, depuisBytea } = requerir('src/utils/chiffrementRepos')
const orangeMoney = requerir('src/utils/orangeMoney')
const { detecterImage } = requerir('src/controllers/photoControllers')
const { echeanceCoffre } = requerir('src/controllers/coffreControllers')

// Secret de la RFC 6238 (annexe B) : « 12345678901234567890 » en base32.
const SECRET_RFC = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'

describe('double authentification (TOTP, RFC 6238)', () => {
  test('vecteurs officiels (SHA-1, 6 derniers chiffres)', () => {
    const vecteurs = [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']]
    for (const [secondes, attendu] of vecteurs) assert.equal(totp.codeTOTP(SECRET_RFC, secondes * 1000), attendu, `T = ${secondes}`)
  })

  test('base32 : aller-retour, secret de 160 bits', () => {
    assert.equal(totp.encoderBase32(Buffer.from('12345678901234567890')), SECRET_RFC)
    assert.equal(totp.decoderBase32(SECRET_RFC.toLowerCase()).toString(), '12345678901234567890')
    const secret = totp.genererSecret()
    assert.match(secret, /^[A-Z2-7]{32}$/)
    assert.throws(() => totp.decoderBase32('ABC1'), /base32/)
  })

  test('vérification : pas voisin toléré (± 30 s), au-delà refusé, saisie invalide refusée', () => {
    const maintenant = 1111111111 * 1000
    assert.equal(totp.verifierTOTP(SECRET_RFC, '050471', maintenant), true)
    assert.equal(totp.verifierTOTP(SECRET_RFC, totp.codeTOTP(SECRET_RFC, maintenant - 30000), maintenant), true)
    assert.equal(totp.verifierTOTP(SECRET_RFC, totp.codeTOTP(SECRET_RFC, maintenant - 90000), maintenant), false)
    assert.equal(totp.verifierTOTP(SECRET_RFC, '050 471', maintenant), true)
    for (const saisie of ['', '12345', '1234567', null, 'abcdef']) assert.equal(totp.verifierTOTP(SECRET_RFC, saisie, maintenant), false)
  })

  test('lien otpauth : émetteur, compte et paramètres', () => {
    const lien = totp.lienOtpauth(SECRET_RFC, '+237699123456')
    assert.match(lien, /^otpauth:\/\/totp\/Smart%20Roam%3A%2B237699123456\?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Smart%20Roam&algorithm=SHA1&digits=6&period=30$/)
  })
})

describe('chiffrement des secrets en base', () => {
  test('aller-retour ; contexte différent ou valeur altérée → illisible', () => {
    const chiffre = chiffrerAuRepos('JBSWY3DPEHPK3PXP', 'compte-1')
    assert.match(chiffre, /^jwt:/) // ENCRYPTION_KEYS absent : clé dérivée de JWT_SECRET
    assert.equal(chiffre.includes('JBSWY3DPEHPK3PXP'), false)
    assert.equal(dechiffrerAuRepos(chiffre, 'compte-1'), 'JBSWY3DPEHPK3PXP')
    assert.equal(dechiffrerAuRepos(chiffre, 'compte-2'), null)
    assert.equal(dechiffrerAuRepos(`${chiffre.slice(0, -4)}AAAA`, 'compte-1'), null)
    assert.equal(dechiffrerAuRepos('texte-en-clair', 'compte-1'), null)
    assert.notEqual(chiffrerAuRepos('x', 'c'), chiffrerAuRepos('x', 'c')) // IV aléatoire
  })

  test('colonnes bytea : hexadécimal « \\x… » et retour', () => {
    assert.equal(versBytea('Aé'), '\\x41c3a9')
    assert.equal(depuisBytea('\\x41c3a9'), 'Aé')
  })
})

describe('Orange Money (simulé)', () => {
  test('mandat et paiement : références uniques marquées SIMULE, jamais de débit réel', async () => {
    assert.equal(orangeMoney.estSimule(), true)
    const mandat = await orangeMoney.creerMandat({ compte: '+237699123456', montant: 2500, devise: 'XAF', motif: 'test' })
    assert.deepEqual([mandat.statut, mandat.simulation], ['ACCEPTE', true])
    assert.match(mandat.mandat, /^OM-MANDAT-SIMULE-[0-9A-F]{12}$/)
    const paiements = await Promise.all([1, 2].map(() => orangeMoney.debiter({ compte: '+237699123456', montant: 10, devise: 'XAF', motif: 'test' })))
    assert.notEqual(paiements[0].reference, paiements[1].reference)
    assert.match(paiements[0].reference, /^OM-PAIEMENT-SIMULE-[0-9A-F]{12}$/)
  })

  test('compte requis : erreur 400 ORANGE_MONEY_REQUIS', () => {
    assert.equal(orangeMoney.exigerCompte({ orange_money_account_id: '+237699123456' }), '+237699123456')
    assert.throws(() => orangeMoney.exigerCompte({ orange_money_account_id: null }), (erreur) =>
      erreur.statut === 400 && erreur.details.code === 'ORANGE_MONEY_REQUIS' && erreur.details.champ === 'orangeMoneyAccountId')
  })
})

describe('photo et coffre', () => {
  test('type d\'image reconnu à son contenu, jamais à son nom', () => {
    assert.equal(detecterImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0])), 'jpg')
    assert.equal(detecterImage(Buffer.from('89504e470d0a1a0a0000', 'hex')), 'png')
    assert.equal(detecterImage(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])), 'webp')
    assert.equal(detecterImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null)
    assert.equal(detecterImage(Buffer.from('GIF89a......')), null)
  })

  test('échéance du coffre : retour + 3 jours (clôture du voyage, algo 23), sinon départ + 30 jours, jamais dans le passé', () => {
    const maintenant = new Date('2026-12-03T10:00:00Z')
    assert.equal(echeanceCoffre({ departure_date: '2026-12-10', return_date: '2026-12-20' }, maintenant).toISOString(), '2026-12-23T23:59:59.000Z')
    assert.equal(echeanceCoffre({ departure_date: '2026-12-10', return_date: null }, maintenant).toISOString(), '2027-01-09T23:59:59.000Z')
    assert.equal(echeanceCoffre({ departure_date: '2026-11-01', return_date: '2026-11-05' }, maintenant).toISOString(), '2026-12-06T10:00:00.000Z')
  })
})
