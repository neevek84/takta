'use client'

import { useRouter } from 'next/navigation'
import { craStatusBadge } from '@/components/cra/StatusBadge'
import { cn } from '@/lib/cn'
import { ETATS_SUIVI, libelleEtat, type EtatSuivi } from '@/core/cra/etat-suivi'

/**
 * Le filtre du suivi, écrit dans l'adresse.
 *
 * **`router.push` et non un état local.** Le filtre est appliqué en base : le
 * changer doit refaire le rendu serveur, sinon il ne filtrerait rien. C'est
 * l'inverse exact du choix de vue de la Saisie, qui est entièrement local et
 * passe donc par `history.replaceState`.
 *
 * Le paramètre est toujours écrit, **même vide** : l'absence signifie « le
 * défaut », le vide signifie « l'utilisateur a tout décoché ». Confondre les
 * deux ressusciterait un filtre qu'il vient de retirer.
 */
export function FiltreEtats({
  etats,
  month,
  comptes,
}: {
  etats: EtatSuivi[]
  month: string | undefined
  /** Le nombre de CRA par état, indépendant du filtre : une pastille
   *  désactivée dit encore ce qu'elle masque. Absent, aucun nombre. */
  comptes?: Record<EtatSuivi, number>
}) {
  const router = useRouter()
  const actifs = new Set(etats)

  function basculer(etat: EtatSuivi): void {
    const prochains = new Set(actifs)
    if (prochains.has(etat)) prochains.delete(etat)
    else prochains.add(etat)

    // L'ordre du catalogue, pas celui des clics : deux adresses identiques
    // pour un même filtre.
    const retenus = ETATS_SUIVI.filter((e) => prochains.has(e))
    const parametres = new URLSearchParams()
    parametres.set('etats', retenus.join(','))
    if (month !== undefined) parametres.set('month', month)

    router.push(`/cra?${parametres.toString()}`)
  }

  // Des pastilles plutôt que des cases : le filtre se lit d'un coup d'œil, et
  // chaque état garde l'icône de son badge dans la liste. Activée, la pastille
  // est pleine ; désactivée, seulement cernée — une différence de forme et de
  // luminance, pas de teinte. `aria-pressed` la dit aux lecteurs d'écran.
  return (
    <fieldset className="mb-4 flex flex-wrap items-center gap-2">
      <legend className="sr-only">Filtrer par état</legend>
      {ETATS_SUIVI.map((etat) => {
        const actif = actifs.has(etat)
        const { icone: Icone } = craStatusBadge(etat)
        const libelle = libelleEtat(etat)
        const n = comptes?.[etat]
        return (
          <button
            key={etat}
            type="button"
            aria-pressed={actif}
            aria-label={n === undefined ? libelle : `${libelle} (${n})`}
            onClick={() => basculer(etat)}
            className={cn(
              'touch-target inline-flex items-center gap-2 rounded-full border px-3 text-sm font-medium',
              'transition-colors duration-150',
              actif
                ? 'border-ink bg-ink text-on-dark hover:bg-ink-deep'
                : 'border-rule bg-surface text-muted hover:text-ink',
            )}
          >
            <Icone />
            {libelle}
            {n !== undefined && <span className="tabular-nums">{n}</span>}
          </button>
        )
      })}
    </fieldset>
  )
}
