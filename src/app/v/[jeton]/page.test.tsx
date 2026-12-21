// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'

const { resoudreLien, lireVueClient, lienDeLaSession, origineCadreEnVigueur } = vi.hoisted(() => ({
  resoudreLien: vi.fn(),
  lireVueClient: vi.fn(),
  lienDeLaSession: vi.fn(),
  origineCadreEnVigueur: vi.fn(),
}))

vi.mock('@/services/signature/lien-client', () => ({ resoudreLien, lireVueClient }))
vi.mock('@/services/signature/reglages', () => ({ origineCadreEnVigueur }))
vi.mock('./session', () => ({ lienDeLaSession }))
vi.mock('./actions', () => ({
  confirmerSignature: vi.fn(),
  renouvelerSignature: vi.fn(),
  approuverAction: vi.fn(),
  refuserAction: vi.fn(),
}))
// Ce test porte sur la politique de la page, pas sur ses composants.
vi.mock('@/components/client/CraLecture', () => ({ CraLecture: () => <div /> }))
vi.mock('@/components/client/CadreSignature', () => ({ CadreSignature: () => <div /> }))
vi.mock('@/components/client/FormulaireCode', () => ({ FormulaireCode: () => <div /> }))
vi.mock('@/components/client/ApprobationIntegree', () => ({
  ApprobationIntegree: (p: { empreinte: string; signataireNom: string }) => (
    <div data-testid="approbation" data-empreinte={p.empreinte} data-nom={p.signataireNom} />
  ),
}))

import PageClient from './page'

const JETON = 'a'.repeat(64)

async function rendre() {
  render(
    await PageClient({
      params: Promise.resolve({ jeton: JETON }),
      searchParams: Promise.resolve({}),
    }),
  )
}

/** Les politiques posées par la page, où que React les ait placées. */
function politiques(): string[] {
  return Array.from(document.querySelectorAll('meta[http-equiv="Content-Security-Policy"]')).map(
    (m) => m.getAttribute('content') ?? '',
  )
}

beforeEach(() => {
  resoudreLien.mockReset().mockResolvedValue({ etat: 'ACTIF', lienId: 'l1' })
  lienDeLaSession.mockReset().mockResolvedValue(null)
  lireVueClient.mockReset()
  origineCadreEnVigueur.mockReset().mockResolvedValue('https://sign.exemple.test')
})
afterEach(() => {
  cleanup()
  document.head.innerHTML = ''
})

describe('page client — la politique des cadres', () => {
  it('limite les cadres à l instance Documenso en vigueur', async () => {
    await rendre()
    expect(politiques()).toEqual(['frame-src https://sign.exemple.test'])
  })

  it('n autorise aucun cadre sans instance configurée', async () => {
    origineCadreEnVigueur.mockResolvedValue('')
    await rendre()
    expect(politiques()).toEqual(["frame-src 'none'"])
  })

  it('pose la politique aussi sur les pages neutres', async () => {
    resoudreLien.mockResolvedValue({ etat: 'INCONNU', lienId: null })
    await rendre()
    expect(politiques()).toEqual(['frame-src https://sign.exemple.test'])
  })
})

describe('page client — comment le client signe', () => {
  function vue(affichage: 'CADRE' | 'ONGLET' | 'INTEGRE', extra: Record<string, unknown> = {}) {
    return {
      etat: 'ACTIF',
      document: {},
      statut: 'A_SIGNER',
      signeLe: null,
      refuseLe: null,
      motifRefus: '',
      empreinte: 'abcdef0123456789',
      pdfSigneDisponible: false,
      urlEmbarquee: 'https://sign.exemple.test/signer/j1',
      affichage,
      evenementsCadre: { signe: [], refuse: [], erreur: [] },
      signataireNom: 'Jeanne Martin',
      decisionEnregistree: false,
      ...extra,
    }
  }

  beforeEach(() => {
    lienDeLaSession.mockResolvedValue('l1')
  })

  it('outil en nouvel onglet : un lien qui ouvre la page de signature, pas de cadre', async () => {
    lireVueClient.mockResolvedValue(vue('ONGLET'))
    await rendre()
    const lien = Array.from(document.querySelectorAll('a')).find((a) => a.textContent === 'Ouvrir la page de signature')
    expect(lien?.getAttribute('href')).toBe('https://sign.exemple.test/signer/j1')
    expect(lien?.getAttribute('target')).toBe('_blank')
    expect(lien?.getAttribute('rel')).toContain('noopener')
    expect(document.body.textContent).not.toContain('dans le cadre ci-dessous')
  })

  it('outil en cadre : la consigne du cadre, pas de lien d ouverture', async () => {
    lireVueClient.mockResolvedValue(vue('CADRE'))
    await rendre()
    expect(document.body.textContent).toContain('dans le cadre ci-dessous')
    expect(document.body.textContent).not.toContain('Ouvrir la page de signature')
  })

  it('signature intégrée : le bloc d approbation, avec l empreinte et le nom du destinataire', async () => {
    lireVueClient.mockResolvedValue(vue('INTEGRE', { urlEmbarquee: '' }))
    await rendre()
    const bloc = document.querySelector('[data-testid="approbation"]')
    expect(bloc?.getAttribute('data-empreinte')).toBe('abcdef0123456789')
    expect(bloc?.getAttribute('data-nom')).toBe('Jeanne Martin')
    expect(document.body.textContent).not.toContain('dans le cadre ci-dessous')
    expect(document.body.textContent).not.toContain('Ouvrir la page de signature')
  })

  it('signature intégrée : une décision enregistrée ne repropose pas le formulaire', async () => {
    lireVueClient.mockResolvedValue(vue('INTEGRE', { urlEmbarquee: '', decisionEnregistree: true }))
    await rendre()
    expect(document.querySelector('[data-testid="approbation"]')).toBeNull()
    expect(document.body.textContent).toContain('Votre décision est enregistrée')
  })
})
