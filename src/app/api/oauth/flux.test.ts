import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import { prisma } from '@/db/client'
import { POST as inscrire } from './register/route'
import { POST as jeton } from './token/route'
import { POST as mcp } from '../mcp/route'
import { GET as ressource } from '../../.well-known/oauth-protected-resource/[[...reste]]/route'
import { GET as serveur } from '../../.well-known/oauth-authorization-server/[[...reste]]/route'
import { accesActifs, accorderCode, PLAFOND_CLIENTS, revoquerAcces, verifierDemande } from '@/services/mcp/oauth'

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const ORIGINE = 'https://takta.exemple.test'
const RETOUR = 'https://claude.ai/api/mcp/auth_callback'
const ORIGINAUX = { token: process.env.CRA_MCP_TOKEN, authUrl: process.env.AUTH_URL }

let userId = ''

beforeAll(async () => {
  process.env.CRA_MCP_TOKEN = ''
  process.env.AUTH_URL = ORIGINE
  const u = await prisma.user.create({ data: { email: 'oauth@test.local', name: 'O', passwordHash: 'x' } })
  userId = u.id
})

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: 'oauth@test.local' } })
  await prisma.oAuthClient.deleteMany({})
  for (const [nom, v] of [
    ['CRA_MCP_TOKEN', ORIGINAUX.token],
    ['AUTH_URL', ORIGINAUX.authUrl],
  ] as const) {
    if (v === undefined) delete process.env[nom]
    else process.env[nom] = v
  }
  await prisma.$disconnect()
})

function json(url: string, corps: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corps),
  })
}

function formulaire(champs: Record<string, string>): Request {
  return new Request(`${ORIGINE}/api/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(champs).toString(),
  })
}

function pkce() {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

async function inscrit(): Promise<string> {
  const r = await inscrire(json(`${ORIGINE}/api/oauth/register`, { client_name: 'Claude', redirect_uris: [RETOUR] }))
  expect(r.status).toBe(201)
  return (await r.json()).client_id
}

async function code(clientId: string, challenge: string): Promise<string> {
  const v = await verifierDemande({
    client_id: clientId,
    redirect_uri: RETOUR,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'etat',
  })
  if (!v.ok) throw new Error('demande refusée')
  return accorderCode(userId, v.demande)
}

function appelMcp(acces: string) {
  return mcp(
    new Request(`${ORIGINE}/api/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${acces}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    }),
  )
}

describe('métadonnées', () => {
  it('désignent la ressource /api/mcp et le serveur d’autorisation', async () => {
    const r = await (await ressource(new Request(`${ORIGINE}/.well-known/oauth-protected-resource/api/mcp`))).json()
    expect(r).toMatchObject({ resource: `${ORIGINE}/api/mcp`, authorization_servers: [ORIGINE] })

    const s = await (await serveur(new Request(`${ORIGINE}/.well-known/oauth-authorization-server`))).json()
    expect(s).toMatchObject({
      issuer: ORIGINE,
      registration_endpoint: `${ORIGINE}/api/oauth/register`,
      token_endpoint: `${ORIGINE}/api/oauth/token`,
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    })
  })
})

describe('inscription', () => {
  it('refuse une adresse de retour qui n’est pas celle de Claude', async () => {
    const r = await inscrire(
      json(`${ORIGINE}/api/oauth/register`, { redirect_uris: ['https://pirate.example/cb'] }),
    )
    expect(r.status).toBe(400)
    expect((await r.json()).error).toBe('invalid_redirect_uri')
  })

  it('admet la boucle locale de Claude Code, sur n’importe quel port', async () => {
    const r = await inscrire(
      json(`${ORIGINE}/api/oauth/register`, { redirect_uris: ['http://localhost:3118/callback'] }),
    )
    const { client_id } = await r.json()
    const v = await verifierDemande({
      client_id,
      redirect_uri: 'http://localhost:51234/callback',
      response_type: 'code',
      code_challenge: 'x'.repeat(43),
      code_challenge_method: 'S256',
    })
    expect(v.ok).toBe(true)
  })
})

describe('flux complet', () => {
  it('code → jeton → appel MCP → rafraîchissement tournant', async () => {
    const clientId = await inscrit()
    const { verifier, challenge } = pkce()
    const c = await code(clientId, challenge)

    const r = await jeton(
      formulaire({ grant_type: 'authorization_code', code: c, client_id: clientId, redirect_uri: RETOUR, code_verifier: verifier }),
    )
    expect(r.status).toBe(200)
    const j1 = await r.json()
    expect(j1).toMatchObject({ token_type: 'Bearer', expires_in: 3600 })

    expect((await appelMcp(j1.access_token)).status).toBe(200)

    // Un code ne sert qu'une fois.
    const rejeu = await jeton(
      formulaire({ grant_type: 'authorization_code', code: c, client_id: clientId, code_verifier: verifier }),
    )
    expect((await rejeu.json()).error).toBe('invalid_grant')

    const r2 = await jeton(formulaire({ grant_type: 'refresh_token', refresh_token: j1.refresh_token, client_id: clientId }))
    const j2 = await r2.json()
    expect(j2.access_token).not.toBe(j1.access_token)

    // Rotation : l'ancien couple ne vaut plus rien.
    expect((await appelMcp(j1.access_token)).status).toBe(401)
    const vieux = await jeton(formulaire({ grant_type: 'refresh_token', refresh_token: j1.refresh_token }))
    expect((await vieux.json()).error).toBe('invalid_grant')
    expect((await appelMcp(j2.access_token)).status).toBe(200)
  })

  it('refuse un mauvais vérificateur PKCE', async () => {
    const clientId = await inscrit()
    const { challenge } = pkce()
    const c = await code(clientId, challenge)
    const r = await jeton(
      formulaire({ grant_type: 'authorization_code', code: c, client_id: clientId, code_verifier: pkce().verifier }),
    )
    expect(r.status).toBe(400)
    expect((await r.json()).error).toBe('invalid_grant')
  })

  it('coupe l’accès d’un compte désactivé', async () => {
    const clientId = await inscrit()
    const { verifier, challenge } = pkce()
    const c = await code(clientId, challenge)
    const j = await (
      await jeton(formulaire({ grant_type: 'authorization_code', code: c, client_id: clientId, code_verifier: verifier }))
    ).json()
    await prisma.user.update({ where: { id: userId }, data: { disabled: true } })
    try {
      expect((await appelMcp(j.access_token)).status).toBe(401)
    } finally {
      await prisma.user.update({ where: { id: userId }, data: { disabled: false } })
    }
  })

  it('refuse PKCE absent ou en clair', async () => {
    const clientId = await inscrit()
    const sans = await verifierDemande({ client_id: clientId, redirect_uri: RETOUR, response_type: 'code' })
    expect(sans).toMatchObject({ ok: false, renvoyable: true, erreur: 'invalid_request' })
    const plain = await verifierDemande({
      client_id: clientId,
      redirect_uri: RETOUR,
      response_type: 'code',
      code_challenge: 'abc',
      code_challenge_method: 'plain',
    })
    expect(plain.ok).toBe(false)
  })
})

describe('défenses', () => {
  async function jetons() {
    const clientId = await inscrit()
    const { verifier, challenge } = pkce()
    const c = await code(clientId, challenge)
    const j = await (
      await jeton(formulaire({ grant_type: 'authorization_code', code: c, client_id: clientId, code_verifier: verifier }))
    ).json()
    return { clientId, ...j }
  }

  it('un rafraîchissement rejoué hors délai fait tomber toute la lignée', async () => {
    const j1 = await jetons()
    const j2 = await (await jeton(formulaire({ grant_type: 'refresh_token', refresh_token: j1.refresh_token }))).json()
    // Le rejeu arrive deux minutes plus tard.
    await prisma.oAuthJeton.updateMany({
      where: { revokedAt: { not: null }, clientId: j1.clientId },
      data: { revokedAt: new Date(Date.now() - 120_000) },
    })
    await jeton(formulaire({ grant_type: 'refresh_token', refresh_token: j1.refresh_token }))
    expect((await appelMcp(j2.access_token)).status).toBe(401)
  })

  it('liste puis coupe les accès accordés', async () => {
    const j = await jetons()
    expect((await accesActifs(userId)).length).toBeGreaterThan(0)
    expect(await revoquerAcces(userId)).toBeGreaterThan(0)
    expect(await accesActifs(userId)).toEqual([])
    expect((await appelMcp(j.access_token)).status).toBe(401)
  })

  it('plafonne les inscriptions et retire les clients abandonnés', async () => {
    await prisma.oAuthClient.deleteMany({})
    await prisma.oAuthClient.createMany({
      data: Array.from({ length: PLAFOND_CLIENTS }, (_, i) => ({
        clientId: `plein-${i}`,
        nom: 'x',
        redirectUris: '[]',
      })),
    })
    const plein = await inscrire(json(`${ORIGINE}/api/oauth/register`, { redirect_uris: [RETOUR] }))
    expect(plein.status).toBe(503)

    await prisma.oAuthClient.updateMany({ data: { createdAt: new Date(Date.now() - 2 * 3600_000) } })
    const r = await inscrire(json(`${ORIGINE}/api/oauth/register`, { redirect_uris: [RETOUR] }))
    expect(r.status).toBe(201)
    expect(await prisma.oAuthClient.count()).toBe(1)
  })
})
