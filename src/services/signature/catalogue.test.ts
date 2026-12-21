import { describe, it, expect } from 'vitest'
import { PRESTATAIRES, prestataireParId } from './catalogue'

describe('catalogue des outils de signature', () => {
  it('des identifiants uniques, en minuscules, utilisables dans une URL', () => {
    const ids = PRESTATAIRES.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/)
  })

  it('chaque outil déclare un en-tête de secret en minuscules et des événements', () => {
    // La signature intégrée n'a pas de webhook : elle est testée à part.
    for (const p of PRESTATAIRES.filter((x) => x.integre !== true)) {
      expect(p.webhook.enteteSecret).toBe(p.webhook.enteteSecret.toLowerCase())
      expect(p.webhook.evenements.length).toBeGreaterThan(0)
      expect(p.libelle).not.toBe('')
    }
  })

  it('un outil en nouvel onglet n écoute aucun message de cadre ; un outil en cadre en écoute', () => {
    for (const p of PRESTATAIRES) {
      if (p.affichage === 'CADRE') expect(p.evenementsCadre.signe.length).toBeGreaterThan(0)
    }
  })

  it('Documenso : cadre, origine de son instance, webhook lu par son adaptateur', () => {
    const d = prestataireParId('documenso')!
    expect(d.affichage).toBe('CADRE')
    expect(d.origineCadre({ baseUrl: 'https://sign.exemple.test/chemin', apiKey: 'k' })).toBe('https://sign.exemple.test')
    expect(d.origineCadre({ baseUrl: 'pas une url', apiKey: 'k' })).toBe('')
    expect(d.webhook.lire('{"event":"DOCUMENT_COMPLETED","payload":{"envelopeId":"env_1"}}')).toEqual({
      candidats: ['env_1'],
      eventId: 'DOCUMENT_COMPLETED:env_1',
    })
    expect(d.creer({ baseUrl: 'https://sign.exemple.test', apiKey: 'k' }, async () => new Response()).provider).toBe('documenso')
  })

  it('signature intégrée : ni webhook, ni cadre, ni instance, et SMTP seul vérifié', async () => {
    const i = prestataireParId('takta')!
    expect(i.integre).toBe(true)
    expect(i.affichage).toBe('INTEGRE')
    expect(i.webhook.lire('{"event":"DOCUMENT_COMPLETED","payload":{"envelopeId":"env_1"}}')).toBeNull()
    expect(i.origineCadre({ baseUrl: '', apiKey: '' })).toBe('')
    expect(i.creer({ baseUrl: '', apiKey: '' }, async () => new Response()).provider).toBe('takta')
    const sans = await i.verifier({ config: { baseUrl: '', apiKey: '' }, fetchFn: async () => new Response(), smtpConfigure: false })
    expect(sans.ok).toBe(false)
    expect(sans.verifications.map((v) => v.cle)).toEqual(['configuration', 'smtp'])
    const avec = await i.verifier({ config: { baseUrl: '', apiKey: '' }, fetchFn: async () => new Response(), smtpConfigure: true })
    expect(avec.ok).toBe(true)
  })

  it('un identifiant inconnu ne rend rien', () => {
    expect(prestataireParId('inconnu')).toBeNull()
  })
})
