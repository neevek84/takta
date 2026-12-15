// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const { push } = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(),
}))

// eslint-disable-next-line import/first -- `vi.mock` est hissé au-dessus des imports.
import { FiltreEtats } from './FiltreEtats'

describe('FiltreEtats', () => {
  afterEach(() => {
    cleanup()
    push.mockClear()
  })

  it('propose les cinq etats', () => {
    render(<FiltreEtats etats={['BROUILLON', 'ENVOYE', 'REFUSE']} month={undefined} />)

    for (const nom of ['Brouillon', 'Envoyé', 'Validé', 'Refusé', 'Facturé']) {
      expect(screen.getByRole('button', { name: nom })).toBeTruthy()
    }
  })

  it('active ce qui est actif, desactive le reste', () => {
    render(<FiltreEtats etats={['BROUILLON', 'ENVOYE', 'REFUSE']} month={undefined} />)

    expect(screen.getByRole('button', { name: 'Envoyé' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Validé' }).getAttribute('aria-pressed')).toBe('false')
  })

  // Ce qu'on regarde vit dans l'adresse : c'est ce qui rend le filtrage
  // partageable, rejouable, et resistant au rechargement.
  it('ecrit le choix dans l adresse', async () => {
    render(<FiltreEtats etats={['ENVOYE']} month={undefined} />)

    await userEvent.click(screen.getByRole('button', { name: 'Facturé' }))

    expect(push).toHaveBeenCalledWith('/cra?etats=ENVOYE%2CFACTURE')
  })

  // Tout decocher n'est pas « revenir au defaut » : c'est un choix, et
  // l'adresse doit pouvoir le dire.
  it('ecrit un parametre vide quand tout est decoche', async () => {
    render(<FiltreEtats etats={['ENVOYE']} month={undefined} />)

    await userEvent.click(screen.getByRole('button', { name: 'Envoyé' }))

    expect(push).toHaveBeenCalledWith('/cra?etats=')
  })

  // Une pastille desactivee dit encore ce qu'elle masque.
  it('montre le nombre de CRA de chaque etat, actif ou non', () => {
    render(
      <FiltreEtats
        etats={['ENVOYE']}
        month={undefined}
        comptes={{ BROUILLON: 2, ENVOYE: 1, VALIDE: 4, REFUSE: 0, FACTURE: 7 }}
      />,
    )

    const valide = screen.getByRole('button', { name: 'Validé (4)' })
    expect(valide.getAttribute('aria-pressed')).toBe('false')
    expect(valide.textContent).toBe('Validé4')
  })

  // Actif ou non ne se dit pas par la seule teinte : chaque pastille porte
  // l'icone de son etat, et l'etat actif est plein.
  it('porte l icone de l etat', () => {
    render(<FiltreEtats etats={['ENVOYE']} month={undefined} />)

    expect(
      screen.getByRole('button', { name: 'Envoyé' }).querySelector('[data-icone="envoye"]'),
    ).not.toBeNull()
  })
})
