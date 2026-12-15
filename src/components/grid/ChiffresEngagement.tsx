import { computeEngagement } from '@/core/engagement/compute'
import type { LineForGrid } from '@/services/missions'
import type { LineEngagementTotals } from '@/services/time-entries'
import { IconeAvertissement } from '@/components/ui/icons'
import { cn } from '@/lib/cn'

/** Centièmes de jour → « 12 » ou « 12,5 » : le zéro décimal n'apprend rien. */
export function joursLisibles(centiemes: number): string {
  return (centiemes / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 })
}

/**
 * Le bandeau des chiffres de la prestation saisie : vendus, réalisés, prévus,
 * puis le reste — ou le dépassement, s'il y en a un.
 *
 * Les mêmes chiffres que la réglette (`EngagementBar`), tirés du même calcul
 * (`computeEngagement`) sur le même cumul : toute la durée de la ligne, avec le
 * facteur figé à l'écriture de chaque saisie. On les lit ici d'un coup d'œil,
 * en haut de l'écran, au lieu de les chercher en petit sous la grille.
 *
 * Le dépassement ne se dit pas par la seule teinte rouille : il change aussi le
 * libellé (« Dépassement » au lieu de « Reste ») et porte une icône.
 */
export function ChiffresEngagement({
  line,
  totals,
}: {
  line: LineForGrid
  totals: LineEngagementTotals
}) {
  const e = computeEngagement({ venduCentiemes: line.soldCentiemes, entries: totals })
  const depasse = e.depassementCentiemes > 0

  const tuiles: { cle: string; libelle: string; valeur: number; ton?: 'danger' }[] = [
    { cle: 'vendus', libelle: 'Vendus', valeur: e.venduCentiemes },
    { cle: 'realises', libelle: 'Réalisés', valeur: e.realiseCentiemes },
    { cle: 'prevus', libelle: 'Prévus', valeur: e.prevuCentiemes },
    depasse
      ? { cle: 'depassement', libelle: 'Dépassement', valeur: e.depassementCentiemes, ton: 'danger' }
      : { cle: 'reste', libelle: 'Reste', valeur: e.resteCentiemes },
  ]

  return (
    <dl
      data-testid={`chiffres-${line.id}`}
      aria-label={`Chiffres de la prestation ${line.label}`}
      className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4"
    >
      {tuiles.map((t) => (
        <div
          key={t.cle}
          data-testid={`chiffre-${t.cle}`}
          className={cn(
            'rounded-lg border px-3 py-2',
            t.ton === 'danger'
              ? 'border-danger-edge bg-danger text-danger-ink'
              : 'border-rule bg-surface text-ink',
          )}
        >
          <dt
            className={cn(
              'flex items-center gap-1 text-xs font-medium',
              t.ton === 'danger' ? 'text-danger-ink' : 'text-muted',
            )}
          >
            {t.ton === 'danger' && <IconeAvertissement />}
            {t.libelle}
          </dt>
          <dd className="text-2xl font-semibold tabular-nums">
            {joursLisibles(t.valeur)}
            <span className="ml-1 text-sm font-normal">j</span>
          </dd>
        </div>
      ))}
    </dl>
  )
}
