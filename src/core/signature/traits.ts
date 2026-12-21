/**
 * La signature dessinée, sans rien d'autre : ce module est lu par le
 * navigateur (la zone de dessin) **et** par le serveur (la validation). Il ne
 * doit donc rien importer qui n'existe pas dans un navigateur — pas même
 * `node:crypto`.
 *
 * Pur.
 */

/**
 * La signature dessinée : des traits, chacun une suite de points en
 * **millièmes** de la zone (0 à 1000 sur chaque axe, l'ordonnée vers le bas
 * comme à l'écran). Des entiers, comme partout : la zone change de taille
 * entre l'écran et le PDF, la forme non.
 */
export type Traits = number[][][]

/** Plafonds : une charge qui les dépasse n'est pas une signature, c'est un envoi forgé. */
export const TRAITS_MAX = 60
export const POINTS_MAX = 3000

/**
 * Remet des traits venus du navigateur dans la forme attendue, ou `null`.
 *
 * Rien n'est corrigé en silence au-delà de l'arrondi : une charge hors forme
 * est refusée, pas réparée. Un trait d'un seul point (un clic) est gardé — il
 * se dessine comme un point.
 */
export function normaliserTraits(brut: unknown): Traits | null {
  if (!Array.isArray(brut) || brut.length > TRAITS_MAX) return null
  let total = 0
  const traits: Traits = []
  for (const trait of brut) {
    if (!Array.isArray(trait) || trait.length === 0) return null
    const points: number[][] = []
    for (const point of trait) {
      if (!Array.isArray(point) || point.length !== 2) return null
      const [x, y] = point as unknown[]
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null
      if (x < 0 || x > 1000 || y < 0 || y > 1000) return null
      points.push([Math.round(x), Math.round(y)])
    }
    total += points.length
    if (total > POINTS_MAX) return null
    traits.push(points)
  }
  return traits
}


/**
 * Les proportions de la zone de dessin : celles du champ de signature du PDF
 * (148 × 34 points), pour que la signature n'y soit ni écrasée ni étirée.
 */
export const ZONE_DESSIN = { largeur: 444, hauteur: 102 } as const
