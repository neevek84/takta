import { describe, it, expect } from 'vitest'
import type { SignatureFetchLike } from '@/core/signature/connector'
import { createDocusealConnector, parseDocusealWebhook, verifierDocuseal } from './docuseal'

const API = 'https://docuseal.test/api'
const CLE = 'cle-docuseal-de-test'

interface Soumission {
  id: number
  status: string
  submitters: Array<{ id: number; status: string; embed_src: string; decline_reason: string | null }>
  archivee: boolean
}

/**
 * Le double de l'API DocuSeal. Il refuse ce que DocuSeal refuserait : sans
 * `X-Auth-Token`, 401 ; un dépôt qui ferait écrire DocuSeal au client, ou sans
 * PDF, ou des zones hors de [0, 1], 422 ; une soumission inconnue, 404.
 */
function fausseApi() {
  const soumissions = new Map<number, Soumission>()
  const appels: Array<{ url: string; method: string }> = []
  let compteur = 100
  const json = (v: unknown, status = 200) =>
    new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } })

  const fetchFn: SignatureFetchLike = async (url, init) => {
    appels.push({ url, method: init.method })
    if (url === 'https://fichiers.docuseal.test/signe.pdf') return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]))
    if (init.headers['X-Auth-Token'] !== CLE) return new Response('Unauthorized', { status: 401 })
    if (!url.startsWith(API)) return new Response('Inconnu', { status: 404 })
    const chemin = url.slice(API.length)

    if (chemin === '/submissions/pdf' && init.method === 'POST') {
      const corps = JSON.parse(String(init.body)) as {
        send_email: boolean
        documents: Array<{ file: string; fields: Array<{ areas: Array<Record<string, number>> }> }>
        submitters: Array<{ email: string; send_email: boolean; external_id: string }>
      }
      const zones = corps.documents.flatMap((d) => d.fields.flatMap((f) => f.areas))
      const horsPage = zones.some((z) => ['x', 'y', 'w', 'h'].some((k) => z[k]! < 0 || z[k]! > 1))
      if (corps.send_email !== false || corps.submitters[0]?.send_email !== false || corps.documents[0]?.file === '' || horsPage) {
        return json({ error: 'invalide' }, 422)
      }
      const id = ++compteur
      const s: Soumission = {
        id,
        status: 'pending',
        submitters: [{ id: id * 10, status: 'awaiting', embed_src: `https://docuseal.test/s/slug-${id}`, decline_reason: null }],
        archivee: false,
      }
      soumissions.set(id, s)
      return json({ id, status: s.status, submitters: s.submitters })
    }
    const m = /^\/submissions\/(\d+)(\/documents\?merge=true)?$/.exec(chemin)
    const s = m ? soumissions.get(Number(m[1])) : undefined
    if (s === undefined) return new Response('Not found', { status: 404 })
    if (m![2] !== undefined) return json({ documents: [{ name: 'cra', url: 'https://fichiers.docuseal.test/signe.pdf' }] })
    if (init.method === 'DELETE') {
      s.archivee = true
      return json({ id: s.id, archived_at: '2026-12-15T00:00:00Z' })
    }
    return json({ id: s.id, status: s.status, submitters: s.submitters })
  }
  return { fetchFn, soumissions, appels }
}

const ENVOI = {
  titre: 'CRA ACME — octobre 2026',
  fileName: 'cra.pdf',
  pdf: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
  destinataire: { nom: 'Jeanne Martin', email: 'jeanne@client.test' },
  champs: [{ nature: 'SIGNATURE' as const, ancre: 'a', page: 1, x: 10, y: 10, largeur: 100, hauteur: 40, pageLargeur: 842, pageHauteur: 595 }],
  reference: 'cra-1',
}

describe('connecteur DocuSeal', () => {
  it('dépose sans courriel et rend l identifiant et le lien de signature', async () => {
    const api = fausseApi()
    const c = createDocusealConnector({ fetchFn: api.fetchFn, baseUrl: `${API}/`, apiKey: CLE })
    const depot = await c.send(ENVOI)
    expect(depot).toEqual({ externalId: '101', jetonSignataire: 'https://docuseal.test/s/slug-101' })
    expect(await c.urlEmbarquee(depot.jetonSignataire, ENVOI.destinataire)).toBe('https://docuseal.test/s/slug-101')
    expect(await c.renouveler('101')).toBe('https://docuseal.test/s/slug-101')
  })

  it('traduit les statuts, motif de refus compris ; un statut inconnu reste en attente', async () => {
    const api = fausseApi()
    const c = createDocusealConnector({ fetchFn: api.fetchFn, baseUrl: API, apiKey: CLE })
    await c.send(ENVOI)
    const s = api.soumissions.get(101)!
    expect(await c.status('101')).toEqual({ statut: 'EN_ATTENTE', motifRefus: null })
    s.status = 'completed'
    expect((await c.status('101')).statut).toBe('SIGNE')
    s.status = 'expired'
    expect((await c.status('101')).statut).toBe('EXPIRE')
    s.status = 'pending'
    s.submitters[0]!.status = 'declined'
    s.submitters[0]!.decline_reason = 'Mauvais mois'
    expect(await c.status('101')).toEqual({ statut: 'REFUSE', motifRefus: 'Mauvais mois' })
    s.submitters[0]!.status = 'quelque-chose'
    expect((await c.status('101')).statut).toBe('EN_ATTENTE')
  })

  it('télécharge le document signé, puis archive la soumission', async () => {
    const api = fausseApi()
    const c = createDocusealConnector({ fetchFn: api.fetchFn, baseUrl: API, apiKey: CLE })
    await c.send(ENVOI)
    expect(await c.download('101')).toEqual(new Uint8Array([0x25, 0x50, 0x44, 0x46]))
    await c.annuler('101')
    expect(api.soumissions.get(101)!.archivee).toBe(true)
  })

  it('lève sur une clé refusée ou une soumission inconnue', async () => {
    const api = fausseApi()
    await expect(createDocusealConnector({ fetchFn: api.fetchFn, baseUrl: API, apiKey: 'mauvaise' }).send(ENVOI)).rejects.toMatchObject({ statusCode: 401 })
    await expect(createDocusealConnector({ fetchFn: api.fetchFn, baseUrl: API, apiKey: CLE }).status('999')).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('parseDocusealWebhook', () => {
  it('lit la soumission d un événement terminé ou refusé', () => {
    expect(parseDocusealWebhook('{"event_type":"form.completed","data":{"id":1,"submission_id":12}}')).toEqual({ candidats: ['12'], eventId: 'form.completed:12' })
    expect(parseDocusealWebhook('{"event_type":"form.declined","data":{"submission":{"id":7}}}')).toEqual({ candidats: ['7'], eventId: 'form.declined:7' })
  })

  it('ignore les autres événements et les charges illisibles', () => {
    expect(parseDocusealWebhook('{"event_type":"form.viewed","data":{"submission_id":12}}')).toBeNull()
    expect(parseDocusealWebhook('{"event_type":"form.completed","data":{}}')).toBeNull()
    expect(parseDocusealWebhook('pas du json')).toBeNull()
    expect(parseDocusealWebhook('[]')).toBeNull()
  })
})

describe('verifierDocuseal', () => {
  it('clé acceptée, clé refusée, adresse qui n est pas l API', async () => {
    const api = fausseApi()
    const ok = await verifierDocuseal({ baseUrl: API, apiKey: CLE, fetchFn: async () => new Response('[]', { headers: { 'content-type': 'application/json' } }), smtpConfigure: true })
    expect(ok.ok).toBe(true)
    const refus = await verifierDocuseal({ baseUrl: API, apiKey: 'x', fetchFn: api.fetchFn, smtpConfigure: true })
    expect(refus.verifications.find((v) => v.cle === 'cle')?.etat).toBe('echec')
    const html = await verifierDocuseal({ baseUrl: 'https://docuseal.test', apiKey: CLE, fetchFn: async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }), smtpConfigure: true })
    expect(html.verifications.find((v) => v.cle === 'instance')?.etat).toBe('echec')
    const injoignable = await verifierDocuseal({ baseUrl: API, apiKey: CLE, fetchFn: async () => { throw new Error('réseau') }, smtpConfigure: false })
    expect(injoignable.ok).toBe(false)
  })
})
