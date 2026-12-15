import type { ReactNode } from 'react'

import { cn } from '@/lib/cn'

/** Tableau dense : la grille de saisie et le plan de charge lisent des chiffres,
 *  pas de la prose. Le défilement horizontal est porté par l'enveloppe.
 *
 *  `tabular-nums` donne aux chiffres une chasse fixe : sans elle, « 11 » et
 *  « 100 » ne s'alignent pas d'une ligne à l'autre, dans une application dont
 *  chaque écran est une colonne de nombres. */
export function DataTable({ caption, children }: { caption: string; children: ReactNode }) {
  // Posé sur une surface cernée, avec un en-tête sur fond `off` : le tableau
  // se lit comme un objet de la page, et non comme du texte aligné.
  return (
    <div className="overflow-x-auto rounded-lg border border-rule bg-surface">
      <table
        className={cn(
          'border-collapse text-sm text-ink tabular-nums',
          // Toute la largeur de son cadre : un tableau plus étroit que sa
          // bordure laissait un vide à droite qui se lisait comme un oubli.
          'w-full [&_thead_th]:bg-off [&_thead_th]:py-2 [&_thead_th]:text-muted',
        )}
      >
        <caption className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  )
}
