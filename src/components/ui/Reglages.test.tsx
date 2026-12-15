// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest'
import { useRef } from 'react'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { BarreEnregistrement, ReglageLigne } from './Reglages'

function Formulaire() {
  const ref = useRef<HTMLFormElement>(null)
  return (
    <form ref={ref}>
      <ReglageLigne titre="Durée" aide="Une aide">
        <label>
          Heures
          <input name="heures" defaultValue="8" />
        </label>
        <label>
          Dimanche
          <input type="checkbox" name="jours" value="7" />
        </label>
      </ReglageLigne>
      <BarreEnregistrement formulaire={ref} enCours={false} onAnnuler={() => ref.current?.reset()} />
    </form>
  )
}

describe('ReglageLigne', () => {
  afterEach(cleanup)

  it('nomme le groupe par son titre', () => {
    render(<Formulaire />)
    expect(screen.getByRole('group', { name: 'Durée' })).toBeDefined()
    expect(screen.getByText('Une aide')).toBeDefined()
  })
})

describe('BarreEnregistrement', () => {
  afterEach(cleanup)

  it('reste cachée tant que rien ne change', () => {
    render(<Formulaire />)
    expect(screen.getByRole('status', { hidden: true }).closest('[hidden]')).not.toBeNull()
  })

  it('compte les réglages modifiés, et revient à zéro quand on les remet', async () => {
    render(<Formulaire />)
    const heures = screen.getByLabelText('Heures')
    fireEvent.input(heures, { target: { value: '7' } })
    fireEvent.click(screen.getByLabelText('Dimanche'))

    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('2 modifications non enregistrées'),
    )

    fireEvent.input(heures, { target: { value: '8' } })
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('1 modification non enregistrée'),
    )
  })

  it('annule les modifications', async () => {
    render(<Formulaire />)
    fireEvent.input(screen.getByLabelText('Heures'), { target: { value: '7' } })
    await waitFor(() => expect(screen.getByRole('status').closest('[hidden]')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Annuler les modifications' }))
    await waitFor(() =>
      expect(screen.getByRole('status', { hidden: true }).closest('[hidden]')).not.toBeNull(),
    )
    expect((screen.getByLabelText('Heures') as HTMLInputElement).value).toBe('8')
  })
})
