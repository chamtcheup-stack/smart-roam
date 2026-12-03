import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { messageErreur } from '../api/client'
import { usePays } from '../api/requetes'
import { api } from '../api/services'
import type { Pays } from '../api/types'
import { Bouton, Carte, Champ, EnTeteCarte, Message, Puces, Texte } from '../ui/composants'
import { drapeau } from '../utils/format'
import { lirePieces } from '../utils/saisie'

// Support : pièces d'identité exigées par le régulateur de chaque pays.
export function PiecesKycPays () {
  const pays = usePays()
  const [code, setCode] = useState<string | null>(null)
  const liste = pays.data?.pays || []
  const choisi = liste.find((p) => p.code === code) ?? null
  return (
    <Carte>
      <EnTeteCarte icone='document-text-outline' titre='Pièces d’identité par pays' />
      <Texte petit secondaire>Montrées au client tant que son identité n’est pas vérifiée. Sans liste propre au pays, une liste générique est affichée.</Texte>
      <Puces libelle='Pays' valeur={code} surChoix={setCode} options={liste.map((p) => ({ valeur: p.code, texte: `${drapeau(p.code)} ${p.nom}` }))} />
      {choisi ? <EditionPieces key={choisi.code} pays={choisi} /> : null}
    </Carte>
  )
}

function EditionPieces ({ pays }: { pays: Pays }) {
  const client = useQueryClient()
  const [saisie, setSaisie] = useState(pays.piecesKycParDefaut ? '' : pays.piecesKyc.join('\n'))
  const [remarques, setRemarques] = useState(pays.remarquesKyc || '')
  const pieces = lirePieces(saisie)
  const enregistrement = useMutation({
    mutationFn: () => api.modifierPiecesKyc(pays.code, pieces, remarques.trim() || undefined),
    onSuccess: () => client.invalidateQueries({ queryKey: ['pays'] })
  })
  return (
    <>
      {pays.piecesKycParDefaut ? <Message texte={`Aucune pièce propre à ce pays${pays.regulateur ? ` (régulateur : ${pays.regulateur})` : ''} : liste générique affichée.`} ton='info' /> : null}
      <Champ libelle='Pièces demandées (une par ligne)' value={saisie} onChangeText={setSaisie} multiline placeholder={'Passeport en cours de validité\nJustificatif de domicile de moins de 3 mois'} erreur={pieces.length > 10 ? '10 pièces au plus' : null} />
      <Champ libelle='Remarques (facultatif)' value={remarques} onChangeText={setRemarques} maxLength={500} />
      <Message texte={enregistrement.error ? messageErreur(enregistrement.error) : null} ton='danger' />
      {enregistrement.isSuccess ? <Message texte='Pièces enregistrées.' ton='succes' /> : null}
      <Bouton compact titre='Enregistrer' chargement={enregistrement.isPending} desactive={pieces.length === 0 || pieces.length > 10} surAppui={() => enregistrement.mutate()} />
    </>
  )
}
