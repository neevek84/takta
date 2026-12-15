import { describe, it, expect } from 'vitest'
import { versDocusealFields } from './docuseal-champs'

describe('versDocusealFields', () => {
  it('points PDF origine en bas → fractions origine en haut, page à partir de 1', () => {
    const [f] = versDocusealFields(
      [{ nature: 'SIGNATURE', ancre: '[[sig]]', page: 2, x: 84.2, y: 59.5, largeur: 168.4, hauteur: 59.5, pageLargeur: 842, pageHauteur: 595 }],
      'Signataire',
    )
    expect(f).toEqual({
      name: 'Signature 1',
      type: 'signature',
      role: 'Signataire',
      required: true,
      areas: [{ x: 0.1, y: 0.8, w: 0.2, h: 0.1, page: 2 }],
    })
  })

  it('un nom par champ, la date en type date', () => {
    const base = { ancre: 'a', page: 1, x: 0, y: 0, largeur: 10, hauteur: 10, pageLargeur: 100, pageHauteur: 100 }
    const champs = versDocusealFields([{ ...base, nature: 'SIGNATURE' }, { ...base, nature: 'DATE' }], 'R')
    expect(champs.map((c) => [c.name, c.type])).toEqual([['Signature 1', 'signature'], ['Date 2', 'date']])
  })

  it('refuse une page sans dimension', () => {
    expect(() =>
      versDocusealFields([{ nature: 'DATE', ancre: 'a', page: 1, x: 0, y: 0, largeur: 1, hauteur: 1, pageLargeur: 0, pageHauteur: 10 }], 'R'),
    ).toThrow()
  })
})
