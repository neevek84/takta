// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, fireEvent, screen } from '@testing-library/react'
import { ApprobationIntegree } from './ApprobationIntegree'

afterEach(cleanup)

function rendre() {
  return render(
    <ApprobationIntegree
      empreinte={'e'.repeat(64)}
      signataireNom="Jeanne Martin"
      approuver={vi.fn(async () => null)}
      refuser={vi.fn(async () => null)}
    />,
  )
}

function traitsEnvoyes(conteneur: HTMLElement): unknown {
  const champ = conteneur.querySelector('input[name="traits"]') as HTMLInputElement
  return JSON.parse(champ.value)
}

/** La toile mesure 400 × 100 à l'écran, à partir du coin (10, 20). */
function toile(conteneur: HTMLElement): HTMLCanvasElement {
  const c = conteneur.querySelector('canvas')!
  c.getBoundingClientRect = () =>
    ({ left: 10, top: 20, width: 400, height: 100, right: 410, bottom: 120, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect
  return c
}

describe('ApprobationIntegree', () => {
  it('une case obligatoire, le nom prérempli, l empreinte du document affiché', () => {
    const { container } = rendre()
    const caseAccord = screen.getByRole('checkbox', { name: /je l’approuve/ })
    expect(caseAccord).toHaveProperty('required', true)
    expect(screen.getByLabelText('Votre nom')).toHaveProperty('value', 'Jeanne Martin')
    expect(screen.getByLabelText('Votre nom')).toHaveProperty('required', true)
    expect(container.querySelector('input[name="empreinte"]')).toHaveProperty('value', 'e'.repeat(64))
    expect(traitsEnvoyes(container)).toEqual([])
  })

  it('le dessin est rangé en millièmes de la zone, et s efface', () => {
    const { container } = rendre()
    const c = toile(container)
    fireEvent.pointerDown(c, { pointerId: 1, clientX: 10, clientY: 20 })
    // La capture implicite du navigateur n'existe pas ici : on la pose avec la vraie API.
    if (!c.hasPointerCapture(1)) c.setPointerCapture(1)
    fireEvent.pointerMove(c, { pointerId: 1, clientX: 210, clientY: 70 })
    fireEvent.pointerMove(c, { pointerId: 1, clientX: 500, clientY: 500 })
    fireEvent.pointerUp(c, { pointerId: 1, clientX: 500, clientY: 500 })
    expect(traitsEnvoyes(container)).toEqual([[[0, 0], [500, 500], [1000, 1000]]])
    expect(c.getAttribute('aria-label')).toBe('Signature dessinée')

    fireEvent.click(screen.getByRole('button', { name: 'Effacer le dessin' }))
    expect(traitsEnvoyes(container)).toEqual([])
    expect(c.getAttribute('aria-label')).toBe('Zone de signature, vide')
  })

  it('le dessin est facultatif et le dit ; le refus exige un motif', () => {
    rendre()
    expect(document.body.textContent).toContain('Sans dessin, votre nom tient lieu de signature.')
    expect(screen.getByLabelText(/Motif du refus/)).toHaveProperty('required', true)
    expect(screen.getByRole('button', { name: 'Approuver et signer' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Envoyer le refus' })).toBeTruthy()
  })
})
