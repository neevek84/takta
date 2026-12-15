'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { shiftMonth } from '@/core/month/build'
import { IconeChevron, IconeChevronGauche } from '@/components/ui/icons'

const MOIS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
]

export function monthLabel(month: string): string {
  const m = Number(month.slice(5, 7))
  return `${MOIS[m - 1]} ${month.slice(0, 4)}`
}

export function MonthNav({ month }: { month: string }) {
  const router = useRouter()
  const parametres = useSearchParams()
  const today = new Date().toISOString().slice(0, 7)

  /**
   * **Changer de mois ne doit rien effacer de ce qu'on regarde.**
   *
   * Chaque mois est une route à part : l'état des composants ne survit pas à
   * la navigation. Travailler en tableau multi-CRA et retomber en calendrier
   * au mois suivant, c'est ce qui arrivait. Ce qu'on regarde vit donc dans
   * l'adresse, et l'adresse se reporte ici — sur les flèches, sur le retour au
   * mois courant, et sur le choix direct.
   *
   * La chaîne vide plutôt qu'un `?` seul : un point d'interrogation orphelin
   * dans la barre d'adresse donne l'air d'un lien fabriqué à la main.
   */
  const suffixe = parametres.toString() === '' ? '' : `?${parametres.toString()}`

  function allerAuMois(value: string): void {
    if (value) router.push(`/saisie/${value}${suffixe}`)
  }

  // Le même habit pour les trois liens : un bouton secondaire, à hauteur de
  // doigt. Les flèches en caractères (← →) dépendaient de la police système ;
  // les chevrons dessinés gardent la même métrique partout.
  const bouton =
    'touch-target inline-flex items-center justify-center rounded-md border border-rule bg-surface text-ink hover:bg-off'

  return (
    // `flex-wrap` et un sélecteur de mois borné : à 360 px, la ligne passait
    // à 438 px de large et faisait défiler tout l'écran de côté.
    <nav aria-label="Changer de mois" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex items-center gap-1">
        <Link
          href={`/saisie/${shiftMonth(month, -1)}${suffixe}`}
          aria-label="Mois précédent"
          className={`${bouton} px-2`}
        >
          <IconeChevronGauche className="size-4" />
        </Link>
        <Link
          href={`/saisie/${shiftMonth(month, 1)}${suffixe}`}
          aria-label="Mois suivant"
          className={`${bouton} px-2`}
        >
          <IconeChevron className="size-4" />
        </Link>
      </div>

      <span className="text-xl font-semibold capitalize text-ink">{monthLabel(month)}</span>

      {month !== today && (
        <Link href={`/saisie/${today}${suffixe}`} className={`${bouton} px-3 text-sm font-medium`}>
          Mois courant
        </Link>
      )}

      <input
        type="month"
        aria-label="Aller directement à un mois"
        value={month}
        onChange={(e) => allerAuMois(e.target.value)}
        className="w-40 rounded-md border border-rule bg-surface px-2 py-1 text-sm sm:ml-auto"
      />
    </nav>
  )
}
