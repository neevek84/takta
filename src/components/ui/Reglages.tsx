'use client'

import { useCallback, useEffect, useState, type ReactNode, type RefObject } from 'react'

import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/cn'

/**
 * Une ligne de réglage : le titre et son aide à gauche, le champ à droite.
 *
 * Un `fieldset` dont la légende est flottante : une légende flottante n'est
 * plus « la légende rendue » du fieldset, elle redevient un enfant ordinaire
 * et prend place dans la grille. Elle nomme toujours le groupe pour les
 * lecteurs d'écran. Sous `md`, tout s'empile.
 */
export function ReglageLigne({
  titre,
  aide,
  children,
  className,
}: {
  titre: string
  aide?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <fieldset
      className={cn(
        'grid min-w-0 gap-x-8 gap-y-2 border-t border-rule py-5 first:border-t-0 first:pt-0 last:pb-0',
        'md:grid-cols-[15rem_minmax(0,1fr)] md:grid-rows-[auto_1fr]',
        className,
      )}
    >
      <legend className="float-left font-medium text-ink md:col-start-1 md:row-start-1">
        {titre}
      </legend>
      {aide !== undefined && (
        <div className="self-start text-sm text-muted md:col-start-1 md:row-start-2">{aide}</div>
      )}
      <div className="min-w-0 md:col-start-2 md:row-span-2 md:row-start-1">{children}</div>
    </fieldset>
  )
}

/** Les valeurs nommées d'un formulaire, une chaîne par nom. */
function photographier(form: HTMLFormElement): Map<string, string> {
  const valeurs = new Map<string, string[]>()
  for (const [nom, valeur] of new FormData(form)) {
    if (typeof valeur !== 'string') continue
    valeurs.set(nom, [...(valeurs.get(nom) ?? []), valeur])
  }
  // Une case décochée n'apparaît pas dans `FormData` : on la note vide, sinon
  // la décocher puis la recocher compterait une modification fantôme.
  for (const el of Array.from(form.elements)) {
    const nom = (el as HTMLInputElement).name
    if (nom !== '' && !valeurs.has(nom)) valeurs.set(nom, [])
  }
  return new Map([...valeurs].map(([nom, v]) => [nom, v.join('\u0000')]))
}

function compterEcarts(avant: Map<string, string>, apres: Map<string, string>): number {
  const noms = new Set([...avant.keys(), ...apres.keys()])
  let n = 0
  for (const nom of noms) if (avant.get(nom) !== apres.get(nom)) n += 1
  return n
}

/**
 * La barre d'enregistrement, collée au bas de l'écran.
 *
 * Elle compte les réglages modifiés depuis le dernier enregistrement — un
 * réglage par nom de champ — et ne se montre qu'à partir du premier. Avant
 * elle, le bouton « Enregistrer » restait tout en bas d'une longue page, et
 * rien ne disait qu'une modification attendait.
 *
 * `version` : à changer quand l'état React du formulaire bouge sans
 * événement de saisie (une ligne ajoutée ou retirée). `enregistre` : à changer
 * après un enregistrement réussi ; la photographie de référence est reprise.
 */
export function BarreEnregistrement({
  formulaire,
  enCours,
  version,
  enregistre,
  onAnnuler,
}: {
  formulaire: RefObject<HTMLFormElement | null>
  enCours: boolean
  version?: unknown
  enregistre?: unknown
  onAnnuler?: () => void
}) {
  const [reference, setReference] = useState<Map<string, string> | null>(null)
  const [ecarts, setEcarts] = useState(0)

  const mesurer = useCallback(() => {
    const form = formulaire.current
    if (form === null || reference === null) return
    setEcarts(compterEcarts(reference, photographier(form)))
  }, [formulaire, reference])

  // La référence : au montage, puis après chaque enregistrement réussi.
  useEffect(() => {
    const form = formulaire.current
    if (form === null) return
    setReference(photographier(form))
    setEcarts(0)
  }, [formulaire, enregistre])

  // Après le rendu de React : un `onChange` met d'abord l'état à jour, et le
  // champ caché qui en dépend ne change qu'au rendu suivant.
  useEffect(() => {
    const form = formulaire.current
    if (form === null) return
    const differe = () => window.setTimeout(mesurer, 0)
    form.addEventListener('input', differe)
    form.addEventListener('change', differe)
    form.addEventListener('reset', differe)
    return () => {
      form.removeEventListener('input', differe)
      form.removeEventListener('change', differe)
      form.removeEventListener('reset', differe)
    }
  }, [formulaire, mesurer])

  useEffect(() => {
    mesurer()
  }, [version, mesurer])

  return (
    <div
      hidden={ecarts === 0 && !enCours}
      className="sticky bottom-0 z-10 -mx-4 mt-2 border-t border-rule bg-surface px-4 py-3 shadow-lift md:mx-0 md:rounded-lg md:border"
    >
      <div className="flex flex-wrap items-center gap-3">
        <p role="status" className="text-sm font-medium text-ink">
          {ecarts <= 1
            ? `${ecarts} modification non enregistrée`
            : `${ecarts} modifications non enregistrées`}
        </p>
        <div className="ml-auto flex gap-2">
          {onAnnuler !== undefined && (
            <Button type="button" variant="quiet" onClick={onAnnuler} disabled={enCours}>
              Annuler les modifications
            </Button>
          )}
          <Button type="submit" variant="primary" disabled={enCours}>
            {enCours ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </div>
      </div>
    </div>
  )
}
