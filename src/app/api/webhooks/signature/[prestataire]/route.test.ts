import { describe, it, expect, vi, beforeEach } from 'vitest'

const { etat } = vi.hoisted(() => ({
  etat: {
    resultat: { ok: true, effet: 'VALIDE', craId: 'cra-1' } as unknown,
    appels: [] as Array<{ prestataire?: string; secretHeader: string; rawBody: string }>,
  },
}))

vi.mock('@/services/signature/webhook', () => ({
  handleSignatureWebhook: async (args: { prestataire?: string; secretHeader: string; rawBody: string }) => {
    etat.appels.push({ prestataire: args.prestataire, secretHeader: args.secretHeader, rawBody: args.rawBody })
    return etat.resultat
  },
}))

import { POST } from './route'

function requete(outil: string, corps: string, entetes: Record<string, string> = {}): Promise<Response> {
  return POST(
    new Request(`http://local/api/webhooks/signature/${outil}`, { method: 'POST', body: corps, headers: entetes }),
    { params: Promise.resolve({ prestataire: outil }) },
  )
}

describe('POST /api/webhooks/signature/<outil>', () => {
  beforeEach(() => {
    etat.appels.length = 0
    etat.resultat = { ok: true, effet: 'VALIDE', craId: 'cra-1' }
  })

  it('lit l en-tête du secret que l outil déclare, et lui passe son identifiant', async () => {
    const corps = '{"event":"DOCUMENT_COMPLETED","payload":{"id":42}}'
    const r = await requete('documenso', corps, { 'x-documenso-secret': 'le-secret' })
    expect(r.status).toBe(200)
    expect(etat.appels).toEqual([{ prestataire: 'documenso', secretHeader: 'le-secret', rawBody: corps }])
  })

  it('un outil hors catalogue : 404, sans appeler le service', async () => {
    const r = await requete('inconnu', '{}')
    expect(r.status).toBe(404)
    expect(etat.appels).toEqual([])
  })

  it('la signature intégrée n a pas de webhook : 404, sans appeler le service', async () => {
    const r = await requete('takta', '{}')
    expect(r.status).toBe(404)
    expect(etat.appels).toEqual([])
  })

  it('rend le code du refus', async () => {
    etat.resultat = { ok: false, raison: 'SIGNATURE_INVALIDE' }
    expect((await requete('documenso', '{}')).status).toBe(401)
  })
})
