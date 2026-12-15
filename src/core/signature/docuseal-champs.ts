import type { SignatureChamp } from './connector'

/**
 * Un champ DocuSeal (`POST /submissions/pdf`, `documents[].fields[]`).
 *
 * Les zones sont en **fractions de page** (0 à 1), origine en **haut à
 * gauche**, page comptée à partir de 1 — la forme que rendent les exemples de
 * l'API. Takta parle en points PDF, origine en bas à gauche : la traduction
 * vit ici, pas dans le cœur.
 */
export interface DocusealField {
  name: string
  type: 'signature' | 'date'
  role: string
  required: true
  areas: Array<{ x: number; y: number; w: number; h: number; page: number }>
}

function fraction(part: number, tout: number): number {
  if (tout <= 0) throw new Error('Une page sans dimension ne peut pas porter de champ.')
  return Math.round((part / tout) * 10_000) / 10_000
}

export function versDocusealFields(
  champs: ReadonlyArray<SignatureChamp>,
  role: string,
): DocusealField[] {
  return champs.map((champ, i) => ({
    // Un nom par champ : DocuSeal regroupe les zones qui portent le même nom.
    name: `${champ.nature === 'SIGNATURE' ? 'Signature' : 'Date'} ${i + 1}`,
    type: champ.nature === 'SIGNATURE' ? 'signature' : 'date',
    role,
    required: true,
    areas: [
      {
        x: fraction(champ.x, champ.pageLargeur),
        // `y` désigne le **bas** du champ ; DocuSeal attend son **haut**,
        // compté depuis le haut de la page.
        y: fraction(champ.pageHauteur - (champ.y + champ.hauteur), champ.pageHauteur),
        w: fraction(champ.largeur, champ.pageLargeur),
        h: fraction(champ.hauteur, champ.pageHauteur),
        page: champ.page,
      },
    ],
  }))
}
