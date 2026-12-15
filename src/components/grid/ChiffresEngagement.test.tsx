// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { ChiffresEngagement, joursLisibles } from './ChiffresEngagement'
import type { LineForGrid } from '@/services/missions'

const line: LineForGrid = {
  id: 'l1',
  label: 'Consultant ITSM',
  missionLabel: 'ITSM',
  clientName: 'ACME',
  displayUnit: 'JOUR',
  minutesParJour: 480,
  soldCentiemes: 3000,
  allowedSlotIds: [],
  lieuDefaut: 'DISTANCE',
  modeCra: 'MISSION',
}

describe('ChiffresEngagement', () => {
  afterEach(cleanup)

  it('écrit 1 et non 1,00, et garde une décimale utile', () => {
    expect(joursLisibles(100)).toBe('1')
    expect(joursLisibles(1250)).toBe('12,5')
  })

  it('dit vendus, réalisés, prévus et le reste', () => {
    render(
      <ChiffresEngagement
        line={line}
        totals={[
          { kind: 'REALISE', minutes: 480 * 18, minutesParJour: 480 },
          { kind: 'PREVISIONNEL', minutes: 480 * 7, minutesParJour: 480 },
        ]}
      />,
    )
    expect(screen.getByTestId('chiffre-vendus').textContent).toBe('Vendus30j')
    expect(screen.getByTestId('chiffre-realises').textContent).toBe('Réalisés18j')
    expect(screen.getByTestId('chiffre-prevus').textContent).toBe('Prévus7j')
    expect(screen.getByTestId('chiffre-reste').textContent).toBe('Reste5j')
    expect(screen.queryByTestId('chiffre-depassement')).toBeNull()
  })

  // Le dépassement ne se dit pas par la seule teinte : son libellé change et
  // il porte une icône.
  it('remplace le reste par le dépassement, nommé et marqué d’une icône', () => {
    render(
      <ChiffresEngagement
        line={line}
        totals={[{ kind: 'REALISE', minutes: 480 * 32, minutesParJour: 480 }]}
      />,
    )
    const tuile = screen.getByTestId('chiffre-depassement')
    expect(tuile.textContent).toBe('Dépassement2j')
    expect(tuile.querySelector('[data-icone="avertissement"]')).not.toBeNull()
    expect(screen.queryByTestId('chiffre-reste')).toBeNull()
  })
})
